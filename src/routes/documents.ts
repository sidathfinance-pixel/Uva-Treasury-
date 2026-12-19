import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import multer from 'multer';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { documentAttachments } from '../db/schema.ts';
import {
  logAccessDenied,
  requireAuth,
  resolveScopedInstitutionId,
  type AuthRequest,
} from '../middleware/auth.ts';
import { recordAuditLog } from '../services/audit.ts';

const PRIVATE_UPLOAD_DIR = path.resolve(process.cwd(), 'storage', 'private_documents');

function ensureUploadDir(): void {
  if (!fs.existsSync(PRIVATE_UPLOAD_DIR)) {
    fs.mkdirSync(PRIVATE_UPLOAD_DIR, { recursive: true });
  }
}

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.xlsx', '.xls', '.csv', '.png', '.jpg', '.jpeg', '.zip']);
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'text/csv',
  'application/csv',
  'image/png',
  'image/jpeg',
  'application/zip',
  'application/x-zip-compressed',
  'multipart/x-zip',
  'application/x-compressed',
]);

function isZipMagicValid(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(4);
    const bytesRead = fs.readSync(fd, header, 0, 4, 0);
    fs.closeSync(fd);
    if (bytesRead < 4) return false;
    // Standard ZIP local file header (PK\x03\x04) or empty archive (PK\x05\x06) or spanned (PK\x07\x08)
    return header[0] === 0x50 && header[1] === 0x4b && (header[2] === 0x03 || header[2] === 0x05 || header[2] === 0x07);
  } catch {
    return false;
  }
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    ensureUploadDir();
    cb(null, PRIVATE_UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.bin';
    cb(null, `${crypto.randomUUID()}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB max (supports ZIP bundles)
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const isZipOctet = ext === '.zip' && file.mimetype === 'application/octet-stream';
    if (!ALLOWED_EXTENSIONS.has(ext) || (!ALLOWED_MIME_TYPES.has(file.mimetype) && !isZipOctet)) {
      cb(
        new Error(
          'Invalid file format. Only PDF, XLSX, XLS, CSV, ZIP, PNG, and JPG files are permitted.',
        ),
      );
      return;
    }
    cb(null, true);
  },
});

const router = Router();

router.post('/upload', requireAuth, upload.single('file'), async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    if (user.primaryRole === 'pending') {
      if (req.file) fs.unlink(req.file.path, () => {});
      res.status(403).json({ error: 'Account pending role assignment.' });
      return;
    }

    if (!req.file) {
      res.status(400).json({ error: 'No file attached.' });
      return;
    }

    const ext = path.extname(req.file.originalname).toLowerCase();
    if (ext === '.zip' && !isZipMagicValid(req.file.path)) {
      fs.unlink(req.file.path, () => {});
      res.status(400).json({ error: 'Invalid ZIP archive signature.' });
      return;
    }

    const moduleType = String(req.body?.['moduleType'] || 'general');
    const isPublic = req.body?.['isPublic'] === 'true' && user.primaryRole === 'super_admin';
    const requestedInstId = req.body?.['institutionId'] ? Number(req.body['institutionId']) : null;

    const scope = resolveScopedInstitutionId(user, requestedInstId);
    if (!scope.allowed) {
      // Remove orphaned uploaded file
      fs.unlink(req.file.path, () => {});
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }

    const storedMime =
      ext === '.zip' && req.file.mimetype === 'application/octet-stream'
        ? 'application/zip'
        : req.file.mimetype;

    const [doc] = await db
      .insert(documentAttachments)
      .values({
        institutionId: scope.institutionId,
        moduleType,
        originalFilename: req.file.originalname.replace(/[^\w.\-() ]+/g, '_'),
        storedFilename: req.file.filename,
        mimeType: storedMime,
        fileSize: req.file.size,
        isPublic,
        uploadedBy: user.id,
      })
      .returning();

    await recordAuditLog({
      userId: user.id,
      userEmail: user.email,
      institutionId: scope.institutionId,
      action: 'DOCUMENT_UPLOADED',
      entityType: 'document_attachments',
      entityId: doc.id,
      newValues: { originalFilename: doc.originalFilename, moduleType, fileSize: doc.fileSize },
      ipAddress: req.ip || '',
    });

    res.status(201).json({ document: doc });
  } catch (error) {
    console.error('Document upload error:', error);
    res.status(400).json({
      error: error instanceof Error ? error.message : 'File upload failed.',
    });
  }
});

router.get('/:id/download', requireAuth, async (req: AuthRequest, res) => {
  try {
    const docId = Number(req.params['id']);
    if (!Number.isInteger(docId)) {
      res.status(400).json({ error: 'Invalid document ID.' });
      return;
    }

    const rows = await db
      .select()
      .from(documentAttachments)
      .where(eq(documentAttachments.id, docId))
      .limit(1);

    if (rows.length === 0) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    const doc = rows[0];
    const user = req.dbUser!;

    if (!doc.isPublic) {
      if (user.primaryRole === 'pending') {
        await logAccessDenied(req, 'Pending user attempted private document download');
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      if (user.primaryRole === 'institution_user' && doc.institutionId !== user.institutionId) {
        await logAccessDenied(
          req,
          `Cross-institution document access blocked for doc ${doc.id}`,
        );
        res.status(403).json({ error: 'Forbidden: Cross-institution document access denied.' });
        return;
      }
    }

    const resolvedPath = path.resolve(PRIVATE_UPLOAD_DIR, doc.storedFilename);
    if (!resolvedPath.startsWith(PRIVATE_UPLOAD_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
      res.status(404).json({ error: 'Stored document file is unavailable.' });
      return;
    }

    await recordAuditLog({
      userId: user.id,
      userEmail: user.email,
      institutionId: doc.institutionId,
      action: 'DOCUMENT_DOWNLOADED',
      entityType: 'document_attachments',
      entityId: doc.id,
      ipAddress: req.ip || '',
    });

    res.setHeader('Content-Disposition', `attachment; filename="${doc.originalFilename}"`);
    res.setHeader('Content-Type', doc.mimeType);
    res.sendFile(resolvedPath);
  } catch (error) {
    console.error('Document download error:', error);
    res.status(500).json({ error: 'Failed to download document.' });
  }
});

export default router;

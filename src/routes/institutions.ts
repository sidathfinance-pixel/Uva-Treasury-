import { Router } from 'express';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  bankAccounts,
  institutionCategories,
  institutions,
  users,
} from '../db/schema.ts';
import { normalizeRequiredReports } from '../lib/reportRequirements.ts';
import {
  logAccessDenied,
  requireAuth,
  requireRole,
  resolveScopedInstitutionId,
  type AuthRequest,
} from '../middleware/auth.ts';
import { recordAuditLog } from '../services/audit.ts';

const router = Router();

router.get('/categories', requireAuth, async (_req, res) => {
  try {
    const categories = await db.select().from(institutionCategories).orderBy(institutionCategories.id);
    res.json({ categories });
  } catch (error) {
    console.error('Categories error:', error);
    res.status(500).json({ error: 'Failed to load institution categories.' });
  }
});

router.get('/', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    if (user.primaryRole === 'pending') {
      res.json({ institutions: [], categories: [] });
      return;
    }

    const scope = resolveScopedInstitutionId(user, req.query['institutionId'] as string | undefined);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }

    const district = typeof req.query['district'] === 'string' ? req.query['district'] : '';
    const status = typeof req.query['status'] === 'string' ? req.query['status'] : '';
    const categoryId = req.query['categoryId'] ? Number(req.query['categoryId']) : null;
    const search = typeof req.query['search'] === 'string' ? req.query['search'].toLowerCase() : '';

    const conditions = [isNull(institutions.deletedAt)];
    if (scope.institutionId !== null) {
      conditions.push(eq(institutions.id, scope.institutionId));
    }
    if (district && district !== 'all') {
      conditions.push(eq(institutions.district, district));
    }
    if (status && status !== 'all') {
      conditions.push(eq(institutions.status, status));
    }
    if (categoryId) {
      conditions.push(eq(institutions.categoryId, categoryId));
    }

    const [rows, categories, allAccounts, allUsers] = await Promise.all([
      db
        .select({
          id: institutions.id,
          institutionCode: institutions.institutionCode,
          nameEn: institutions.nameEn,
          nameSi: institutions.nameSi,
          nameTa: institutions.nameTa,
          categoryId: institutions.categoryId,
          categoryNameEn: institutionCategories.nameEn,
          categoryNameSi: institutionCategories.nameSi,
          categoryNameTa: institutionCategories.nameTa,
          institutionType: institutions.institutionType,
          parentDepartmentEn: institutions.parentDepartmentEn,
          parentDepartmentSi: institutions.parentDepartmentSi,
          parentDepartmentTa: institutions.parentDepartmentTa,
          district: institutions.district,
          divisionalSecretariat: institutions.divisionalSecretariat,
          addressEn: institutions.addressEn,
          addressSi: institutions.addressSi,
          addressTa: institutions.addressTa,
          telephone: institutions.telephone,
          email: institutions.email,
          headOfInstitution: institutions.headOfInstitution,
          accountOfficerName: institutions.accountOfficerName,
          accountOfficerContact: institutions.accountOfficerContact,
          status: institutions.status,
          requiredReports: institutions.requiredReports,
          isPublicListed: institutions.isPublicListed,
          isDemoData: institutions.isDemoData,
          createdAt: institutions.createdAt,
        })
        .from(institutions)
        .innerJoin(institutionCategories, eq(institutions.categoryId, institutionCategories.id))
        .where(and(...conditions))
        .orderBy(institutions.institutionCode),
      db.select().from(institutionCategories),
      db.select().from(bankAccounts),
      db
        .select({
          id: users.id,
          email: users.email,
          fullName: users.fullName,
          institutionId: users.institutionId,
          isActive: users.isActive,
        })
        .from(users),
    ]);

    const filtered = rows
      .filter((r) => {
        if (!search) return true;
        return (
          r.nameEn.toLowerCase().includes(search) ||
          r.nameSi.toLowerCase().includes(search) ||
          r.nameTa.toLowerCase().includes(search) ||
          r.institutionCode.toLowerCase().includes(search) ||
          r.divisionalSecretariat.toLowerCase().includes(search)
        );
      })
      .map((r) => ({
        ...r,
        bankAccounts: allAccounts.filter((b) => b.institutionId === r.id),
        assignedUsers: allUsers.filter((u) => u.institutionId === r.id),
      }));

    res.json({ institutions: filtered, categories });
  } catch (error) {
    console.error('Institutions list error:', error);
    res.status(500).json({ error: 'Failed to load institutions.' });
  }
});

router.post('/', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res) => {
  try {
    const b = req.body || {};
    const institutionCode = String(b['institutionCode'] || '').trim().toUpperCase();
    const nameEn = String(b['nameEn'] || '').trim();
    const nameSi = String(b['nameSi'] || '').trim();
    const nameTa = String(b['nameTa'] || nameEn).trim();
    const categoryId = Number(b['categoryId']);
    const district = String(b['district'] || 'Badulla').trim();

    if (!institutionCode || !nameEn || !nameSi || !categoryId) {
      res.status(400).json({
        error: 'Institution Code, Sinhala Name, English Name, and Category are required.',
      });
      return;
    }

    const created = await db.transaction(async (tx) => {
      const [inst] = await tx
        .insert(institutions)
        .values({
          institutionCode,
          nameEn,
          nameSi,
          nameTa,
          categoryId,
          institutionType: String(b['institutionType'] || 'Provincial Council'),
          parentDepartmentEn: String(b['parentDepartmentEn'] || ''),
          parentDepartmentSi: String(b['parentDepartmentSi'] || ''),
          parentDepartmentTa: String(b['parentDepartmentTa'] || ''),
          district,
          divisionalSecretariat: String(b['divisionalSecretariat'] || ''),
          addressEn: String(b['addressEn'] || ''),
          addressSi: String(b['addressSi'] || ''),
          addressTa: String(b['addressTa'] || ''),
          telephone: String(b['telephone'] || ''),
          email: String(b['email'] || ''),
          headOfInstitution: String(b['headOfInstitution'] || ''),
          accountOfficerName: String(b['accountOfficerName'] || ''),
          accountOfficerContact: String(b['accountOfficerContact'] || ''),
          status: 'active',
          requiredReports: normalizeRequiredReports(b['requiredReports']),
          isPublicListed: b['isPublicListed'] !== false,
          isDemoData: false,
        })
        .returning();

      if (b['bankAccountNumber']) {
        await tx.insert(bankAccounts).values({
          institutionId: inst.id,
          bankName: String(b['bankName'] || 'Bank of Ceylon'),
          branchName: String(b['bankBranch'] || district),
          accountNumber: String(b['bankAccountNumber']),
          accountTitle: `${inst.institutionCode} Official Account`,
          accountType: 'Official Current Account',
        });
      }

      return inst;
    });

    await recordAuditLog({
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      institutionId: created.id,
      action: 'INSTITUTION_CREATED',
      entityType: 'institutions',
      entityId: created.id,
      newValues: { institutionCode: created.institutionCode, nameEn: created.nameEn },
      ipAddress: req.ip || '',
    });

    res.status(201).json({ institution: created });
  } catch (error: unknown) {
    console.error('Create institution error:', error);
    const msg =
      error instanceof Error && error.message.includes('unique')
        ? 'An institution with this code already exists.'
        : 'Failed to create institution.';
    res.status(400).json({ error: msg });
  }
});

router.patch('/:id', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const prevRows = await db.select().from(institutions).where(eq(institutions.id, id)).limit(1);
    if (prevRows.length === 0) {
      res.status(404).json({ error: 'Institution not found.' });
      return;
    }
    const prev = prevRows[0];
    const b = req.body || {};

    const [updated] = await db
      .update(institutions)
      .set({
        nameEn: b['nameEn'] ?? prev.nameEn,
        nameSi: b['nameSi'] ?? prev.nameSi,
        nameTa: b['nameTa'] ?? prev.nameTa,
        categoryId: b['categoryId'] ? Number(b['categoryId']) : prev.categoryId,
        institutionType: b['institutionType'] ?? prev.institutionType,
        parentDepartmentEn: b['parentDepartmentEn'] ?? prev.parentDepartmentEn,
        parentDepartmentSi: b['parentDepartmentSi'] ?? prev.parentDepartmentSi,
        parentDepartmentTa: b['parentDepartmentTa'] ?? prev.parentDepartmentTa,
        district: b['district'] ?? prev.district,
        divisionalSecretariat: b['divisionalSecretariat'] ?? prev.divisionalSecretariat,
        addressEn: b['addressEn'] ?? prev.addressEn,
        addressSi: b['addressSi'] ?? prev.addressSi,
        addressTa: b['addressTa'] ?? prev.addressTa,
        telephone: b['telephone'] ?? prev.telephone,
        email: b['email'] ?? prev.email,
        headOfInstitution: b['headOfInstitution'] ?? prev.headOfInstitution,
        accountOfficerName: b['accountOfficerName'] ?? prev.accountOfficerName,
        accountOfficerContact: b['accountOfficerContact'] ?? prev.accountOfficerContact,
        status: b['status'] ?? prev.status,
        requiredReports:
          b['requiredReports'] !== undefined
            ? normalizeRequiredReports(b['requiredReports'])
            : prev.requiredReports,
        isPublicListed:
          typeof b['isPublicListed'] === 'boolean' ? b['isPublicListed'] : prev.isPublicListed,
        updatedAt: new Date(),
      })
      .where(eq(institutions.id, id))
      .returning();

    await recordAuditLog({
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      institutionId: id,
      action: 'INSTITUTION_UPDATED',
      entityType: 'institutions',
      entityId: id,
      previousValues: { status: prev.status, nameEn: prev.nameEn, requiredReports: prev.requiredReports },
      newValues: { status: updated.status, nameEn: updated.nameEn, requiredReports: updated.requiredReports },
      ipAddress: req.ip || '',
    });

    res.json({ institution: updated });
  } catch (error) {
    console.error('Update institution error:', error);
    res.status(500).json({ error: 'Failed to update institution.' });
  }
});

router.put(
  '/required-reports/bulk',
  requireAuth,
  requireRole(['super_admin']),
  async (req: AuthRequest, res) => {
    try {
      const updates = Array.isArray(req.body?.['updates']) ? req.body['updates'] : [];
      if (updates.length === 0) {
        res.status(400).json({ error: 'No institution report requirement updates provided.' });
        return;
      }

      const normalizedUpdates: Array<{ institutionId: number; requiredReports: string[] }> = [];
      for (const item of updates) {
        const instId = Number(item?.institutionId);
        if (!Number.isInteger(instId) || instId <= 0) continue;
        normalizedUpdates.push({
          institutionId: instId,
          requiredReports: normalizeRequiredReports(item?.requiredReports),
        });
      }

      if (normalizedUpdates.length === 0) {
        res.status(400).json({ error: 'No valid institution IDs found in payload.' });
        return;
      }

      await db.transaction(async (tx) => {
        for (const u of normalizedUpdates) {
          await tx
            .update(institutions)
            .set({
              requiredReports: u.requiredReports,
              updatedAt: new Date(),
            })
            .where(eq(institutions.id, u.institutionId));
        }
      });

      await recordAuditLog({
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'INSTITUTION_REQUIRED_REPORTS_BULK_UPDATED',
        entityType: 'institutions',
        entityId: `count:${normalizedUpdates.length}`,
        newValues: { updatedCount: normalizedUpdates.length },
        ipAddress: req.ip || '',
      });

      res.json({ ok: true, updatedCount: normalizedUpdates.length });
    } catch (error) {
      console.error('Bulk update required reports error:', error);
      res.status(500).json({ error: 'Failed to save report requirements.' });
    }
  },
);

router.post('/import', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res) => {
  try {
    const rows = Array.isArray(req.body?.['rows']) ? req.body['rows'] : [];
    if (rows.length === 0) {
      res.status(400).json({ error: 'No institution rows provided for import.' });
      return;
    }

    const categories = await db.select().from(institutionCategories);
    const defaultCatId = categories[0]?.id;
    if (!defaultCatId) {
      res.status(400).json({ error: 'No institution categories configured.' });
      return;
    }

    const imported = await db.transaction(async (tx) => {
      const results = [];
      for (const r of rows) {
        const code = String(r['institutionCode'] || r['code'] || '').trim().toUpperCase();
        const nameEn = String(r['nameEn'] || '').trim();
        const nameSi = String(r['nameSi'] || nameEn).trim();
        const nameTa = String(r['nameTa'] || nameEn).trim();
        if (!code || !nameEn) continue;

        const matchedCat = categories.find(
          (c) => c.code === r['categoryCode'] || c.id === Number(r['categoryId']),
        );

        const [inst] = await tx
          .insert(institutions)
          .values({
            institutionCode: code,
            nameEn,
            nameSi,
            nameTa,
            categoryId: matchedCat?.id ?? defaultCatId,
            institutionType: String(r['institutionType'] || 'Provincial Council'),
            district: String(r['district'] || 'Badulla'),
            divisionalSecretariat: String(r['divisionalSecretariat'] || ''),
            telephone: String(r['telephone'] || ''),
            email: String(r['email'] || ''),
            headOfInstitution: String(r['headOfInstitution'] || ''),
            accountOfficerName: String(r['accountOfficerName'] || ''),
            accountOfficerContact: String(r['accountOfficerContact'] || ''),
            status: 'active',
            isPublicListed: true,
            isDemoData: false,
          })
          .onConflictDoNothing({ target: institutions.institutionCode })
          .returning();

        if (inst) {
          results.push(inst);
        }
      }
      return results;
    });

    await recordAuditLog({
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'INSTITUTIONS_BULK_IMPORTED',
      entityType: 'institutions',
      entityId: `count:${imported.length}`,
      newValues: { importedCodes: imported.map((i) => i.institutionCode) },
      ipAddress: req.ip || '',
    });

    res.status(201).json({ importedCount: imported.length, institutions: imported });
  } catch (error) {
    console.error('Import institutions error:', error);
    res.status(500).json({ error: 'Failed to import institutions.' });
  }
});

router.post('/:id/bank-accounts', requireAuth, async (req: AuthRequest, res) => {
  try {
    const instId = Number(req.params['id']);
    const user = req.dbUser!;
    const scope = resolveScopedInstitutionId(user, instId);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }

    const b = req.body || {};
    const bankName = String(b['bankName'] || '').trim();
    const branchName = String(b['branchName'] || '').trim();
    const accountNumber = String(b['accountNumber'] || '').trim();
    const accountTitle = String(b['accountTitle'] || '').trim();

    if (!bankName || !branchName || !accountNumber || !accountTitle) {
      res.status(400).json({ error: 'All bank account fields are required.' });
      return;
    }

    const [created] = await db
      .insert(bankAccounts)
      .values({
        institutionId: instId,
        bankName,
        branchName,
        accountNumber,
        accountTitle,
        accountType: String(b['accountType'] || 'Official Current Account'),
        isActive: true,
      })
      .returning();

    await recordAuditLog({
      userId: user.id,
      userEmail: user.email,
      institutionId: instId,
      action: 'BANK_ACCOUNT_ADDED',
      entityType: 'bank_accounts',
      entityId: created.id,
      newValues: { bankName, accountNumber },
      ipAddress: req.ip || '',
    });

    res.status(201).json({ bankAccount: created });
  } catch (error) {
    console.error('Add bank account error:', error);
    res.status(500).json({ error: 'Failed to register bank account.' });
  }
});

export default router;

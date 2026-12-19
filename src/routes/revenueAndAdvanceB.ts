import { Router } from 'express';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  advanceBAccounts,
  documentAttachments,
  financialYears,
  institutions,
  revenueRemittances,
  users,
} from '../db/schema.ts';
import { fromCents, subtractMoney, toCents } from '../lib/financial.ts';
import { computeCompliancePercent, isReportRequired } from '../lib/reportRequirements.ts';
import {
  logAccessDenied,
  requireAuth,
  requirePermission,
  resolveScopedInstitutionId,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createNotification, recordAuditLog } from '../services/audit.ts';

const router = Router();

// ============================================================================
// 1. REVENUE REMITTANCES (ආදායම් ප්‍රේෂණය) & REMINDERS
// ============================================================================

router.get('/revenue-remittances', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const scope = resolveScopedInstitutionId(user, req.query['institutionId'] as string | undefined);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }

    const financialYearId = req.query['financialYearId'] ? Number(req.query['financialYearId']) : null;
    const month = req.query['month'] ? Number(req.query['month']) : null;
    const status = typeof req.query['status'] === 'string' ? req.query['status'] : '';

    const conditions = [];
    if (scope.institutionId !== null) conditions.push(eq(revenueRemittances.institutionId, scope.institutionId));
    if (financialYearId) conditions.push(eq(revenueRemittances.financialYearId, financialYearId));
    if (month && month >= 1 && month <= 12) conditions.push(eq(revenueRemittances.month, month));
    if (status && status !== 'all') conditions.push(eq(revenueRemittances.status, status));

    const rows = await db
      .select({
        id: revenueRemittances.id,
        institutionId: revenueRemittances.institutionId,
        institutionCode: institutions.institutionCode,
        institutionNameEn: institutions.nameEn,
        institutionNameSi: institutions.nameSi,
        institutionNameTa: institutions.nameTa,
        financialYearId: revenueRemittances.financialYearId,
        yearCode: financialYears.yearCode,
        month: revenueRemittances.month,
        revenueCode: revenueRemittances.revenueCode,
        revenueHeadEn: revenueRemittances.revenueHeadEn,
        revenueHeadSi: revenueRemittances.revenueHeadSi,
        revenueHeadTa: revenueRemittances.revenueHeadTa,
        collectedAmount: revenueRemittances.collectedAmount,
        remittedAmount: revenueRemittances.remittedAmount,
        pendingBalance: revenueRemittances.pendingBalance,
        treasuryReceiptNumber: revenueRemittances.treasuryReceiptNumber,
        remittanceDate: revenueRemittances.remittanceDate,
        bankReference: revenueRemittances.bankReference,
        remarks: revenueRemittances.remarks,
        documentId: revenueRemittances.documentId,
        documentFilename: documentAttachments.originalFilename,
        headOfficeReceiptNumber: revenueRemittances.headOfficeReceiptNumber,
        receiptIssuedAt: revenueRemittances.receiptIssuedAt,
        receiptIssuedBy: revenueRemittances.receiptIssuedBy,
        receiptRemarks: revenueRemittances.receiptRemarks,
        receiptDocumentId: revenueRemittances.receiptDocumentId,
        status: revenueRemittances.status,
        submittedAt: revenueRemittances.submittedAt,
        reviewedAt: revenueRemittances.reviewedAt,
        reviewComments: revenueRemittances.reviewComments,
      })
      .from(revenueRemittances)
      .innerJoin(institutions, eq(revenueRemittances.institutionId, institutions.id))
      .innerJoin(financialYears, eq(revenueRemittances.financialYearId, financialYears.id))
      .leftJoin(documentAttachments, eq(revenueRemittances.documentId, documentAttachments.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(revenueRemittances.submittedAt));

    const receiptDocIds = Array.from(
      new Set(rows.map((r) => r.receiptDocumentId).filter((v): v is number => typeof v === 'number')),
    );
    const receiptIssuerIds = Array.from(
      new Set(rows.map((r) => r.receiptIssuedBy).filter((v): v is number => typeof v === 'number')),
    );

    const [receiptDocRows, receiptIssuerRows] = await Promise.all([
      receiptDocIds.length > 0
        ? db
            .select({
              id: documentAttachments.id,
              originalFilename: documentAttachments.originalFilename,
            })
            .from(documentAttachments)
            .where(inArray(documentAttachments.id, receiptDocIds))
        : Promise.resolve([]),
      receiptIssuerIds.length > 0
        ? db
            .select({
              id: users.id,
              fullName: users.fullName,
              designation: users.designation,
            })
            .from(users)
            .where(inArray(users.id, receiptIssuerIds))
        : Promise.resolve([]),
    ]);

    const receiptDocMap = new Map(receiptDocRows.map((d) => [d.id, d.originalFilename]));
    const receiptIssuerMap = new Map(
      receiptIssuerRows.map((u) => [
        u.id,
        u.designation ? `${u.fullName} (${u.designation})` : u.fullName,
      ]),
    );

    const enrichedRows = rows.map((r) => ({
      ...r,
      receiptDocumentFilename: r.receiptDocumentId
        ? receiptDocMap.get(r.receiptDocumentId) ?? null
        : null,
      receiptIssuedByName: r.receiptIssuedBy
        ? receiptIssuerMap.get(r.receiptIssuedBy) ?? 'Head Office'
        : r.headOfficeReceiptNumber
        ? 'Uva Provincial Financial Management Office'
        : null,
    }));

    // Also compute required institutions without a remittance for the target FY/month (for Officer/Admin reminders & progress)
    let pendingRemittanceInstitutions: Array<{
      id: number;
      institutionCode: string;
      nameEn: string;
      nameSi: string;
      nameTa: string;
      district: string;
    }> = [];
    let requiredStats = { requiredCount: 0, submittedRequiredCount: 0, compliancePercent: null as number | null };

    if (user.primaryRole === 'super_admin' || user.primaryRole === 'financial_officer') {
      const targetMonth = month && month >= 1 && month <= 12 ? month : 11;
      const targetFy =
        financialYearId ||
        (
          await db
            .select({ id: financialYears.id })
            .from(financialYears)
            .where(eq(financialYears.isActive, true))
            .limit(1)
        )[0]?.id;

      if (targetFy) {
        const [activeInsts, monthRemits] = await Promise.all([
          db
            .select({
              id: institutions.id,
              institutionCode: institutions.institutionCode,
              nameEn: institutions.nameEn,
              nameSi: institutions.nameSi,
              nameTa: institutions.nameTa,
              district: institutions.district,
              requiredReports: institutions.requiredReports,
            })
            .from(institutions)
            .where(eq(institutions.status, 'active'))
            .orderBy(institutions.institutionCode),
          db
            .select({ institutionId: revenueRemittances.institutionId })
            .from(revenueRemittances)
            .where(
              and(
                eq(revenueRemittances.financialYearId, targetFy),
                eq(revenueRemittances.month, targetMonth),
              ),
            ),
        ]);
        const requiredInsts = activeInsts.filter((i) =>
          isReportRequired(i.requiredReports, 'revenue_remittance'),
        );
        const remittedSet = new Set(monthRemits.map((r) => r.institutionId));
        const submittedRequiredCount = requiredInsts.filter((i) => remittedSet.has(i.id)).length;
        requiredStats = {
          requiredCount: requiredInsts.length,
          submittedRequiredCount,
          compliancePercent: computeCompliancePercent(submittedRequiredCount, requiredInsts.length),
        };
        pendingRemittanceInstitutions = requiredInsts
          .filter((i) => !remittedSet.has(i.id))
          .map(({ requiredReports: _rr, ...rest }) => rest);
      }
    }

    res.json({
      revenueRemittances: enrichedRows,
      pendingRemittanceInstitutions,
      ...requiredStats,
    });
  } catch (error) {
    console.error('List revenue remittances error:', error);
    res.status(500).json({ error: 'Failed to load revenue remittances.' });
  }
});

router.post('/revenue-remittances', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const b = req.body || {};
    const scope = resolveScopedInstitutionId(user, b['institutionId']);
    if (!scope.allowed || !scope.institutionId) {
      await logAccessDenied(req, !scope.allowed ? scope.error : 'Institution ID required');
      res.status(403).json({ error: !scope.allowed ? scope.error : 'Institution ID required' });
      return;
    }

    const financialYearId = Number(b['financialYearId']);
    const month = Number(b['month']);
    const revenueCode = String(b['revenueCode'] || '').trim();
    const revenueHeadEn = String(b['revenueHeadEn'] || '').trim();
    const revenueHeadSi = String(b['revenueHeadSi'] || revenueHeadEn).trim();
    const revenueHeadTa = String(b['revenueHeadTa'] || revenueHeadEn).trim();

    if (!financialYearId || !month || month < 1 || month > 12 || !revenueCode || !revenueHeadEn) {
      res.status(400).json({
        error: 'Financial year, month (1-12), revenue code, and revenue head are required.',
      });
      return;
    }

    const collectedAmount = fromCents(toCents(b['collectedAmount'] ?? '0'));
    const remittedAmount = fromCents(toCents(b['remittedAmount'] ?? '0'));
    const pendingBalance = subtractMoney(collectedAmount, remittedAmount);

    const existing = await db
      .select({ id: revenueRemittances.id })
      .from(revenueRemittances)
      .where(
        and(
          eq(revenueRemittances.institutionId, scope.institutionId),
          eq(revenueRemittances.financialYearId, financialYearId),
          eq(revenueRemittances.month, month),
          eq(revenueRemittances.revenueCode, revenueCode),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      res.status(409).json({
        error: 'A revenue remittance record for this revenue code and month already exists.',
      });
      return;
    }

    const [created] = await db
      .insert(revenueRemittances)
      .values({
        institutionId: scope.institutionId,
        financialYearId,
        month,
        revenueCode,
        revenueHeadEn,
        revenueHeadSi,
        revenueHeadTa,
        collectedAmount,
        remittedAmount,
        pendingBalance,
        treasuryReceiptNumber: String(b['treasuryReceiptNumber'] || '').trim(),
        remittanceDate: String(b['remittanceDate'] || new Date().toISOString().slice(0, 10)).trim(),
        bankReference: String(b['bankReference'] || '').trim(),
        remarks: String(b['remarks'] || '').trim(),
        documentId: b['documentId'] ? Number(b['documentId']) : null,
        status: 'submitted',
        submittedBy: user.id,
        submittedAt: new Date(),
      })
      .returning();

    await recordAuditLog({
      userId: user.id,
      userEmail: user.email,
      institutionId: scope.institutionId,
      action: 'REVENUE_REMITTANCE_SUBMITTED',
      entityType: 'revenue_remittances',
      entityId: created.id,
      newValues: { month, revenueCode, collectedAmount, remittedAmount, pendingBalance },
      ipAddress: req.ip || '',
    });

    await createNotification({
      recipientRole: 'financial_officer',
      type: 'new_submission',
      titleEn: `Revenue Remittance Submitted (${revenueCode})`,
      titleSi: `ආදායම් ප්‍රේෂණය ඉදිරිපත් කර ඇත (${revenueCode})`,
      titleTa: `வருமான அனுப்புகை சமர்ப்பிக்கப்பட்டது (${revenueCode})`,
      messageEn: `Month ${month} revenue remittance (LKR ${remittedAmount}) submitted for verification.`,
      messageSi: `${month} මාසය සඳහා රු. ${remittedAmount} ක ආදායම් ප්‍රේෂණය ඉදිරිපත් කර ඇත.`,
      messageTa: `${month} ஆம் மாதத்திற்கு ரூ. ${remittedAmount} வருமான அனுப்புகை சமர்ப்பிக்கப்பட்டது.`,
      linkModule: 'revenue-remittances',
    });

    res.status(201).json({ revenueRemittance: created });
  } catch (error) {
    console.error('Create revenue remittance error:', error);
    res.status(400).json({
      error: error instanceof Error ? error.message : 'Failed to submit revenue remittance.',
    });
  }
});

router.put('/revenue-remittances/:id/resubmit', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const user = req.dbUser!;
    const rows = await db
      .select()
      .from(revenueRemittances)
      .where(eq(revenueRemittances.id, id))
      .limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'Revenue remittance record not found.' });
      return;
    }
    const prev = rows[0];
    const scope = resolveScopedInstitutionId(user, prev.institutionId);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }
    if (prev.status !== 'returned_for_correction') {
      res.status(400).json({ error: 'Only returned records can be resubmitted.' });
      return;
    }

    const b = req.body || {};
    const collectedAmount = fromCents(toCents(b['collectedAmount'] ?? prev.collectedAmount));
    const remittedAmount = fromCents(toCents(b['remittedAmount'] ?? prev.remittedAmount));
    const pendingBalance = subtractMoney(collectedAmount, remittedAmount);

    const [updated] = await db
      .update(revenueRemittances)
      .set({
        collectedAmount,
        remittedAmount,
        pendingBalance,
        treasuryReceiptNumber:
          b['treasuryReceiptNumber'] !== undefined
            ? String(b['treasuryReceiptNumber']).trim()
            : prev.treasuryReceiptNumber,
        remittanceDate:
          b['remittanceDate'] !== undefined
            ? String(b['remittanceDate']).trim()
            : prev.remittanceDate,
        bankReference:
          b['bankReference'] !== undefined
            ? String(b['bankReference']).trim()
            : prev.bankReference,
        remarks: b['remarks'] !== undefined ? String(b['remarks']).trim() : prev.remarks,
        documentId: b['documentId'] ? Number(b['documentId']) : prev.documentId,
        status: 'resubmitted',
        submittedBy: user.id,
        submittedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(revenueRemittances.id, id))
      .returning();

    await recordAuditLog({
      userId: user.id,
      userEmail: user.email,
      institutionId: prev.institutionId,
      action: 'REVENUE_REMITTANCE_RESUBMITTED',
      entityType: 'revenue_remittances',
      entityId: id,
      previousValues: { status: prev.status },
      newValues: { status: updated.status, collectedAmount, remittedAmount },
      ipAddress: req.ip || '',
    });

    res.json({ revenueRemittance: updated });
  } catch (error) {
    console.error('Resubmit revenue remittance error:', error);
    res.status(500).json({ error: 'Failed to resubmit revenue remittance.' });
  }
});

router.post(
  '/revenue-remittances/:id/review',
  requireAuth,
  requirePermission('review_monthly_accounts'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const user = req.dbUser!;
      const status = String(req.body?.['status'] || '');
      const reviewComments = String(req.body?.['reviewComments'] || '').trim();

      if (!['under_review', 'approved', 'returned_for_correction'].includes(status)) {
        res.status(400).json({ error: 'Invalid review decision.' });
        return;
      }

      const rows = await db
        .select()
        .from(revenueRemittances)
        .where(eq(revenueRemittances.id, id))
        .limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'Revenue remittance record not found.' });
        return;
      }
      const prev = rows[0];

      const [updated] = await db
        .update(revenueRemittances)
        .set({
          status,
          reviewComments,
          reviewedBy: user.id,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(revenueRemittances.id, id))
        .returning();

      await recordAuditLog({
        userId: user.id,
        userEmail: user.email,
        institutionId: prev.institutionId,
        action: `REVENUE_REMITTANCE_${status.toUpperCase()}`,
        entityType: 'revenue_remittances',
        entityId: id,
        previousValues: { status: prev.status },
        newValues: { status, reviewComments },
        ipAddress: req.ip || '',
      });

      await createNotification({
        recipientInstitutionId: prev.institutionId,
        type: status === 'approved' ? 'submission_approved' : 'submission_returned',
        titleEn: `Revenue Remittance ${status.replace(/_/g, ' ')} (${prev.revenueCode})`,
        titleSi: `ආදායම් ප්‍රේෂණ තීරණය (${prev.revenueCode})`,
        titleTa: `வருமான அனுப்புகை முடிவு (${prev.revenueCode})`,
        messageEn:
          reviewComments ||
          `Month ${prev.month} revenue remittance (${prev.revenueCode}) updated to ${status}.`,
        messageSi:
          reviewComments ||
          `${prev.month} මාසයේ ආදායම් ප්‍රේෂණය (${prev.revenueCode}) යාවත්කාලීන කරන ලදී.`,
        messageTa:
          reviewComments ||
          `${prev.month} ஆம் மாத வருமான அனுப்புகை (${prev.revenueCode}) புதுப்பிக்கப்பட்டது.`,
        linkModule: 'revenue-remittances',
      });

      res.json({ revenueRemittance: updated });
    } catch (error) {
      console.error('Review revenue remittance error:', error);
      res.status(500).json({ error: 'Failed to update revenue remittance review.' });
    }
  },
);

router.post(
  '/revenue-remittances/:id/issue-receipt',
  requireAuth,
  requirePermission('review_monthly_accounts'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid revenue remittance ID.' });
        return;
      }

      const user = req.dbUser!;
      const b = req.body || {};
      const customReceiptNumber =
        typeof b['headOfficeReceiptNumber'] === 'string'
          ? b['headOfficeReceiptNumber'].trim()
          : '';
      const receiptRemarks =
        typeof b['receiptRemarks'] === 'string' ? b['receiptRemarks'].trim() : '';
      const markApproved = b['markApproved'] !== false;
      const receiptDocumentId = b['receiptDocumentId'] ? Number(b['receiptDocumentId']) : null;

      if (receiptDocumentId !== null) {
        if (!Number.isInteger(receiptDocumentId) || receiptDocumentId <= 0) {
          res.status(400).json({ error: 'Invalid receipt document ID.' });
          return;
        }
        const docCheck = await db
          .select({ id: documentAttachments.id })
          .from(documentAttachments)
          .where(eq(documentAttachments.id, receiptDocumentId))
          .limit(1);
        if (docCheck.length === 0) {
          res.status(400).json({ error: 'Attached receipt document not found.' });
          return;
        }
      }

      const rows = await db
        .select({
          remittance: revenueRemittances,
          yearCode: financialYears.yearCode,
        })
        .from(revenueRemittances)
        .innerJoin(financialYears, eq(revenueRemittances.financialYearId, financialYears.id))
        .where(eq(revenueRemittances.id, id))
        .limit(1);

      if (rows.length === 0) {
        res.status(404).json({ error: 'Revenue remittance record not found.' });
        return;
      }

      const prev = rows[0].remittance;
      const yearCode = rows[0].yearCode;

      let finalReceiptNumber = customReceiptNumber || prev.headOfficeReceiptNumber;
      if (!finalReceiptNumber) {
        const existingIssued = await db
          .select({ id: revenueRemittances.id })
          .from(revenueRemittances)
          .where(ne(revenueRemittances.headOfficeReceiptNumber, ''));
        const nextSeq = existingIssued.length + 1;
        finalReceiptNumber = `UPFMS-RCT-${yearCode}-${String(nextSeq).padStart(4, '0')}`;
      } else if (finalReceiptNumber !== prev.headOfficeReceiptNumber) {
        const dupRows = await db
          .select({ id: revenueRemittances.id })
          .from(revenueRemittances)
          .where(eq(revenueRemittances.headOfficeReceiptNumber, finalReceiptNumber))
          .limit(1);
        if (dupRows.length > 0 && dupRows[0].id !== prev.id) {
          res.status(409).json({
            error: `Head Office Receipt number "${finalReceiptNumber}" has already been issued.`,
          });
          return;
        }
      }

      const shouldApprove =
        markApproved && ['submitted', 'under_review', 'resubmitted'].includes(prev.status);

      const [updated] = await db
        .update(revenueRemittances)
        .set({
          headOfficeReceiptNumber: finalReceiptNumber,
          receiptIssuedAt: new Date(),
          receiptIssuedBy: user.id,
          receiptRemarks,
          receiptDocumentId: receiptDocumentId ?? prev.receiptDocumentId,
          ...(shouldApprove
            ? {
                status: 'approved',
                reviewedBy: user.id,
                reviewedAt: new Date(),
                reviewComments:
                  prev.reviewComments ||
                  receiptRemarks ||
                  `Official Head Office receipt ${finalReceiptNumber} issued.`,
              }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(revenueRemittances.id, id))
        .returning();

      await recordAuditLog({
        userId: user.id,
        userEmail: user.email,
        institutionId: prev.institutionId,
        action: 'REVENUE_RECEIPT_ISSUED',
        entityType: 'revenue_remittances',
        entityId: id,
        previousValues: {
          headOfficeReceiptNumber: prev.headOfficeReceiptNumber,
          status: prev.status,
        },
        newValues: {
          headOfficeReceiptNumber: finalReceiptNumber,
          status: updated.status,
          remittedAmount: prev.remittedAmount,
          receiptDocumentId: updated.receiptDocumentId,
        },
        ipAddress: req.ip || '',
      });

      await createNotification({
        recipientInstitutionId: prev.institutionId,
        type: 'submission_approved',
        titleEn: `Official Revenue Receipt Issued (${finalReceiptNumber})`,
        titleSi: `නිල ආදායම් රිසිට්පත නිකුත් කරන ලදී (${finalReceiptNumber})`,
        titleTa: `உத்தியோகபூர்வ வருமானப் பற்றுச்சீட்டு வழங்கப்பட்டது (${finalReceiptNumber})`,
        messageEn: `Uva Provincial Financial Management Office issued official receipt ${finalReceiptNumber} for your month ${prev.month} revenue remittance (${prev.revenueCode}, LKR ${prev.remittedAmount}).`,
        messageSi: `${prev.month} මාසයේ ආදායම් ප්‍රේෂණය (${prev.revenueCode}, රු. ${prev.remittedAmount}) සඳහා ඌව පළාත් මූල්‍ය කළමනාකරණ කාර්යාලය විසින් නිල රිසිට්පත් අංක ${finalReceiptNumber} නිකුත් කරන ලදී.`,
        messageTa: `${prev.month} ஆம் மாத வருமான அனுப்புகைக்கு (${prev.revenueCode}, ரூ. ${prev.remittedAmount}) ஊவா மாகாண நிதி முகாமைத்துவ அலுவலகம் உத்தியோகபூர்வ பற்றுச்சீட்டு ${finalReceiptNumber} வழங்கியுள்ளது.`,
        linkModule: 'revenue-remittances',
      });

      res.json({ revenueRemittance: updated });
    } catch (error) {
      console.error('Issue Head Office receipt error:', error);
      res.status(500).json({ error: 'Failed to issue official revenue receipt.' });
    }
  },
);

router.post(
  '/revenue-remittances/remind',
  requireAuth,
  requirePermission('send_notifications'),
  async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const b = req.body || {};
      const institutionId = b['institutionId'] ? Number(b['institutionId']) : null;
      const month = b['month'] ? Number(b['month']) : 11;
      const customNote = typeof b['customMessage'] === 'string' ? b['customMessage'].trim() : '';

      const titleEn = `Revenue Remittance Reminder — Month ${month}`;
      const titleSi = `ආදායම් ප්‍රේෂණ සිහිකැඳවීම — ${month} මාසය`;
      const titleTa = `வருமான அனுப்புகை நினைவூட்டல் — மாதம் ${month}`;

      const messageEn =
        customNote ||
        `Please remit all collected provincial revenue for month ${month} to the Provincial Treasury and upload the certified remittance statement in UPFMS.`;
      const messageSi =
        customNote ||
        `${month} මාසයට අදාළ රැස් කළ සියලුම පළාත් ආදායම් පළාත් භාණ්ඩාගාර ගිණුමට ප්‍රේෂණය කර UPFMS හරහා සහතික කළ ප්‍රකාශනය ඉදිරිපත් කරන්න.`;
      const messageTa =
        customNote ||
        `${month} ஆம் மாதத்தில் வசூலிக்கப்பட்ட அனைத்து மாகாண வருமானத்தையும் மாகாண திறைசேரிக்கு அனுப்பி UPFMS இல் சான்றளிக்கப்பட்ட கூற்றைச் சமர்ப்பிக்கவும்.`;

      let targetIds: number[] = [];
      if (institutionId) {
        const [inst] = await db
          .select({ id: institutions.id, requiredReports: institutions.requiredReports })
          .from(institutions)
          .where(eq(institutions.id, institutionId))
          .limit(1);
        if (!inst) {
          res.status(404).json({ error: 'Institution not found.' });
          return;
        }
        if (!b['force'] && !isReportRequired(inst.requiredReports, 'revenue_remittance')) {
          res.status(400).json({
            error: 'Revenue remittance report is not required for this institution.',
          });
          return;
        }
        targetIds = [institutionId];
      } else {
        const [activeFy] = await db
          .select({ id: financialYears.id })
          .from(financialYears)
          .where(eq(financialYears.isActive, true))
          .limit(1);

        const activeInsts = await db
          .select({ id: institutions.id, requiredReports: institutions.requiredReports })
          .from(institutions)
          .where(eq(institutions.status, 'active'));

        const requiredInsts = activeInsts.filter((i) =>
          isReportRequired(i.requiredReports, 'revenue_remittance'),
        );

        if (activeFy && b['remindAllPending'] === true) {
          const monthRemits = await db
            .select({ institutionId: revenueRemittances.institutionId })
            .from(revenueRemittances)
            .where(
              and(
                eq(revenueRemittances.financialYearId, activeFy.id),
                eq(revenueRemittances.month, month),
              ),
            );
          const remittedSet = new Set(monthRemits.map((r) => r.institutionId));
          targetIds = requiredInsts.filter((i) => !remittedSet.has(i.id)).map((i) => i.id);
        } else {
          targetIds = requiredInsts.map((i) => i.id);
        }
      }

      for (const targetInstId of targetIds) {
        await createNotification({
          recipientInstitutionId: targetInstId,
          type: 'deadline_reminder',
          titleEn,
          titleSi,
          titleTa,
          messageEn,
          messageSi,
          messageTa,
          linkModule: 'revenue-remittances',
        });
      }

      await recordAuditLog({
        userId: user.id,
        userEmail: user.email,
        institutionId,
        action: 'REVENUE_REMITTANCE_REMINDER_SENT',
        entityType: 'notifications',
        entityId: institutionId ?? 'bulk',
        newValues: { month, recipientsCount: targetIds.length },
        ipAddress: req.ip || '',
      });

      res.status(201).json({ ok: true, recipientsCount: targetIds.length });
    } catch (error) {
      console.error('Revenue remittance reminder error:', error);
      res.status(500).json({ error: 'Failed to dispatch revenue remittance reminders.' });
    }
  },
);

// ============================================================================
// 2. ADVANCE 'B' ACCOUNT INFORMATION COLLECTION (අත්තිකාරම් 'බී' ගිණුම)
// ============================================================================

router.get('/advance-b-accounts', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const scope = resolveScopedInstitutionId(user, req.query['institutionId'] as string | undefined);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }

    const financialYearId = req.query['financialYearId'] ? Number(req.query['financialYearId']) : null;
    const month = req.query['month'] ? Number(req.query['month']) : null;
    const status = typeof req.query['status'] === 'string' ? req.query['status'] : '';

    const conditions = [];
    if (scope.institutionId !== null) conditions.push(eq(advanceBAccounts.institutionId, scope.institutionId));
    if (financialYearId) conditions.push(eq(advanceBAccounts.financialYearId, financialYearId));
    if (month && month >= 1 && month <= 12) conditions.push(eq(advanceBAccounts.month, month));
    if (status && status !== 'all') conditions.push(eq(advanceBAccounts.status, status));

    const rows = await db
      .select({
        id: advanceBAccounts.id,
        institutionId: advanceBAccounts.institutionId,
        institutionCode: institutions.institutionCode,
        institutionNameEn: institutions.nameEn,
        institutionNameSi: institutions.nameSi,
        institutionNameTa: institutions.nameTa,
        financialYearId: advanceBAccounts.financialYearId,
        yearCode: financialYears.yearCode,
        month: advanceBAccounts.month,
        advanceAccountCode: advanceBAccounts.advanceAccountCode,
        accountTitleEn: advanceBAccounts.accountTitleEn,
        accountTitleSi: advanceBAccounts.accountTitleSi,
        accountTitleTa: advanceBAccounts.accountTitleTa,
        authorizedDebitLimit: advanceBAccounts.authorizedDebitLimit,
        openingBalance: advanceBAccounts.openingBalance,
        monthlyDebits: advanceBAccounts.monthlyDebits,
        monthlyCredits: advanceBAccounts.monthlyCredits,
        closingBalance: advanceBAccounts.closingBalance,
        activeBorrowersCount: advanceBAccounts.activeBorrowersCount,
        overdueRecoveriesAmount: advanceBAccounts.overdueRecoveriesAmount,
        reconciledWithTreasury: advanceBAccounts.reconciledWithTreasury,
        remarks: advanceBAccounts.remarks,
        documentId: advanceBAccounts.documentId,
        documentFilename: documentAttachments.originalFilename,
        status: advanceBAccounts.status,
        submittedAt: advanceBAccounts.submittedAt,
        reviewedAt: advanceBAccounts.reviewedAt,
        reviewComments: advanceBAccounts.reviewComments,
      })
      .from(advanceBAccounts)
      .innerJoin(institutions, eq(advanceBAccounts.institutionId, institutions.id))
      .innerJoin(financialYears, eq(advanceBAccounts.financialYearId, financialYears.id))
      .leftJoin(documentAttachments, eq(advanceBAccounts.documentId, documentAttachments.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(advanceBAccounts.submittedAt));

    let missingAdvanceBInstitutions: Array<{
      id: number;
      institutionCode: string;
      nameEn: string;
      nameSi: string;
      nameTa: string;
      district: string;
    }> = [];
    let advRequiredStats = { requiredCount: 0, submittedRequiredCount: 0, compliancePercent: null as number | null };

    if (user.primaryRole === 'super_admin' || user.primaryRole === 'financial_officer') {
      const targetMonth = month && month >= 1 && month <= 12 ? month : 11;
      const targetFy =
        financialYearId ||
        (
          await db
            .select({ id: financialYears.id })
            .from(financialYears)
            .where(eq(financialYears.isActive, true))
            .limit(1)
        )[0]?.id;

      if (targetFy) {
        const [activeInsts, monthAdv] = await Promise.all([
          db
            .select({
              id: institutions.id,
              institutionCode: institutions.institutionCode,
              nameEn: institutions.nameEn,
              nameSi: institutions.nameSi,
              nameTa: institutions.nameTa,
              district: institutions.district,
              requiredReports: institutions.requiredReports,
            })
            .from(institutions)
            .where(eq(institutions.status, 'active'))
            .orderBy(institutions.institutionCode),
          db
            .select({ institutionId: advanceBAccounts.institutionId })
            .from(advanceBAccounts)
            .where(
              and(
                eq(advanceBAccounts.financialYearId, targetFy),
                eq(advanceBAccounts.month, targetMonth),
              ),
            ),
        ]);
        const requiredInsts = activeInsts.filter((i) =>
          isReportRequired(i.requiredReports, 'advance_b_account'),
        );
        const submittedSet = new Set(monthAdv.map((a) => a.institutionId));
        const submittedRequiredCount = requiredInsts.filter((i) => submittedSet.has(i.id)).length;
        advRequiredStats = {
          requiredCount: requiredInsts.length,
          submittedRequiredCount,
          compliancePercent: computeCompliancePercent(submittedRequiredCount, requiredInsts.length),
        };
        missingAdvanceBInstitutions = requiredInsts
          .filter((i) => !submittedSet.has(i.id))
          .map(({ requiredReports: _rr, ...rest }) => rest);
      }
    }

    res.json({
      advanceBAccounts: rows,
      missingAdvanceBInstitutions,
      ...advRequiredStats,
    });
  } catch (error) {
    console.error('List Advance B accounts error:', error);
    res.status(500).json({ error: 'Failed to load Advance B account records.' });
  }
});

router.post('/advance-b-accounts', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const b = req.body || {};
    const scope = resolveScopedInstitutionId(user, b['institutionId']);
    if (!scope.allowed || !scope.institutionId) {
      await logAccessDenied(req, !scope.allowed ? scope.error : 'Institution ID required');
      res.status(403).json({ error: !scope.allowed ? scope.error : 'Institution ID required' });
      return;
    }

    const financialYearId = Number(b['financialYearId']);
    const month = Number(b['month']);
    const advanceAccountCode = String(b['advanceAccountCode'] || '').trim();
    const accountTitleEn = String(
      b['accountTitleEn'] || "Public Officers' Advance Account 'B'",
    ).trim();
    const accountTitleSi = String(
      b['accountTitleSi'] || "රාජ්‍ය නිලධාරීන්ගේ අත්තිකාරම් 'බී' ගිණුම",
    ).trim();
    const accountTitleTa = String(
      b['accountTitleTa'] || "அரச உத்தியோகத்தர் முற்பணம் 'B' கணக்கு",
    ).trim();

    if (!financialYearId || !month || month < 1 || month > 12 || !advanceAccountCode) {
      res.status(400).json({
        error: 'Financial year, month (1-12), and Advance B Account code are required.',
      });
      return;
    }

    const authorizedDebitLimit = fromCents(toCents(b['authorizedDebitLimit'] ?? '0'));
    const openingBalance = fromCents(toCents(b['openingBalance'] ?? '0'));
    const monthlyDebits = fromCents(toCents(b['monthlyDebits'] ?? '0'));
    const monthlyCredits = fromCents(toCents(b['monthlyCredits'] ?? '0'));
    const closingCents = toCents(openingBalance) + toCents(monthlyDebits) - toCents(monthlyCredits);
    const closingBalance = fromCents(closingCents);
    const overdueRecoveriesAmount = fromCents(toCents(b['overdueRecoveriesAmount'] ?? '0'));
    const activeBorrowersCount = Math.max(0, Math.floor(Number(b['activeBorrowersCount'] || 0)));

    const existing = await db
      .select({ id: advanceBAccounts.id })
      .from(advanceBAccounts)
      .where(
        and(
          eq(advanceBAccounts.institutionId, scope.institutionId),
          eq(advanceBAccounts.financialYearId, financialYearId),
          eq(advanceBAccounts.month, month),
          eq(advanceBAccounts.advanceAccountCode, advanceAccountCode),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      res.status(409).json({
        error: 'An Advance B Account return for this account code and month already exists.',
      });
      return;
    }

    const [created] = await db
      .insert(advanceBAccounts)
      .values({
        institutionId: scope.institutionId,
        financialYearId,
        month,
        advanceAccountCode,
        accountTitleEn,
        accountTitleSi,
        accountTitleTa,
        authorizedDebitLimit,
        openingBalance,
        monthlyDebits,
        monthlyCredits,
        closingBalance,
        activeBorrowersCount,
        overdueRecoveriesAmount,
        reconciledWithTreasury: Boolean(b['reconciledWithTreasury']),
        remarks: String(b['remarks'] || '').trim(),
        documentId: b['documentId'] ? Number(b['documentId']) : null,
        status: 'submitted',
        submittedBy: user.id,
        submittedAt: new Date(),
      })
      .returning();

    await recordAuditLog({
      userId: user.id,
      userEmail: user.email,
      institutionId: scope.institutionId,
      action: 'ADVANCE_B_SUBMITTED',
      entityType: 'advance_b_accounts',
      entityId: created.id,
      newValues: { month, advanceAccountCode, closingBalance, authorizedDebitLimit },
      ipAddress: req.ip || '',
    });

    await createNotification({
      recipientRole: 'financial_officer',
      type: 'new_submission',
      titleEn: `Advance 'B' Account Return Submitted (${advanceAccountCode})`,
      titleSi: `අත්තිකාරම් 'බී' ගිණුම් වාර්තාව ඉදිරිපත් කර ඇත (${advanceAccountCode})`,
      titleTa: `முற்பணம் 'B' கணக்கு அறிக்கை சமர்ப்பிக்கப்பட்டது (${advanceAccountCode})`,
      messageEn: `Month ${month} Advance B closing balance: LKR ${closingBalance}.`,
      messageSi: `${month} මාසයේ අත්තිකාරම් 'බී' ගිණුමේ අවසන් ශේෂය: රු. ${closingBalance}.`,
      messageTa: `${month} ஆம் மாத முற்பணம் 'B' இறுதி இருப்பு: ரூ. ${closingBalance}.`,
      linkModule: 'advance-b-accounts',
    });

    res.status(201).json({ advanceBAccount: created });
  } catch (error) {
    console.error('Create Advance B error:', error);
    res.status(400).json({
      error: error instanceof Error ? error.message : 'Failed to submit Advance B Account return.',
    });
  }
});

router.put('/advance-b-accounts/:id/resubmit', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const user = req.dbUser!;
    const rows = await db
      .select()
      .from(advanceBAccounts)
      .where(eq(advanceBAccounts.id, id))
      .limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'Advance B account record not found.' });
      return;
    }
    const prev = rows[0];
    const scope = resolveScopedInstitutionId(user, prev.institutionId);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }
    if (prev.status !== 'returned_for_correction') {
      res.status(400).json({ error: 'Only returned records can be resubmitted.' });
      return;
    }

    const b = req.body || {};
    const authorizedDebitLimit = fromCents(
      toCents(b['authorizedDebitLimit'] ?? prev.authorizedDebitLimit),
    );
    const openingBalance = fromCents(toCents(b['openingBalance'] ?? prev.openingBalance));
    const monthlyDebits = fromCents(toCents(b['monthlyDebits'] ?? prev.monthlyDebits));
    const monthlyCredits = fromCents(toCents(b['monthlyCredits'] ?? prev.monthlyCredits));
    const closingBalance = fromCents(
      toCents(openingBalance) + toCents(monthlyDebits) - toCents(monthlyCredits),
    );

    const [updated] = await db
      .update(advanceBAccounts)
      .set({
        authorizedDebitLimit,
        openingBalance,
        monthlyDebits,
        monthlyCredits,
        closingBalance,
        activeBorrowersCount:
          b['activeBorrowersCount'] !== undefined
            ? Math.max(0, Math.floor(Number(b['activeBorrowersCount'])))
            : prev.activeBorrowersCount,
        overdueRecoveriesAmount:
          b['overdueRecoveriesAmount'] !== undefined
            ? fromCents(toCents(b['overdueRecoveriesAmount']))
            : prev.overdueRecoveriesAmount,
        reconciledWithTreasury:
          b['reconciledWithTreasury'] !== undefined
            ? Boolean(b['reconciledWithTreasury'])
            : prev.reconciledWithTreasury,
        remarks: b['remarks'] !== undefined ? String(b['remarks']).trim() : prev.remarks,
        documentId: b['documentId'] ? Number(b['documentId']) : prev.documentId,
        status: 'resubmitted',
        submittedBy: user.id,
        submittedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(advanceBAccounts.id, id))
      .returning();

    await recordAuditLog({
      userId: user.id,
      userEmail: user.email,
      institutionId: prev.institutionId,
      action: 'ADVANCE_B_RESUBMITTED',
      entityType: 'advance_b_accounts',
      entityId: id,
      previousValues: { status: prev.status },
      newValues: { status: updated.status, closingBalance },
      ipAddress: req.ip || '',
    });

    res.json({ advanceBAccount: updated });
  } catch (error) {
    console.error('Resubmit Advance B error:', error);
    res.status(500).json({ error: 'Failed to resubmit Advance B account record.' });
  }
});

router.post(
  '/advance-b-accounts/:id/review',
  requireAuth,
  requirePermission('review_monthly_accounts'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const user = req.dbUser!;
      const status = String(req.body?.['status'] || '');
      const reviewComments = String(req.body?.['reviewComments'] || '').trim();

      if (!['under_review', 'approved', 'returned_for_correction'].includes(status)) {
        res.status(400).json({ error: 'Invalid review decision.' });
        return;
      }

      const rows = await db
        .select()
        .from(advanceBAccounts)
        .where(eq(advanceBAccounts.id, id))
        .limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'Advance B account record not found.' });
        return;
      }
      const prev = rows[0];

      const [updated] = await db
        .update(advanceBAccounts)
        .set({
          status,
          reviewComments,
          reviewedBy: user.id,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(advanceBAccounts.id, id))
        .returning();

      await recordAuditLog({
        userId: user.id,
        userEmail: user.email,
        institutionId: prev.institutionId,
        action: `ADVANCE_B_${status.toUpperCase()}`,
        entityType: 'advance_b_accounts',
        entityId: id,
        previousValues: { status: prev.status },
        newValues: { status, reviewComments },
        ipAddress: req.ip || '',
      });

      await createNotification({
        recipientInstitutionId: prev.institutionId,
        type: status === 'approved' ? 'submission_approved' : 'submission_returned',
        titleEn: `Advance 'B' Account ${status.replace(/_/g, ' ')} (${prev.advanceAccountCode})`,
        titleSi: `අත්තිකාරම් 'බී' ගිණුම් තීරණය (${prev.advanceAccountCode})`,
        titleTa: `முற்பணம் 'B' கணக்கு முடிவு (${prev.advanceAccountCode})`,
        messageEn:
          reviewComments ||
          `Month ${prev.month} Advance B return (${prev.advanceAccountCode}) updated to ${status}.`,
        messageSi:
          reviewComments ||
          `${prev.month} මාසයේ අත්තිකාරම් 'බී' ගිණුම් වාර්තාව යාවත්කාලීන කරන ලදී.`,
        messageTa:
          reviewComments ||
          `${prev.month} ஆம் மாத முற்பணம் 'B' கணக்கு அறிக்கை புதுப்பிக்கப்பட்டது.`,
        linkModule: 'advance-b-accounts',
      });

      res.json({ advanceBAccount: updated });
    } catch (error) {
      console.error('Review Advance B error:', error);
      res.status(500).json({ error: 'Failed to update Advance B account review.' });
    }
  },
);

router.post(
  '/advance-b-accounts/remind',
  requireAuth,
  requirePermission('send_notifications'),
  async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const b = req.body || {};
      const institutionId = b['institutionId'] ? Number(b['institutionId']) : null;
      const month = b['month'] ? Number(b['month']) : 11;
      const customNote = typeof b['customMessage'] === 'string' ? b['customMessage'].trim() : '';

      const titleEn = `Advance 'B' Account Information Request — Month ${month}`;
      const titleSi = `අත්තිකාරම් 'බී' ගිණුම් තොරතුරු කැඳවීම — ${month} මාසය`;
      const titleTa = `முற்பணம் 'B' கணக்கு விபரக் கோரிக்கை — மாதம் ${month}`;

      const messageEn =
        customNote ||
        `Please submit your monthly Public Officers' Advance Account 'B' return (opening/closing balances, debits, recoveries, and overdue loans) for month ${month} via UPFMS.`;
      const messageSi =
        customNote ||
        `${month} මාසය සඳහා රාජ්‍ය නිලධාරීන්ගේ අත්තිකාරම් 'බී' ගිණුමේ ශේෂයන්, හර/බැර සහ අයකර ගැනීම් තොරතුරු UPFMS වෙත ඉදිරිපත් කරන්න.`;
      const messageTa =
        customNote ||
        `${month} ஆம் மாதத்திற்கான அரச உத்தியோகத்தர் முற்பணம் 'B' கணக்கு இருப்புகள் மற்றும் மீள்பெறுதல் விபரங்களை UPFMS வழியாகச் சமர்ப்பிக்கவும்.`;

      let targetIds: number[] = [];
      if (institutionId) {
        const [inst] = await db
          .select({ id: institutions.id, requiredReports: institutions.requiredReports })
          .from(institutions)
          .where(eq(institutions.id, institutionId))
          .limit(1);
        if (!inst) {
          res.status(404).json({ error: 'Institution not found.' });
          return;
        }
        if (!b['force'] && !isReportRequired(inst.requiredReports, 'advance_b_account')) {
          res.status(400).json({
            error: "Advance 'B' account return is not required for this institution.",
          });
          return;
        }
        targetIds = [institutionId];
      } else {
        const [activeFy] = await db
          .select({ id: financialYears.id })
          .from(financialYears)
          .where(eq(financialYears.isActive, true))
          .limit(1);

        const activeInsts = await db
          .select({ id: institutions.id, requiredReports: institutions.requiredReports })
          .from(institutions)
          .where(eq(institutions.status, 'active'));

        const requiredInsts = activeInsts.filter((i) =>
          isReportRequired(i.requiredReports, 'advance_b_account'),
        );

        if (activeFy && b['remindAllPending'] === true) {
          const monthAdv = await db
            .select({ institutionId: advanceBAccounts.institutionId })
            .from(advanceBAccounts)
            .where(
              and(
                eq(advanceBAccounts.financialYearId, activeFy.id),
                eq(advanceBAccounts.month, month),
              ),
            );
          const submittedSet = new Set(monthAdv.map((a) => a.institutionId));
          targetIds = requiredInsts.filter((i) => !submittedSet.has(i.id)).map((i) => i.id);
        } else {
          targetIds = requiredInsts.map((i) => i.id);
        }
      }

      for (const targetInstId of targetIds) {
        await createNotification({
          recipientInstitutionId: targetInstId,
          type: 'deadline_reminder',
          titleEn,
          titleSi,
          titleTa,
          messageEn,
          messageSi,
          messageTa,
          linkModule: 'advance-b-accounts',
        });
      }

      await recordAuditLog({
        userId: user.id,
        userEmail: user.email,
        institutionId,
        action: 'ADVANCE_B_INFO_REQUEST_SENT',
        entityType: 'notifications',
        entityId: institutionId ?? 'bulk',
        newValues: { month, recipientsCount: targetIds.length },
        ipAddress: req.ip || '',
      });

      res.status(201).json({ ok: true, recipientsCount: targetIds.length });
    } catch (error) {
      console.error('Advance B reminder error:', error);
      res.status(500).json({ error: 'Failed to send Advance B information request.' });
    }
  },
);

export default router;

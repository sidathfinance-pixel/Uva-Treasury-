import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  bankAccounts,
  bankReconciliations,
  documentAttachments,
  financialYears,
  institutions,
} from '../db/schema.ts';
import {
  computeReconciledBalance,
  fromCents,
  isValidZipDocumentMeta,
  toCents,
} from '../lib/financial.ts';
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

async function verifyRequiredZipDocument(
  rawDocId: unknown,
  institutionId: number,
): Promise<{ ok: true; docId: number } | { ok: false; error: string }> {
  const docId = rawDocId !== undefined && rawDocId !== null && rawDocId !== '' ? Number(rawDocId) : null;
  if (!docId || !Number.isInteger(docId) || docId <= 0) {
    return {
      ok: false,
      error: 'A supporting ZIP archive (.zip) must be uploaded before submitting the bank reconciliation.',
    };
  }
  const rows = await db
    .select({
      id: documentAttachments.id,
      institutionId: documentAttachments.institutionId,
      originalFilename: documentAttachments.originalFilename,
      storedFilename: documentAttachments.storedFilename,
      mimeType: documentAttachments.mimeType,
    })
    .from(documentAttachments)
    .where(eq(documentAttachments.id, docId))
    .limit(1);

  if (rows.length === 0) {
    return { ok: false, error: 'Attached ZIP document was not found.' };
  }
  if (rows[0].institutionId !== institutionId) {
    return { ok: false, error: 'Attached ZIP document does not belong to this institution.' };
  }
  if (!isValidZipDocumentMeta(rows[0])) {
    return { ok: false, error: 'Bank reconciliation requires a valid .zip archive attachment.' };
  }
  return { ok: true, docId };
}

router.get('/', requireAuth, async (req: AuthRequest, res) => {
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
    const district = typeof req.query['district'] === 'string' ? req.query['district'] : '';

    const conditions = [];
    if (scope.institutionId !== null) {
      conditions.push(eq(bankReconciliations.institutionId, scope.institutionId));
    }
    if (financialYearId) {
      conditions.push(eq(bankReconciliations.financialYearId, financialYearId));
    }
    if (month && month >= 1 && month <= 12) {
      conditions.push(eq(bankReconciliations.month, month));
    }
    if (status && status !== 'all' && status !== 'not_submitted') {
      conditions.push(eq(bankReconciliations.status, status));
    }

    const rows = await db
      .select({
        id: bankReconciliations.id,
        institutionId: bankReconciliations.institutionId,
        institutionCode: institutions.institutionCode,
        institutionNameEn: institutions.nameEn,
        institutionNameSi: institutions.nameSi,
        institutionNameTa: institutions.nameTa,
        district: institutions.district,
        financialYearId: bankReconciliations.financialYearId,
        yearCode: financialYears.yearCode,
        month: bankReconciliations.month,
        bankAccountId: bankReconciliations.bankAccountId,
        bankName: bankAccounts.bankName,
        accountNumber: bankAccounts.accountNumber,
        cashBookBalance: bankReconciliations.cashBookBalance,
        bankStatementBalance: bankReconciliations.bankStatementBalance,
        unpresentedCheques: bankReconciliations.unpresentedCheques,
        unrealizedDeposits: bankReconciliations.unrealizedDeposits,
        reconciledBalance: bankReconciliations.reconciledBalance,
        remarks: bankReconciliations.remarks,
        documentId: bankReconciliations.documentId,
        documentFilename: documentAttachments.originalFilename,
        status: bankReconciliations.status,
        version: bankReconciliations.version,
        submittedAt: bankReconciliations.submittedAt,
        reviewedAt: bankReconciliations.reviewedAt,
        reviewComments: bankReconciliations.reviewComments,
      })
      .from(bankReconciliations)
      .innerJoin(institutions, eq(bankReconciliations.institutionId, institutions.id))
      .innerJoin(financialYears, eq(bankReconciliations.financialYearId, financialYears.id))
      .innerJoin(bankAccounts, eq(bankReconciliations.bankAccountId, bankAccounts.id))
      .leftJoin(documentAttachments, eq(bankReconciliations.documentId, documentAttachments.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(bankReconciliations.submittedAt));

    const filtered =
      district && district !== 'all' ? rows.filter((r) => r.district === district) : rows;

    res.json({ reconciliations: filtered });
  } catch (error) {
    console.error('List bank reconciliations error:', error);
    res.status(500).json({ error: 'Failed to load bank reconciliations.' });
  }
});

router.get('/matrix', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const scope = resolveScopedInstitutionId(user, req.query['institutionId'] as string | undefined);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }

    const fyIdParam = req.query['financialYearId'] ? Number(req.query['financialYearId']) : null;
    const years = await db.select().from(financialYears);
    const activeFy = fyIdParam
      ? years.find((y) => y.id === fyIdParam)
      : years.find((y) => y.isActive) || years[0];

    if (!activeFy) {
      res.json({ matrix: [], financialYear: null });
      return;
    }

    const instConditions = [eq(institutions.status, 'active')];
    if (scope.institutionId !== null) {
      instConditions.push(eq(institutions.id, scope.institutionId));
    }

    const [instRows, recRows] = await Promise.all([
      db.select().from(institutions).where(and(...instConditions)).orderBy(institutions.institutionCode),
      db
        .select()
        .from(bankReconciliations)
        .where(eq(bankReconciliations.financialYearId, activeFy.id)),
    ]);

    let totalRequiredSlots = 0;
    let totalSubmittedSlots = 0;
    const matrix = instRows.map((inst) => {
      const required = isReportRequired(inst.requiredReports, 'bank_reconciliation');
      const months: Record<number, string> = {};
      for (let m = 1; m <= 12; m++) {
        const match = recRows.find((r) => r.institutionId === inst.id && r.month === m);
        if (!required) {
          months[m] = match ? match.status : 'not_required';
        } else {
          totalRequiredSlots += 1;
          if (match) {
            totalSubmittedSlots += 1;
            months[m] = match.status;
          } else {
            months[m] = 'not_submitted';
          }
        }
      }
      return {
        institutionId: inst.id,
        institutionCode: inst.institutionCode,
        nameEn: inst.nameEn,
        nameSi: inst.nameSi,
        nameTa: inst.nameTa,
        district: inst.district,
        required,
        months,
      };
    });

    res.json({
      matrix,
      financialYear: activeFy,
      requiredInstitutionsCount: instRows.filter((i) =>
        isReportRequired(i.requiredReports, 'bank_reconciliation'),
      ).length,
      overallCompliancePercent: computeCompliancePercent(totalSubmittedSlots, totalRequiredSlots),
    });
  } catch (error) {
    console.error('Compliance matrix error:', error);
    res.status(500).json({ error: 'Failed to load compliance matrix.' });
  }
});

router.post('/', requireAuth, async (req: AuthRequest, res) => {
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
    const bankAccountId = Number(b['bankAccountId']);

    if (!financialYearId || !month || month < 1 || month > 12 || !bankAccountId) {
      res.status(400).json({ error: 'Financial year, month (1-12), and bank account are required.' });
      return;
    }

    // Verify bank account belongs to this institution
    const acct = await db
      .select()
      .from(bankAccounts)
      .where(and(eq(bankAccounts.id, bankAccountId), eq(bankAccounts.institutionId, scope.institutionId)))
      .limit(1);

    if (acct.length === 0) {
      res.status(400).json({ error: 'Selected bank account does not belong to this institution.' });
      return;
    }

    // Prevent accidental duplicates
    const existing = await db
      .select({ id: bankReconciliations.id, status: bankReconciliations.status })
      .from(bankReconciliations)
      .where(
        and(
          eq(bankReconciliations.institutionId, scope.institutionId),
          eq(bankReconciliations.financialYearId, financialYearId),
          eq(bankReconciliations.month, month),
          eq(bankReconciliations.bankAccountId, bankAccountId),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      res.status(409).json({
        error:
          'A reconciliation submission already exists for this bank account and month. Use resubmission if it was returned for correction.',
      });
      return;
    }

    const docCheck = await verifyRequiredZipDocument(b['documentId'], scope.institutionId);
    if (!docCheck.ok) {
      res.status(400).json({ error: docCheck.error });
      return;
    }

    const cashBookBalance = fromCents(toCents(b['cashBookBalance'] ?? '0'));
    const bankStatementBalance = fromCents(toCents(b['bankStatementBalance'] ?? '0'));
    const unpresentedCheques = fromCents(toCents(b['unpresentedCheques'] ?? '0'));
    const unrealizedDeposits = fromCents(toCents(b['unrealizedDeposits'] ?? '0'));
    const reconciledBalance = computeReconciledBalance({
      bankStatementBalance,
      unpresentedCheques,
      unrealizedDeposits,
    });

    const [created] = await db
      .insert(bankReconciliations)
      .values({
        institutionId: scope.institutionId,
        financialYearId,
        month,
        bankAccountId,
        cashBookBalance,
        bankStatementBalance,
        unpresentedCheques,
        unrealizedDeposits,
        reconciledBalance,
        remarks: String(b['remarks'] || ''),
        documentId: docCheck.docId,
        status: 'submitted',
        version: 1,
        submittedBy: user.id,
        submittedAt: new Date(),
      })
      .returning();

    await recordAuditLog({
      userId: user.id,
      userEmail: user.email,
      institutionId: scope.institutionId,
      action: 'BANK_REC_SUBMITTED',
      entityType: 'bank_reconciliations',
      entityId: created.id,
      newValues: { month, reconciledBalance, status: created.status },
      ipAddress: req.ip || '',
    });

    await createNotification({
      recipientRole: 'financial_officer',
      type: 'new_submission',
      titleEn: 'New Bank Reconciliation Submitted',
      titleSi: 'නව බැංකු සැසඳුමක් ඉදිරිපත් කර ඇත',
      titleTa: 'புதிய வங்கி இணக்கக் கூற்று சமர்ப்பிக்கப்பட்டது',
      messageEn: `Month ${month} bank reconciliation submitted for review.`,
      messageSi: `${month} මාසය සඳහා බැංකු සැසඳුම සමාලෝචනය සඳහා ඉදිරිපත් කර ඇත.`,
      messageTa: `${month} ஆம் மாதத்திற்கான வங்கி இணக்கக் கூற்று மீளாய்வுக்காக சமர்ப்பிக்கப்பட்டது.`,
      linkModule: 'bank-reconciliation',
    });

    res.status(201).json({ reconciliation: created });
  } catch (error) {
    console.error('Submit bank reconciliation error:', error);
    res.status(400).json({
      error: error instanceof Error ? error.message : 'Failed to submit bank reconciliation.',
    });
  }
});

router.put('/:id/resubmit', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const user = req.dbUser!;

    const rows = await db
      .select()
      .from(bankReconciliations)
      .where(eq(bankReconciliations.id, id))
      .limit(1);

    if (rows.length === 0) {
      res.status(404).json({ error: 'Submission not found.' });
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
      res.status(400).json({
        error: 'Only submissions marked as Returned for Correction can be resubmitted.',
      });
      return;
    }

    const b = req.body || {};
    const requestedDocId =
      b['documentId'] !== undefined ? b['documentId'] : prev.documentId;
    const docCheck = await verifyRequiredZipDocument(requestedDocId, prev.institutionId);
    if (!docCheck.ok) {
      res.status(400).json({ error: docCheck.error });
      return;
    }

    const cashBookBalance = fromCents(toCents(b['cashBookBalance'] ?? prev.cashBookBalance));
    const bankStatementBalance = fromCents(
      toCents(b['bankStatementBalance'] ?? prev.bankStatementBalance),
    );
    const unpresentedCheques = fromCents(
      toCents(b['unpresentedCheques'] ?? prev.unpresentedCheques),
    );
    const unrealizedDeposits = fromCents(
      toCents(b['unrealizedDeposits'] ?? prev.unrealizedDeposits),
    );
    const reconciledBalance = computeReconciledBalance({
      bankStatementBalance,
      unpresentedCheques,
      unrealizedDeposits,
    });

    const [updated] = await db
      .update(bankReconciliations)
      .set({
        cashBookBalance,
        bankStatementBalance,
        unpresentedCheques,
        unrealizedDeposits,
        reconciledBalance,
        remarks: b['remarks'] !== undefined ? String(b['remarks']) : prev.remarks,
        documentId: docCheck.docId,
        status: 'resubmitted',
        version: prev.version + 1,
        submittedBy: user.id,
        submittedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(bankReconciliations.id, id))
      .returning();

    await recordAuditLog({
      userId: user.id,
      userEmail: user.email,
      institutionId: prev.institutionId,
      action: 'BANK_REC_RESUBMITTED',
      entityType: 'bank_reconciliations',
      entityId: id,
      previousValues: { status: prev.status, version: prev.version, reconciledBalance: prev.reconciledBalance },
      newValues: { status: updated.status, version: updated.version, reconciledBalance: updated.reconciledBalance },
      ipAddress: req.ip || '',
    });

    await createNotification({
      recipientRole: 'financial_officer',
      type: 'resubmission',
      titleEn: 'Bank Reconciliation Resubmitted',
      titleSi: 'බැංකු සැසඳුම නැවත ඉදිරිපත් කර ඇත',
      titleTa: 'வங்கி இணக்கக் கூற்று மீண்டும் சமர்ப்பிக்கப்பட்டது',
      messageEn: `Corrected bank reconciliation (v${updated.version}) is ready for review.`,
      messageSi: `නිවැරදි කළ බැංකු සැසඳුම (v${updated.version}) සමාලෝචනය සඳහා සූදානම්ය.`,
      messageTa: `திருத்தப்பட்ட வங்கி இணக்கக் கூற்று (v${updated.version}) மீளாய்வுக்கு தயாராக உள்ளது.`,
      linkModule: 'bank-reconciliation',
    });

    res.json({ reconciliation: updated });
  } catch (error) {
    console.error('Resubmit bank reconciliation error:', error);
    res.status(500).json({ error: 'Failed to resubmit bank reconciliation.' });
  }
});

router.post(
  '/:id/review',
  requireAuth,
  requirePermission('review_bank_reconciliation'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const user = req.dbUser!;
      const status = String(req.body?.['status'] || '');
      const reviewComments = String(req.body?.['reviewComments'] || '').trim();

      if (!['under_review', 'approved', 'returned_for_correction'].includes(status)) {
        res.status(400).json({ error: 'Invalid review decision status.' });
        return;
      }

      if (status === 'returned_for_correction' && !reviewComments) {
        res.status(400).json({ error: 'Review comments are required when returning for correction.' });
        return;
      }

      const rows = await db
        .select()
        .from(bankReconciliations)
        .where(eq(bankReconciliations.id, id))
        .limit(1);

      if (rows.length === 0) {
        res.status(404).json({ error: 'Reconciliation record not found.' });
        return;
      }

      const prev = rows[0];
      const [updated] = await db
        .update(bankReconciliations)
        .set({
          status,
          reviewComments,
          reviewedBy: user.id,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(bankReconciliations.id, id))
        .returning();

      await recordAuditLog({
        userId: user.id,
        userEmail: user.email,
        institutionId: prev.institutionId,
        action: `BANK_REC_${status.toUpperCase()}`,
        entityType: 'bank_reconciliations',
        entityId: id,
        previousValues: { status: prev.status },
        newValues: { status: updated.status, reviewComments },
        ipAddress: req.ip || '',
      });

      await createNotification({
        recipientInstitutionId: prev.institutionId,
        type: status === 'approved' ? 'submission_approved' : 'submission_returned',
        titleEn:
          status === 'approved'
            ? 'Bank Reconciliation Approved'
            : status === 'returned_for_correction'
            ? 'Bank Reconciliation Returned for Correction'
            : 'Bank Reconciliation Under Review',
        titleSi:
          status === 'approved'
            ? 'බැංකු සැසඳුම අනුමත කරන ලදී'
            : status === 'returned_for_correction'
            ? 'බැංකු සැසඳුම නිවැරදි කිරීම සඳහා ආපසු එවා ඇත'
            : 'බැංකු සැසඳුම සමාලෝචනය යටතේ පවතී',
        titleTa:
          status === 'approved'
            ? 'வங்கி இணக்கக் கூற்று அங்கீகரிக்கப்பட்டது'
            : status === 'returned_for_correction'
            ? 'வங்கி இணக்கக் கூற்று திருத்தத்திற்காக திருப்பி அனுப்பப்பட்டது'
            : 'வங்கி இணக்கக் கூற்று மீளாய்வில் உள்ளது',
        messageEn: reviewComments || `Month ${prev.month} status updated to ${status}.`,
        messageSi: reviewComments || `${prev.month} මාසයේ තත්ත්වය යාවත්කාලීන කරන ලදී.`,
        messageTa: reviewComments || `${prev.month} ஆம் மாத நிலை புதுப்பிக்கப்பட்டது.`,
        linkModule: 'bank-reconciliation',
      });

      res.json({ reconciliation: updated });
    } catch (error) {
      console.error('Review bank reconciliation error:', error);
      res.status(500).json({ error: 'Failed to update review decision.' });
    }
  },
);

export default router;

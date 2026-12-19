import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  documentAttachments,
  financialYears,
  institutions,
  monthlyAccounts,
} from '../db/schema.ts';
import { fromCents, isValidZipDocumentMeta, subtractMoney, toCents } from '../lib/financial.ts';
import {
  logAccessDenied,
  requireAuth,
  requirePermission,
  resolveScopedInstitutionId,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createNotification, recordAuditLog } from '../services/audit.ts';

const router = Router();

async function verifyScopedDocumentId(
  docId: number | null,
  institutionId: number,
): Promise<{ ok: true; docId: number } | { ok: false; error: string }> {
  if (!docId || !Number.isInteger(docId) || docId <= 0) {
    return {
      ok: false,
      error: 'A supporting ZIP archive (.zip) must be uploaded before submitting the monthly account summary.',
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
    return { ok: false, error: 'Monthly account summary requires a valid .zip archive attachment.' };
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

    const conditions = [];
    if (scope.institutionId !== null) conditions.push(eq(monthlyAccounts.institutionId, scope.institutionId));
    if (financialYearId) conditions.push(eq(monthlyAccounts.financialYearId, financialYearId));
    if (month && month >= 1 && month <= 12) conditions.push(eq(monthlyAccounts.month, month));
    if (status && status !== 'all') conditions.push(eq(monthlyAccounts.status, status));

    const rows = await db
      .select({
        id: monthlyAccounts.id,
        institutionId: monthlyAccounts.institutionId,
        institutionCode: institutions.institutionCode,
        institutionNameEn: institutions.nameEn,
        institutionNameSi: institutions.nameSi,
        institutionNameTa: institutions.nameTa,
        financialYearId: monthlyAccounts.financialYearId,
        yearCode: financialYears.yearCode,
        month: monthlyAccounts.month,
        accountSummaryType: monthlyAccounts.accountSummaryType,
        totalReceipts: monthlyAccounts.totalReceipts,
        totalExpenditure: monthlyAccounts.totalExpenditure,
        closingBalance: monthlyAccounts.closingBalance,
        remarks: monthlyAccounts.remarks,
        documentId: monthlyAccounts.documentId,
        documentFilename: documentAttachments.originalFilename,
        status: monthlyAccounts.status,
        version: monthlyAccounts.version,
        revisionRequestStatus: monthlyAccounts.revisionRequestStatus,
        revisionRequestReason: monthlyAccounts.revisionRequestReason,
        revisionRequestedAt: monthlyAccounts.revisionRequestedAt,
        revisionDecisionComments: monthlyAccounts.revisionDecisionComments,
        revisionDecisionAt: monthlyAccounts.revisionDecisionAt,
        submittedAt: monthlyAccounts.submittedAt,
        reviewedAt: monthlyAccounts.reviewedAt,
        reviewComments: monthlyAccounts.reviewComments,
      })
      .from(monthlyAccounts)
      .innerJoin(institutions, eq(monthlyAccounts.institutionId, institutions.id))
      .innerJoin(financialYears, eq(monthlyAccounts.financialYearId, financialYears.id))
      .leftJoin(documentAttachments, eq(monthlyAccounts.documentId, documentAttachments.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(monthlyAccounts.submittedAt));

    res.json({ monthlyAccounts: rows });
  } catch (error) {
    console.error('List monthly accounts error:', error);
    res.status(500).json({ error: 'Failed to load monthly account summaries.' });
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
    const accountSummaryType = String(b['accountSummaryType'] || 'consolidated');
    const totalReceipts = fromCents(toCents(b['totalReceipts'] ?? '0'));
    const totalExpenditure = fromCents(toCents(b['totalExpenditure'] ?? '0'));
    const closingBalance =
      b['closingBalance'] !== undefined && b['closingBalance'] !== ''
        ? fromCents(toCents(b['closingBalance']))
        : subtractMoney(totalReceipts, totalExpenditure);

    if (!financialYearId || !month || month < 1 || month > 12) {
      res.status(400).json({ error: 'Financial year and valid month (1-12) are required.' });
      return;
    }

    const docCheck = await verifyScopedDocumentId(
      b['documentId'] ? Number(b['documentId']) : null,
      scope.institutionId,
    );
    if (!docCheck.ok) {
      res.status(400).json({ error: docCheck.error });
      return;
    }

    const existing = await db
      .select()
      .from(monthlyAccounts)
      .where(
        and(
          eq(monthlyAccounts.institutionId, scope.institutionId),
          eq(monthlyAccounts.financialYearId, financialYearId),
          eq(monthlyAccounts.month, month),
          eq(monthlyAccounts.accountSummaryType, accountSummaryType),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      res.status(409).json({
        error: 'A monthly account summary of this type already exists for this month.',
      });
      return;
    }

    const [created] = await db
      .insert(monthlyAccounts)
      .values({
        institutionId: scope.institutionId,
        financialYearId,
        month,
        accountSummaryType,
        totalReceipts,
        totalExpenditure,
        closingBalance,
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
      action: 'MONTHLY_ACCOUNT_SUBMITTED',
      entityType: 'monthly_accounts',
      entityId: created.id,
      newValues: { month, accountSummaryType, totalReceipts, totalExpenditure, submittedAt: created.submittedAt },
      ipAddress: req.ip || '',
    });

    await Promise.all([
      createNotification({
        recipientRole: 'financial_officer',
        type: 'new_submission',
        titleEn: 'Monthly Account Summary Submitted',
        titleSi: 'මාසික ගිණුම් සාරාංශය ඉදිරිපත් කර ඇත',
        titleTa: 'மாதாந்த கணக்குச் சுருக்கம் சமர்ப்பிக்கப்பட்டது',
        messageEn: `Month ${month} (${accountSummaryType}) account summary submitted.`,
        messageSi: `${month} මාසය සඳහා මාසික ගිණුම් සාරාංශය ඉදිරිපත් කර ඇත.`,
        messageTa: `${month} ஆம் மாதத்திற்கான மாதாந்த கணக்குச் சுருக்கம் சமர்ப்பிக்கப்பட்டது.`,
        linkModule: 'monthly-accounts',
      }),
      createNotification({
        recipientRole: 'super_admin',
        type: 'new_submission',
        titleEn: 'Monthly Account Summary Submitted',
        titleSi: 'මාසික ගිණුම් සාරාංශය ඉදිරිපත් කර ඇත',
        titleTa: 'மாதாந்த கணக்குச் சுருக்கம் சமர்ப்பிக்கப்பட்டது',
        messageEn: `Month ${month} (${accountSummaryType}) account summary submitted.`,
        messageSi: `${month} මාසය සඳහා මාසික ගිණුම් සාරාංශය ඉදිරිපත් කර ඇත.`,
        messageTa: `${month} ஆம் மாதத்திற்கான மாதாந்த கணக்குச் சுருக்கம் சமர்ப்பிக்கப்பட்டது.`,
        linkModule: 'monthly-accounts',
      }),
    ]);

    res.status(201).json({ monthlyAccount: created });
  } catch (error) {
    console.error('Create monthly account error:', error);
    res.status(400).json({
      error: error instanceof Error ? error.message : 'Failed to submit monthly account summary.',
    });
  }
});

// Institution requests Head Office permission to submit a revised summary even after approval
router.post('/:id/request-revision', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid monthly account ID.' });
      return;
    }

    const user = req.dbUser!;
    const rows = await db.select().from(monthlyAccounts).where(eq(monthlyAccounts.id, id)).limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'Monthly account record not found.' });
      return;
    }

    const prev = rows[0];
    const scope = resolveScopedInstitutionId(user, prev.institutionId);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }

    if (prev.status !== 'approved') {
      res.status(400).json({
        error: 'Post-approval revision requests apply only to approved monthly account summaries.',
      });
      return;
    }

    if (prev.revisionRequestStatus === 'requested') {
      res.status(409).json({
        error: 'A revision request is already pending Head Office approval for this summary.',
      });
      return;
    }

    if (prev.revisionRequestStatus === 'approved') {
      res.status(409).json({
        error: 'Head Office has already approved your revision request. You can submit the revised summary now.',
      });
      return;
    }

    const reason = String(req.body?.['reason'] || '').trim();
    if (!reason || reason.length < 5) {
      res.status(400).json({
        error: 'Please enter a clear reason explaining why a revised monthly account summary is required.',
      });
      return;
    }

    const [updated] = await db
      .update(monthlyAccounts)
      .set({
        revisionRequestStatus: 'requested',
        revisionRequestReason: reason,
        revisionRequestedAt: new Date(),
        revisionRequestedBy: user.id,
        revisionDecisionComments: '',
        revisionDecisionAt: null,
        revisionDecisionBy: null,
        updatedAt: new Date(),
      })
      .where(eq(monthlyAccounts.id, id))
      .returning();

    await recordAuditLog({
      userId: user.id,
      userEmail: user.email,
      institutionId: prev.institutionId,
      action: 'MONTHLY_ACCOUNT_REVISION_REQUESTED',
      entityType: 'monthly_accounts',
      entityId: id,
      previousValues: { status: prev.status, revisionRequestStatus: prev.revisionRequestStatus },
      newValues: { revisionRequestStatus: 'requested', reason },
      ipAddress: req.ip || '',
    });

    const msgEn = `Institution requested Head Office approval to submit a revised Month ${prev.month} (${prev.accountSummaryType}) account summary. Reason: ${reason}`;
    const msgSi = `${prev.month} මාසයේ (${prev.accountSummaryType}) අනුමත මාසික ගිණුම් සාරාංශය සඳහා නව නිවැරදි කළ සාරාංශයක් ඉදිරිපත් කිරීමට ආයතනය අවසර ඉල්ලා ඇත. හේතුව: ${reason}`;
    const msgTa = `${prev.month} ஆம் மாத (${prev.accountSummaryType}) அங்கீகரிக்கப்பட்ட கணக்குச் சுருக்கத்தைத் திருத்தி மீண்டும் சமர்ப்பிக்க நிறுவனம் அனுமதி கோரியுள்ளது. காரணம்: ${reason}`;

    await Promise.all([
      createNotification({
        recipientRole: 'financial_officer',
        type: 'revision_requested',
        titleEn: 'Monthly Account Revision Approval Requested',
        titleSi: 'මාසික ගිණුම් සංශෝධන අනුමැතිය ඉල්ලීම',
        titleTa: 'மாதாந்த கணக்கு திருத்த அனுமதி கோரிக்கை',
        messageEn: msgEn,
        messageSi: msgSi,
        messageTa: msgTa,
        linkModule: 'monthly-accounts',
      }),
      createNotification({
        recipientRole: 'super_admin',
        type: 'revision_requested',
        titleEn: 'Monthly Account Revision Approval Requested',
        titleSi: 'මාසික ගිණුම් සංශෝධන අනුමැතිය ඉල්ලීම',
        titleTa: 'மாதாந்த கணக்கு திருத்த அனுமதி கோரிக்கை',
        messageEn: msgEn,
        messageSi: msgSi,
        messageTa: msgTa,
        linkModule: 'monthly-accounts',
      }),
    ]);

    res.json({ monthlyAccount: updated });
  } catch (error) {
    console.error('Request monthly account revision error:', error);
    res.status(500).json({ error: 'Failed to submit revision request.' });
  }
});

// Head Office approves or rejects the institution's revision request
router.post(
  '/:id/decide-revision',
  requireAuth,
  requirePermission('review_monthly_accounts'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid monthly account ID.' });
        return;
      }

      const user = req.dbUser!;
      const decision = String(req.body?.['decision'] || '');
      const comments = String(req.body?.['comments'] || '').trim();

      if (!['approved', 'rejected'].includes(decision)) {
        res.status(400).json({ error: 'Decision must be approved or rejected.' });
        return;
      }

      const rows = await db.select().from(monthlyAccounts).where(eq(monthlyAccounts.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'Monthly account record not found.' });
        return;
      }

      const prev = rows[0];
      if (prev.revisionRequestStatus !== 'requested') {
        res.status(400).json({ error: 'No pending revision request exists for this record.' });
        return;
      }

      const [updated] = await db
        .update(monthlyAccounts)
        .set({
          revisionRequestStatus: decision,
          revisionDecisionComments: comments,
          revisionDecisionAt: new Date(),
          revisionDecisionBy: user.id,
          updatedAt: new Date(),
        })
        .where(eq(monthlyAccounts.id, id))
        .returning();

      await recordAuditLog({
        userId: user.id,
        userEmail: user.email,
        institutionId: prev.institutionId,
        action: `MONTHLY_ACCOUNT_REVISION_${decision.toUpperCase()}`,
        entityType: 'monthly_accounts',
        entityId: id,
        previousValues: { revisionRequestStatus: prev.revisionRequestStatus },
        newValues: { revisionRequestStatus: decision, comments },
        ipAddress: req.ip || '',
      });

      await createNotification({
        recipientInstitutionId: prev.institutionId,
        type: decision === 'approved' ? 'revision_approved' : 'revision_rejected',
        titleEn:
          decision === 'approved'
            ? 'Head Office Approved Monthly Account Revision'
            : 'Monthly Account Revision Request Rejected',
        titleSi:
          decision === 'approved'
            ? 'සංශෝධිත මාසික ගිණුම් සාරාංශය ඉදිරිපත් කිරීමට ප්‍රධාන කාර්යාලයේ අනුමැතිය ලැබුණි'
            : 'මාසික ගිණුම් සංශෝධන ඉල්ලීම ප්‍රතික්ෂේප කරන ලදී',
        titleTa:
          decision === 'approved'
            ? 'திருத்தப்பட்ட கணக்குச் சுருக்கத்தை சமர்ப்பிக்க தலைமை அலுவலகம் அனுமதி அளித்துள்ளது'
            : 'மாதாந்த கணக்கு திருத்தக் கோரிக்கை நிராகரிக்கப்பட்டது',
        messageEn:
          comments ||
          (decision === 'approved'
            ? `You may now submit your corrected Month ${prev.month} monthly account summary.`
            : `Your revision request for Month ${prev.month} was not approved.`),
        messageSi:
          comments ||
          (decision === 'approved'
            ? `${prev.month} මාසය සඳහා නිවැරදි කළ මාසික ගිණුම් සාරාංශය දැන් ඔබට ඉදිරිපත් කළ හැකිය.`
            : `${prev.month} මාසය සඳහා සංශෝධන ඉල්ලීම අනුමත නොකරන ලදී.`),
        messageTa:
          comments ||
          (decision === 'approved'
            ? `${prev.month} ஆம் மாதத்திற்கான திருத்தப்பட்ட மாதாந்த கணக்குச் சுருக்கத்தை இப்போது சமர்ப்பிக்கலாம்.`
            : `${prev.month} ஆம் மாதத்திற்கான திருத்தக் கோரிக்கை அங்கீகரிக்கப்படவில்லை.`),
        linkModule: 'monthly-accounts',
      });

      res.json({ monthlyAccount: updated });
    } catch (error) {
      console.error('Decide monthly account revision error:', error);
      res.status(500).json({ error: 'Failed to record revision decision.' });
    }
  },
);

router.put('/:id/resubmit', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const user = req.dbUser!;
    const rows = await db.select().from(monthlyAccounts).where(eq(monthlyAccounts.id, id)).limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'Monthly account record not found.' });
      return;
    }
    const prev = rows[0];
    const scope = resolveScopedInstitutionId(user, prev.institutionId);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }

    const canResubmitFromReturn = prev.status === 'returned_for_correction';
    const canResubmitAfterApproval = prev.revisionRequestStatus === 'approved';
    if (!canResubmitFromReturn && !canResubmitAfterApproval) {
      res.status(400).json({
        error:
          'Only returned summaries or records with Head Office revision approval can be resubmitted.',
      });
      return;
    }

    const b = req.body || {};
    const totalReceipts = fromCents(toCents(b['totalReceipts'] ?? prev.totalReceipts));
    const totalExpenditure = fromCents(toCents(b['totalExpenditure'] ?? prev.totalExpenditure));
    const closingBalance = subtractMoney(totalReceipts, totalExpenditure);

    const requestedDocId = b['documentId'] !== undefined ? (b['documentId'] ? Number(b['documentId']) : null) : prev.documentId;
    const docCheck = await verifyScopedDocumentId(requestedDocId, prev.institutionId);
    if (!docCheck.ok) {
      res.status(400).json({ error: docCheck.error });
      return;
    }

    const nextVersion = (prev.version || 1) + 1;
    const submittedAt = new Date();

    const [updated] = await db
      .update(monthlyAccounts)
      .set({
        totalReceipts,
        totalExpenditure,
        closingBalance,
        remarks: b['remarks'] !== undefined ? String(b['remarks']) : prev.remarks,
        documentId: docCheck.docId,
        status: 'resubmitted',
        version: nextVersion,
        revisionRequestStatus: canResubmitAfterApproval ? 'completed' : prev.revisionRequestStatus,
        submittedBy: user.id,
        submittedAt,
        updatedAt: new Date(),
      })
      .where(eq(monthlyAccounts.id, id))
      .returning();

    await recordAuditLog({
      userId: user.id,
      userEmail: user.email,
      institutionId: prev.institutionId,
      action: canResubmitAfterApproval
        ? 'MONTHLY_ACCOUNT_REVISED_AFTER_APPROVAL'
        : 'MONTHLY_ACCOUNT_RESUBMITTED',
      entityType: 'monthly_accounts',
      entityId: id,
      previousValues: {
        status: prev.status,
        version: prev.version,
        totalReceipts: prev.totalReceipts,
        totalExpenditure: prev.totalExpenditure,
        revisionRequestStatus: prev.revisionRequestStatus,
      },
      newValues: {
        status: updated.status,
        version: updated.version,
        totalReceipts,
        totalExpenditure,
        submittedAt,
      },
      ipAddress: req.ip || '',
    });

    await Promise.all([
      createNotification({
        recipientRole: 'financial_officer',
        type: 'new_submission',
        titleEn: canResubmitAfterApproval
          ? 'Revised Monthly Account Summary Submitted'
          : 'Monthly Account Summary Resubmitted',
        titleSi: canResubmitAfterApproval
          ? 'සංශෝධිත මාසික ගිණුම් සාරාංශය ඉදිරිපත් කරන ලදී'
          : 'මාසික ගිණුම් සාරාංශය නැවත ඉදිරිපත් කරන ලදී',
        titleTa: canResubmitAfterApproval
          ? 'திருத்தப்பட்ட மாதாந்த கணக்குச் சுருக்கம் சமர்ப்பிக்கப்பட்டது'
          : 'மாதாந்த கணக்குச் சுருக்கம் மீண்டும் சமர்ப்பிக்கப்பட்டது',
        messageEn: `Month ${prev.month} (${prev.accountSummaryType}) v${nextVersion} submitted for review.`,
        messageSi: `${prev.month} මාසය (${prev.accountSummaryType}) v${nextVersion} සමාලෝචනය සඳහා ඉදිරිපත් කර ඇත.`,
        messageTa: `${prev.month} ஆம் மாதம் (${prev.accountSummaryType}) v${nextVersion} மீளாய்வுக்குச் சமர்ப்பிக்கப்பட்டது.`,
        linkModule: 'monthly-accounts',
      }),
      createNotification({
        recipientRole: 'super_admin',
        type: 'new_submission',
        titleEn: canResubmitAfterApproval
          ? 'Revised Monthly Account Summary Submitted'
          : 'Monthly Account Summary Resubmitted',
        titleSi: canResubmitAfterApproval
          ? 'සංශෝධිත මාසික ගිණුම් සාරාංශය ඉදිරිපත් කරන ලදී'
          : 'මාසික ගිණුම් සාරාංශය නැවත ඉදිරිපත් කරන ලදී',
        titleTa: canResubmitAfterApproval
          ? 'திருத்தப்பட்ட மாதாந்த கணக்குச் சுருக்கம் சமர்ப்பிக்கப்பட்டது'
          : 'மாதாந்த கணக்குச் சுருக்கம் மீண்டும் சமர்ப்பிக்கப்பட்டது',
        messageEn: `Month ${prev.month} (${prev.accountSummaryType}) v${nextVersion} submitted for review.`,
        messageSi: `${prev.month} මාසය (${prev.accountSummaryType}) v${nextVersion} සමාලෝචනය සඳහා ඉදිරිපත් කර ඇත.`,
        messageTa: `${prev.month} ஆம் மாதம் (${prev.accountSummaryType}) v${nextVersion} மீளாய்வுக்குச் சமர்ப்பிக்கப்பட்டது.`,
        linkModule: 'monthly-accounts',
      }),
    ]);

    res.json({ monthlyAccount: updated });
  } catch (error) {
    console.error('Resubmit monthly account error:', error);
    res.status(500).json({ error: 'Failed to resubmit monthly account.' });
  }
});

router.post(
  '/:id/review',
  requireAuth,
  requirePermission('review_monthly_accounts'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const user = req.dbUser!;
      const status = String(req.body?.['status'] || '');
      const reviewComments = String(req.body?.['reviewComments'] || '').trim();

      if (!['under_review', 'approved', 'returned_for_correction'].includes(status)) {
        res.status(400).json({ error: 'Invalid status decision.' });
        return;
      }

      const rows = await db.select().from(monthlyAccounts).where(eq(monthlyAccounts.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'Monthly account record not found.' });
        return;
      }
      const prev = rows[0];

      const [updated] = await db
        .update(monthlyAccounts)
        .set({
          status,
          reviewComments,
          reviewedBy: user.id,
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(monthlyAccounts.id, id))
        .returning();

      await recordAuditLog({
        userId: user.id,
        userEmail: user.email,
        institutionId: prev.institutionId,
        action: `MONTHLY_ACCOUNT_${status.toUpperCase()}`,
        entityType: 'monthly_accounts',
        entityId: id,
        previousValues: { status: prev.status },
        newValues: { status, reviewComments },
        ipAddress: req.ip || '',
      });

      await createNotification({
        recipientInstitutionId: prev.institutionId,
        type: status === 'approved' ? 'submission_approved' : 'submission_returned',
        titleEn: `Monthly Account Summary ${status.replace(/_/g, ' ')}`,
        titleSi: 'මාසික ගිණුම් සාරාංශ තීරණය',
        titleTa: 'மாதாந்த கணக்குச் சுருக்க முடிவு',
        messageEn: reviewComments || `Month ${prev.month} account summary updated to ${status}.`,
        messageSi: reviewComments || `${prev.month} මාසික ගිණුම් සාරාංශය යාවත්කාලීන කරන ලදී.`,
        messageTa: reviewComments || `${prev.month} ஆம் மாத கணக்குச் சுருக்கம் புதுப்பிக்கப்பட்டது.`,
        linkModule: 'monthly-accounts',
      });

      res.json({ monthlyAccount: updated });
    } catch (error) {
      console.error('Review monthly account error:', error);
      res.status(500).json({ error: 'Failed to update monthly account review.' });
    }
  },
);

export default router;

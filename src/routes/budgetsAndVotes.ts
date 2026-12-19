import path from 'path';
import { Router } from 'express';
import { GoogleGenAI } from '@google/genai';
import multer from 'multer';
import { and, desc, eq, inArray } from 'drizzle-orm';
import * as XLSX from 'xlsx';
import { db } from '../db/index.ts';
import {
  annualBudgetItems,
  annualBudgets,
  documentAttachments,
  financialYears,
  institutions,
  voteAdjustments,
  voteAllocations,
  voteExpenditures,
} from '../db/schema.ts';
import { addMoney, computeVoteBalances, fromCents, toCents } from '../lib/financial.ts';
import {
  logAccessDenied,
  requireAuth,
  requirePermission,
  resolveScopedInstitutionId,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createNotification, recordAuditLog } from '../services/audit.ts';

const router = Router();

const EXCEL_EXTS = new Set(['.xlsx', '.xls', '.csv']);
const excelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!EXCEL_EXTS.has(ext)) {
      cb(new Error('Only Excel (.xlsx, .xls) or CSV files are supported for AI budget analysis.'));
      return;
    }
    cb(null, true);
  },
});

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env['GEMINI_API_KEY'] || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

// --- ANNUAL BUDGETS ---
router.get('/annual-budgets', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const scope = resolveScopedInstitutionId(user, req.query['institutionId'] as string | undefined);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }

    const financialYearId = req.query['financialYearId'] ? Number(req.query['financialYearId']) : null;
    const conditions = [];
    if (scope.institutionId !== null) {
      conditions.push(eq(annualBudgets.institutionId, scope.institutionId));
    }
    if (financialYearId) {
      conditions.push(eq(annualBudgets.financialYearId, financialYearId));
    }

    const rows = await db
      .select({
        id: annualBudgets.id,
        institutionId: annualBudgets.institutionId,
        institutionCode: institutions.institutionCode,
        institutionNameEn: institutions.nameEn,
        institutionNameSi: institutions.nameSi,
        institutionNameTa: institutions.nameTa,
        district: institutions.district,
        financialYearId: annualBudgets.financialYearId,
        yearCode: financialYears.yearCode,
        totalPreviousAllocation: annualBudgets.totalPreviousAllocation,
        totalProposedAllocation: annualBudgets.totalProposedAllocation,
        totalApprovedAllocation: annualBudgets.totalApprovedAllocation,
        status: annualBudgets.status,
        justification: annualBudgets.justification,
        documentId: annualBudgets.documentId,
        documentFilename: documentAttachments.originalFilename,
        submittedAt: annualBudgets.submittedAt,
        reviewedAt: annualBudgets.reviewedAt,
        recommendations: annualBudgets.recommendations,
      })
      .from(annualBudgets)
      .innerJoin(institutions, eq(annualBudgets.institutionId, institutions.id))
      .innerJoin(financialYears, eq(annualBudgets.financialYearId, financialYears.id))
      .leftJoin(documentAttachments, eq(annualBudgets.documentId, documentAttachments.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(financialYears.yearCode), institutions.institutionCode);

    const budgetIds = rows.map((r) => r.id);
    const items =
      budgetIds.length > 0
        ? await db
            .select()
            .from(annualBudgetItems)
            .where(inArray(annualBudgetItems.annualBudgetId, budgetIds))
        : [];

    res.json({
      budgets: rows.map((b) => ({
        ...b,
        items: items.filter((i) => i.annualBudgetId === b.id),
      })),
    });
  } catch (error) {
    console.error('List annual budgets error:', error);
    res.status(500).json({ error: 'Failed to load annual budgets.' });
  }
});

router.post('/annual-budgets', requireAuth, async (req: AuthRequest, res) => {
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
    const rawItems = Array.isArray(b['items']) ? b['items'] : [];
    if (!financialYearId || rawItems.length === 0) {
      res.status(400).json({ error: 'Financial year and budget line items are required.' });
      return;
    }

    const items = rawItems.map((it: Record<string, unknown>) => ({
      voteNumber: String(it['voteNumber'] || '').trim(),
      expenditureCategory: String(it['expenditureCategory'] || 'Recurrent'),
      expenditureCode: String(it['expenditureCode'] || '').trim(),
      descriptionEn: String(it['descriptionEn'] || '').trim(),
      descriptionSi: String(it['descriptionSi'] || '').trim(),
      descriptionTa: String(it['descriptionTa'] || it['descriptionEn'] || '').trim(),
      previousYearAllocation: fromCents(toCents((it['previousYearAllocation'] as string | number) ?? '0')),
      proposedAllocation: fromCents(toCents((it['proposedAllocation'] as string | number) ?? '0')),
      justification: String(it['justification'] || '').trim(),
    }));

    const totalPrev = addMoney(...items.map((i: { previousYearAllocation: string }) => i.previousYearAllocation));
    const totalProposed = addMoney(...items.map((i: { proposedAllocation: string }) => i.proposedAllocation));

    const existing = await db
      .select()
      .from(annualBudgets)
      .where(
        and(
          eq(annualBudgets.institutionId, scope.institutionId),
          eq(annualBudgets.financialYearId, financialYearId),
        ),
      )
      .limit(1);

    if (existing.length > 0 && existing[0].status !== 'returned_for_correction') {
      res.status(409).json({
        error: 'An annual budget already exists for this financial year.',
      });
      return;
    }

    const requestedDocId = b['documentId'] ? Number(b['documentId']) : null;
    if (requestedDocId !== null) {
      if (!Number.isInteger(requestedDocId) || requestedDocId <= 0) {
        res.status(400).json({ error: 'Invalid document ID.' });
        return;
      }
      const docRows = await db
        .select({ id: documentAttachments.id, institutionId: documentAttachments.institutionId })
        .from(documentAttachments)
        .where(eq(documentAttachments.id, requestedDocId))
        .limit(1);
      if (docRows.length === 0) {
        res.status(400).json({ error: 'Attached document not found.' });
        return;
      }
      if (
        user.primaryRole === 'institution_user' &&
        docRows[0].institutionId !== scope.institutionId
      ) {
        await logAccessDenied(req, 'Cross-institution document attachment denied on budget');
        res.status(403).json({ error: 'Forbidden: Document belongs to another institution.' });
        return;
      }
    }

    const saved = await db.transaction(async (tx) => {
      if (existing.length > 0) {
        const prevBudget = existing[0];
        await tx
          .delete(annualBudgetItems)
          .where(eq(annualBudgetItems.annualBudgetId, prevBudget.id));
        const [updated] = await tx
          .update(annualBudgets)
          .set({
            totalPreviousAllocation: totalPrev,
            totalProposedAllocation: totalProposed,
            justification: String(b['justification'] || prevBudget.justification),
            documentId: b['documentId'] ? Number(b['documentId']) : prevBudget.documentId,
            status: 'resubmitted',
            submittedBy: user.id,
            submittedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(annualBudgets.id, prevBudget.id))
          .returning();

        await tx.insert(annualBudgetItems).values(
          items.map((it: {
            voteNumber: string;
            expenditureCategory: string;
            expenditureCode: string;
            descriptionEn: string;
            descriptionSi: string;
            descriptionTa: string;
            previousYearAllocation: string;
            proposedAllocation: string;
            justification: string;
          }) => ({
            annualBudgetId: updated.id,
            ...it,
            approvedAllocation: '0.00',
          })),
        );
        return updated;
      }

      const [created] = await tx
        .insert(annualBudgets)
        .values({
          institutionId: scope.institutionId!,
          financialYearId,
          totalPreviousAllocation: totalPrev,
          totalProposedAllocation: totalProposed,
          totalApprovedAllocation: '0.00',
          status: 'submitted',
          justification: String(b['justification'] || ''),
          documentId: b['documentId'] ? Number(b['documentId']) : null,
          submittedBy: user.id,
          submittedAt: new Date(),
        })
        .returning();

      await tx.insert(annualBudgetItems).values(
        items.map((it: {
          voteNumber: string;
          expenditureCategory: string;
          expenditureCode: string;
          descriptionEn: string;
          descriptionSi: string;
          descriptionTa: string;
          previousYearAllocation: string;
          proposedAllocation: string;
          justification: string;
        }) => ({
          annualBudgetId: created.id,
          ...it,
          approvedAllocation: '0.00',
        })),
      );
      return created;
    });

    await recordAuditLog({
      userId: user.id,
      userEmail: user.email,
      institutionId: scope.institutionId,
      action: existing.length > 0 ? 'ANNUAL_BUDGET_RESUBMITTED' : 'ANNUAL_BUDGET_SUBMITTED',
      entityType: 'annual_budgets',
      entityId: saved.id,
      newValues: { financialYearId, totalProposed },
      ipAddress: req.ip || '',
    });

    await createNotification({
      recipientRole: 'financial_officer',
      type: 'new_submission',
      titleEn: 'Annual Budget Proposal Submitted',
      titleSi: 'වාර්ෂික අයවැය යෝජනාව ඉදිරිපත් කර ඇත',
      titleTa: 'வருடாந்த வரவு செலவுத் திட்ட முன்மொழிவு சமர்ப்பிக்கப்பட்டது',
      messageEn: `Annual budget proposal totaling LKR ${totalProposed} submitted for review.`,
      messageSi: `රු. ${totalProposed} ක වාර්ෂික අයවැය යෝජනාවක් සමාලෝචනය සඳහා ඉදිරිපත් කර ඇත.`,
      messageTa: `ரூ. ${totalProposed} மொத்த வருடாந்த வரவு செலவுத் திட்ட முன்மொழிவு மீளாய்வுக்காக சமர்ப்பிக்கப்பட்டது.`,
      linkModule: 'annual-budgets',
    });

    res.status(201).json({ budget: saved });
  } catch (error) {
    console.error('Submit annual budget error:', error);
    res.status(400).json({
      error: error instanceof Error ? error.message : 'Failed to submit annual budget.',
    });
  }
});

router.post(
  '/annual-budgets/:id/review',
  requireAuth,
  requirePermission('review_annual_budgets'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const user = req.dbUser!;
      const b = req.body || {};
      const status = String(b['status'] || '');
      const recommendations = String(b['recommendations'] || '').trim();
      const itemApprovals = Array.isArray(b['items']) ? b['items'] : [];

      if (!['under_review', 'approved', 'returned_for_correction'].includes(status)) {
        res.status(400).json({ error: 'Invalid budget review status.' });
        return;
      }

      const rows = await db.select().from(annualBudgets).where(eq(annualBudgets.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'Annual budget not found.' });
        return;
      }

      const prev = rows[0];
      const currentItems = await db
        .select()
        .from(annualBudgetItems)
        .where(eq(annualBudgetItems.annualBudgetId, id));

      const updated = await db.transaction(async (tx) => {
        let totalApprovedCents = 0;

        for (const item of currentItems) {
          const override = itemApprovals.find((d: Record<string, unknown>) => Number(d['id']) === item.id);
          let approvedVal = item.approvedAllocation;
          if (status === 'returned_for_correction') {
            approvedVal = '0.00';
          } else if (override && override['approvedAllocation'] !== undefined) {
            approvedVal = fromCents(toCents(override['approvedAllocation'] as string | number));
          } else if (status === 'approved') {
            approvedVal = item.proposedAllocation;
          }
          totalApprovedCents += toCents(approvedVal);
          await tx
            .update(annualBudgetItems)
            .set({ approvedAllocation: approvedVal })
            .where(eq(annualBudgetItems.id, item.id));
        }

        const [bud] = await tx
          .update(annualBudgets)
          .set({
            totalApprovedAllocation: fromCents(totalApprovedCents),
            status,
            recommendations,
            reviewedBy: user.id,
            reviewedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(annualBudgets.id, id))
          .returning();

        return bud;
      });

      await recordAuditLog({
        userId: user.id,
        userEmail: user.email,
        institutionId: prev.institutionId,
        action: `ANNUAL_BUDGET_${status.toUpperCase()}`,
        entityType: 'annual_budgets',
        entityId: id,
        previousValues: { status: prev.status, totalApprovedAllocation: prev.totalApprovedAllocation },
        newValues: { status: updated.status, totalApprovedAllocation: updated.totalApprovedAllocation, recommendations },
        ipAddress: req.ip || '',
      });

      await createNotification({
        recipientInstitutionId: prev.institutionId,
        type: status === 'approved' ? 'submission_approved' : 'submission_returned',
        titleEn: `Annual Budget ${status.replace(/_/g, ' ')}`,
        titleSi: 'වාර්ෂික අයවැය සමාලෝචන තීරණය',
        titleTa: 'வருடாந்த வரவு செலவுத் திட்ட மீளாய்வு முடிவு',
        messageEn: recommendations || `Annual budget status updated to ${status}.`,
        messageSi: recommendations || 'වාර්ෂික අයවැය තත්ත්වය යාවත්කාලීන කරන ලදී.',
        messageTa: recommendations || 'வருடாந்த வரவு செலவுத் திட்ட நிலை புதுப்பிக்கப்பட்டது.',
        linkModule: 'annual-budgets',
      });

      res.json({ budget: updated });
    } catch (error) {
      console.error('Review annual budget error:', error);
      res.status(500).json({ error: 'Failed to review annual budget.' });
    }
  },
);

// --- VOTE ALLOCATIONS & EXPENDITURE ---
router.get('/votes', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const scope = resolveScopedInstitutionId(user, req.query['institutionId'] as string | undefined);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }

    const financialYearId = req.query['financialYearId'] ? Number(req.query['financialYearId']) : null;
    const voteSearch = typeof req.query['voteNumber'] === 'string' ? req.query['voteNumber'].toLowerCase() : '';

    const conditions = [];
    if (scope.institutionId !== null) conditions.push(eq(voteAllocations.institutionId, scope.institutionId));
    if (financialYearId) conditions.push(eq(voteAllocations.financialYearId, financialYearId));

    const rows = await db
      .select({
        id: voteAllocations.id,
        institutionId: voteAllocations.institutionId,
        institutionCode: institutions.institutionCode,
        institutionNameEn: institutions.nameEn,
        institutionNameSi: institutions.nameSi,
        institutionNameTa: institutions.nameTa,
        financialYearId: voteAllocations.financialYearId,
        yearCode: financialYears.yearCode,
        voteNumber: voteAllocations.voteNumber,
        voteDescriptionEn: voteAllocations.voteDescriptionEn,
        voteDescriptionSi: voteAllocations.voteDescriptionSi,
        voteDescriptionTa: voteAllocations.voteDescriptionTa,
        expenditureCode: voteAllocations.expenditureCode,
        originalAllocation: voteAllocations.originalAllocation,
        additionalAllocation: voteAllocations.additionalAllocation,
        revisedAllocation: voteAllocations.revisedAllocation,
        amountReleased: voteAllocations.amountReleased,
        expenditureRecorded: voteAllocations.expenditureRecorded,
        remainingBalance: voteAllocations.remainingBalance,
        updatedAt: voteAllocations.updatedAt,
      })
      .from(voteAllocations)
      .innerJoin(institutions, eq(voteAllocations.institutionId, institutions.id))
      .innerJoin(financialYears, eq(voteAllocations.financialYearId, financialYears.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(institutions.institutionCode, voteAllocations.voteNumber);

    const filtered = voteSearch
      ? rows.filter(
          (r) =>
            r.voteNumber.toLowerCase().includes(voteSearch) ||
            r.expenditureCode.toLowerCase().includes(voteSearch) ||
            r.voteDescriptionEn.toLowerCase().includes(voteSearch) ||
            r.voteDescriptionSi.toLowerCase().includes(voteSearch) ||
            r.voteDescriptionTa.toLowerCase().includes(voteSearch),
        )
      : rows;

    const voteIds = filtered.map((v) => v.id);
    const [adjustments, expenditures] =
      voteIds.length > 0
        ? await Promise.all([
            db
              .select()
              .from(voteAdjustments)
              .where(inArray(voteAdjustments.voteAllocationId, voteIds))
              .orderBy(desc(voteAdjustments.createdAt)),
            db
              .select()
              .from(voteExpenditures)
              .where(inArray(voteExpenditures.voteAllocationId, voteIds))
              .orderBy(desc(voteExpenditures.createdAt)),
          ])
        : [[], []];

    res.json({
      votes: filtered.map((v) => {
        const calc = computeVoteBalances({
          originalAllocation: v.originalAllocation,
          additionalAllocation: v.additionalAllocation,
          expenditureRecorded: v.expenditureRecorded,
        });
        return {
          ...v,
          utilizationPercent: calc.utilizationPercent,
          adjustments: adjustments.filter((a) => a.voteAllocationId === v.id),
          expenditures: expenditures.filter((e) => e.voteAllocationId === v.id),
        };
      }),
    });
  } catch (error) {
    console.error('List votes error:', error);
    res.status(500).json({ error: 'Failed to load vote allocations.' });
  }
});

router.post(
  '/votes',
  requireAuth,
  requirePermission('monitor_vote_expenditure'),
  async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const b = req.body || {};
      const institutionId = Number(b['institutionId']);
      const financialYearId = Number(b['financialYearId']);
      const voteNumber = String(b['voteNumber'] || '').trim();
      const expenditureCode = String(b['expenditureCode'] || '').trim();
      const voteDescriptionEn = String(b['voteDescriptionEn'] || '').trim();
      const voteDescriptionSi = String(b['voteDescriptionSi'] || '').trim();
      const voteDescriptionTa = String(b['voteDescriptionTa'] || voteDescriptionEn).trim();
      const originalAllocation = fromCents(toCents(b['originalAllocation'] ?? '0'));
      const additionalAllocation = fromCents(toCents(b['additionalAllocation'] ?? '0'));

      if (!institutionId || !financialYearId || !voteNumber || !expenditureCode || !voteDescriptionEn) {
        res.status(400).json({ error: 'All vote allocation fields are required.' });
        return;
      }

      const calc = computeVoteBalances({
        originalAllocation,
        additionalAllocation,
        expenditureRecorded: '0.00',
      });

      const [created] = await db
        .insert(voteAllocations)
        .values({
          institutionId,
          financialYearId,
          voteNumber,
          voteDescriptionEn,
          voteDescriptionSi,
          voteDescriptionTa,
          expenditureCode,
          originalAllocation,
          additionalAllocation,
          revisedAllocation: calc.revisedAllocation,
          amountReleased: fromCents(toCents(b['amountReleased'] ?? '0')),
          expenditureRecorded: '0.00',
          remainingBalance: calc.remainingBalance,
          createdBy: user.id,
        })
        .returning();

      await recordAuditLog({
        userId: user.id,
        userEmail: user.email,
        institutionId,
        action: 'VOTE_ALLOCATION_CREATED',
        entityType: 'vote_allocations',
        entityId: created.id,
        newValues: { voteNumber, originalAllocation, revisedAllocation: calc.revisedAllocation },
        ipAddress: req.ip || '',
      });

      res.status(201).json({ vote: created });
    } catch (error) {
      console.error('Create vote allocation error:', error);
      res.status(400).json({ error: 'Failed to create vote allocation.' });
    }
  },
);

router.post(
  '/votes/:id/adjust',
  requireAuth,
  requirePermission('monitor_vote_expenditure'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const user = req.dbUser!;
      const b = req.body || {};
      const adjustmentType = String(b['adjustmentType'] || 'additional');
      const amount = fromCents(toCents(b['amount']));
      const reason = String(b['reason'] || '').trim();
      const referenceNumber = String(b['referenceNumber'] || '').trim();

      if (toCents(amount) <= 0 || !reason) {
        res.status(400).json({ error: 'Adjustment amount (> 0) and reason are required.' });
        return;
      }

      if (!['additional', 'virement_in', 'virement_out', 'reduction'].includes(adjustmentType)) {
        res.status(400).json({ error: 'Invalid adjustment type.' });
        return;
      }

      const updated = await db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(voteAllocations)
          .where(eq(voteAllocations.id, id))
          .limit(1);

        if (rows.length === 0) throw new Error('Vote allocation not found.');
        const vote = rows[0];

        const deltaCents =
          adjustmentType === 'additional' || adjustmentType === 'virement_in'
            ? toCents(amount)
            : -toCents(amount);

        const newAdditional = fromCents(toCents(vote.additionalAllocation) + deltaCents);
        const calc = computeVoteBalances({
          originalAllocation: vote.originalAllocation,
          additionalAllocation: newAdditional,
          expenditureRecorded: vote.expenditureRecorded,
        });

        if (toCents(calc.remainingBalance) < 0) {
          throw new Error('Adjustment would reduce revised allocation below recorded expenditure.');
        }

        await tx.insert(voteAdjustments).values({
          voteAllocationId: id,
          adjustmentType,
          amount,
          reason,
          referenceNumber,
          adjustedBy: user.id,
        });

        const [saved] = await tx
          .update(voteAllocations)
          .set({
            additionalAllocation: newAdditional,
            revisedAllocation: calc.revisedAllocation,
            remainingBalance: calc.remainingBalance,
            updatedAt: new Date(),
          })
          .where(eq(voteAllocations.id, id))
          .returning();

        return { saved, prev: vote };
      });

      await recordAuditLog({
        userId: user.id,
        userEmail: user.email,
        institutionId: updated.saved.institutionId,
        action: 'VOTE_ADJUSTMENT_RECORDED',
        entityType: 'vote_allocations',
        entityId: id,
        previousValues: {
          additionalAllocation: updated.prev.additionalAllocation,
          revisedAllocation: updated.prev.revisedAllocation,
        },
        newValues: {
          adjustmentType,
          amount,
          revisedAllocation: updated.saved.revisedAllocation,
          reason,
        },
        ipAddress: req.ip || '',
      });

      res.json({ vote: updated.saved });
    } catch (error) {
      console.error('Adjust vote error:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to adjust vote allocation.',
      });
    }
  },
);

router.post('/votes/:id/expenditure', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const user = req.dbUser!;
    const b = req.body || {};

    const rows = await db
      .select()
      .from(voteAllocations)
      .where(eq(voteAllocations.id, id))
      .limit(1);

    if (rows.length === 0) {
      res.status(404).json({ error: 'Vote allocation not found.' });
      return;
    }

    const vote = rows[0];
    const scope = resolveScopedInstitutionId(user, vote.institutionId);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }

    const month = Number(b['month']);
    const amount = fromCents(toCents(b['amount']));
    const voucherNumber = String(b['voucherNumber'] || '').trim();
    const description = String(b['description'] || '').trim();

    if (!month || month < 1 || month > 12 || toCents(amount) <= 0 || !voucherNumber) {
      res.status(400).json({
        error: 'Valid month (1-12), expenditure amount (> 0), and voucher number are required.',
      });
      return;
    }

    const updated = await db.transaction(async (tx) => {
      const newExpenditure = addMoney(vote.expenditureRecorded, amount);
      const calc = computeVoteBalances({
        originalAllocation: vote.originalAllocation,
        additionalAllocation: vote.additionalAllocation,
        expenditureRecorded: newExpenditure,
      });

      if (toCents(calc.remainingBalance) < 0) {
        throw new Error(
          `Expenditure exceeds remaining vote allocation (Available: LKR ${vote.remainingBalance}).`,
        );
      }

      await tx.insert(voteExpenditures).values({
        voteAllocationId: id,
        institutionId: vote.institutionId,
        month,
        amount,
        voucherNumber,
        description,
        recordedBy: user.id,
      });

      const [saved] = await tx
        .update(voteAllocations)
        .set({
          expenditureRecorded: newExpenditure,
          remainingBalance: calc.remainingBalance,
          updatedAt: new Date(),
        })
        .where(eq(voteAllocations.id, id))
        .returning();

      return saved;
    });

    await recordAuditLog({
      userId: user.id,
      userEmail: user.email,
      institutionId: vote.institutionId,
      action: 'VOTE_EXPENDITURE_RECORDED',
      entityType: 'vote_allocations',
      entityId: id,
      previousValues: {
        expenditureRecorded: vote.expenditureRecorded,
        remainingBalance: vote.remainingBalance,
      },
      newValues: {
        amount,
        voucherNumber,
        expenditureRecorded: updated.expenditureRecorded,
        remainingBalance: updated.remainingBalance,
      },
      ipAddress: req.ip || '',
    });

    res.status(201).json({ vote: updated });
  } catch (error) {
    console.error('Record expenditure error:', error);
    res.status(400).json({
      error: error instanceof Error ? error.message : 'Failed to record expenditure.',
    });
  }
});

// --- AI PROVINCIAL BUDGET EXCEL ANALYSIS & AUTO-IMPORT ---
router.post(
  '/budgets/analyze-excel',
  requireAuth,
  requirePermission('monitor_vote_expenditure'),
  excelUpload.single('file'),
  async (req: AuthRequest, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Please upload an Excel (.xlsx/.xls/.csv) budget file.' });
        return;
      }

      const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
      if (!wb.SheetNames || wb.SheetNames.length === 0) {
        res.status(400).json({ error: 'Uploaded workbook contains no worksheets.' });
        return;
      }

      const sheetSummaries: Array<{ sheetName: string; rows: unknown[][] }> = [];
      let totalRowsScanned = 0;

      for (const sheetName of wb.SheetNames.slice(0, 8)) {
        const ws = wb.Sheets[sheetName];
        if (!ws) continue;
        const rawRows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
          header: 1,
          defval: '',
          blankrows: false,
        });
        const nonEmptyRows = rawRows
          .filter((row) =>
            Array.isArray(row) && row.some((cell) => String(cell ?? '').trim() !== ''),
          )
          .slice(0, 220)
          .map((row) =>
            row.slice(0, 20).map((cell) => {
              const s = String(cell ?? '').trim();
              return s.length > 140 ? s.slice(0, 140) : s;
            }),
          );

        if (nonEmptyRows.length > 0) {
          sheetSummaries.push({ sheetName, rows: nonEmptyRows });
          totalRowsScanned += nonEmptyRows.length;
        }
        if (totalRowsScanned >= 420) break;
      }

      if (sheetSummaries.length === 0) {
        res.status(400).json({ error: 'No non-empty rows were found in the uploaded Excel file.' });
        return;
      }

      const activeInsts = await db
        .select({
          id: institutions.id,
          institutionCode: institutions.institutionCode,
          nameEn: institutions.nameEn,
          nameSi: institutions.nameSi,
          nameTa: institutions.nameTa,
          district: institutions.district,
        })
        .from(institutions)
        .where(eq(institutions.status, 'active'))
        .orderBy(institutions.institutionCode);

      const instCatalog = activeInsts.map((i) => ({
        id: i.id,
        code: i.institutionCode,
        nameEn: i.nameEn,
        nameSi: i.nameSi,
        district: i.district,
      }));

      const ai = getGeminiClient();

      const systemInstruction = `You are a senior Sri Lankan Provincial Treasury budget analyst for the Uva Provincial Financial Management Office (UPFMS).
Your task is to analyze raw spreadsheet rows from an uploaded Provincial Budget Excel workbook and extract structured Vote & Institutional Budget Allocation lines.

RULES:
1. Ignore title banners, blank separators, subtotal/grand-total summary rows (unless they represent the only allocation line), and column header rows.
2. For each real budget vote allocation line, match it to the best institution in the provided Institution Catalog (setting matchedInstitutionId to that institution's numeric id). If no exact or clear partial match exists, set matchedInstitutionId to 0 and preserve the raw institution text in institutionHint.
3. Extract or normalize:
   - voteNumber (e.g. "400-01-01" or head/programme/project vote code from the sheet)
   - expenditureCode (e.g. "1001", "1201", "2101" — if combined inside voteNumber, extract the object/expenditure code segment)
   - expenditureCategory ("Recurrent" or "Capital" — infer from code >= 2000 or sheet/row context)
   - voteDescriptionEn, voteDescriptionSi, voteDescriptionTa (translate naturally into all 3 languages if the Excel sheet only provides one language)
   - originalAllocation (numeric LKR amount, stripped of commas/currency symbols; if Excel expresses in LKR thousands e.g. "(Rs. '000)" ONLY convert if clearly stated, otherwise use exact numeric value)
   - additionalAllocation (numeric LKR amount, 0 if not present)
   - confidence ("high", "medium", or "low")
4. Provide concise trilingual summaries (summaryNoteEn, summaryNoteSi, summaryNoteTa) describing what sheets, institutions, and vote allocations were extracted.`;

      const promptInput = JSON.stringify({
        filename: req.file.originalname,
        institutionCatalog: instCatalog,
        worksheets: sheetSummaries,
      });

      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        system_instruction: systemInstruction,
        input: `Analyze this Uva Provincial Budget workbook and extract every institutional vote allocation line cleanly as structured JSON:\n\n${promptInput}`,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summaryNoteEn: { type: 'string' },
              summaryNoteSi: { type: 'string' },
              summaryNoteTa: { type: 'string' },
              detectedYear: { type: 'string' },
              allocations: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    matchedInstitutionId: { type: 'integer' },
                    institutionHint: { type: 'string' },
                    voteNumber: { type: 'string' },
                    expenditureCode: { type: 'string' },
                    expenditureCategory: { type: 'string' },
                    voteDescriptionEn: { type: 'string' },
                    voteDescriptionSi: { type: 'string' },
                    voteDescriptionTa: { type: 'string' },
                    originalAllocation: { type: 'number' },
                    additionalAllocation: { type: 'number' },
                    confidence: { type: 'string' },
                  },
                  required: [
                    'institutionHint',
                    'voteNumber',
                    'expenditureCode',
                    'voteDescriptionEn',
                    'originalAllocation',
                  ],
                },
              },
            },
            required: ['summaryNoteEn', 'summaryNoteSi', 'summaryNoteTa', 'allocations'],
          },
        },
      });

      const rawJson = interaction.output_text?.trim() || '{}';
      const parsed = JSON.parse(rawJson) as {
        summaryNoteEn?: string;
        summaryNoteSi?: string;
        summaryNoteTa?: string;
        detectedYear?: string;
        allocations?: Array<Record<string, unknown>>;
      };

      const instById = new Map(activeInsts.map((i) => [i.id, i]));
      const fallbackMatchInstitution = (hint: string): number | null => {
        const clean = hint.trim().toLowerCase();
        if (!clean) return null;
        const byCode = activeInsts.find((i) => clean.includes(i.institutionCode.toLowerCase()));
        if (byCode) return byCode.id;
        const byName = activeInsts.find(
          (i) =>
            clean.includes(i.nameEn.toLowerCase()) ||
            i.nameEn.toLowerCase().includes(clean) ||
            (i.nameSi && (clean.includes(i.nameSi.toLowerCase()) || i.nameSi.toLowerCase().includes(clean))),
        );
        return byName ? byName.id : null;
      };

      const normalizedAllocations = (Array.isArray(parsed.allocations) ? parsed.allocations : [])
        .map((row, idx) => {
          const rawId = Number(row['matchedInstitutionId'] || 0);
          const hint = String(row['institutionHint'] || '').trim();
          const resolvedInstId = instById.has(rawId)
            ? rawId
            : fallbackMatchInstitution(hint);
          const instObj = resolvedInstId ? instById.get(resolvedInstId) : null;

          const origStr = fromCents(toCents(Number(row['originalAllocation'] || 0)));
          const addStr = fromCents(toCents(Number(row['additionalAllocation'] || 0)));
          const descEn = String(row['voteDescriptionEn'] || '').trim() || 'Provincial Vote Allocation';
          const descSi = String(row['voteDescriptionSi'] || '').trim() || descEn;
          const descTa = String(row['voteDescriptionTa'] || '').trim() || descEn;
          const category = String(row['expenditureCategory'] || '').toLowerCase().includes('cap')
            ? 'Capital'
            : 'Recurrent';

          return {
            rowKey: `row-${idx + 1}`,
            institutionId: resolvedInstId,
            matchedInstitutionCode: instObj?.institutionCode || '',
            institutionHint: hint || instObj?.nameEn || '',
            voteNumber: String(row['voteNumber'] || '').trim(),
            expenditureCode: String(row['expenditureCode'] || '1001').trim(),
            expenditureCategory: category,
            voteDescriptionEn: descEn,
            voteDescriptionSi: descSi,
            voteDescriptionTa: descTa,
            originalAllocation: origStr,
            additionalAllocation: addStr,
            confidence: String(row['confidence'] || (resolvedInstId ? 'high' : 'low')),
          };
        })
        .filter((r) => r.voteNumber && toCents(r.originalAllocation) > 0);

      await recordAuditLog({
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'BUDGET_EXCEL_AI_ANALYZED',
        entityType: 'vote_allocations',
        entityId: req.file.originalname,
        newValues: {
          filename: req.file.originalname,
          sheets: wb.SheetNames,
          extractedCount: normalizedAllocations.length,
        },
        ipAddress: req.ip || '',
      });

      res.json({
        filename: req.file.originalname,
        sheetNames: wb.SheetNames,
        totalRowsScanned,
        detectedYear: parsed.detectedYear || '',
        summaryNoteEn: parsed.summaryNoteEn || '',
        summaryNoteSi: parsed.summaryNoteSi || '',
        summaryNoteTa: parsed.summaryNoteTa || '',
        allocations: normalizedAllocations,
      });
    } catch (error) {
      console.error('Analyze budget Excel error:', error);
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Failed to analyze budget Excel file with AI.',
      });
    }
  },
);

router.post(
  '/budgets/commit-excel-import',
  requireAuth,
  requirePermission('monitor_vote_expenditure'),
  async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const b = req.body || {};
      const financialYearId = Number(b['financialYearId']);
      const createApprovedBudgets = b['createApprovedBudgets'] !== false;
      const sourceFilename = String(b['sourceFilename'] || 'provincial_budget.xlsx').slice(0, 120);
      const rawItems = Array.isArray(b['items']) ? b['items'] : [];

      if (!Number.isInteger(financialYearId) || financialYearId <= 0 || rawItems.length === 0) {
        res.status(400).json({
          error: 'Valid financial year and at least one budget allocation item are required.',
        });
        return;
      }

      const fyRows = await db
        .select()
        .from(financialYears)
        .where(eq(financialYears.id, financialYearId))
        .limit(1);
      if (fyRows.length === 0) {
        res.status(404).json({ error: 'Financial year not found.' });
        return;
      }
      if (fyRows[0].isClosed) {
        res.status(400).json({ error: 'Cannot import budgets into a closed financial year.' });
        return;
      }

      const activeInsts = await db.select({ id: institutions.id }).from(institutions);
      const validInstIds = new Set(activeInsts.map((i) => i.id));

      interface NormalizedImportRow {
        institutionId: number;
        voteNumber: string;
        expenditureCode: string;
        expenditureCategory: string;
        voteDescriptionEn: string;
        voteDescriptionSi: string;
        voteDescriptionTa: string;
        originalAllocation: string;
        additionalAllocation: string;
      }

      const normalized: NormalizedImportRow[] = [];
      for (let i = 0; i < rawItems.length; i++) {
        const it = rawItems[i] as Record<string, unknown>;
        const institutionId = Number(it['institutionId']);
        const voteNumber = String(it['voteNumber'] || '').trim();
        const expenditureCode = String(it['expenditureCode'] || '').trim();
        const originalAllocation = fromCents(toCents((it['originalAllocation'] as string | number) ?? '0'));
        const additionalAllocation = fromCents(toCents((it['additionalAllocation'] as string | number) ?? '0'));
        const voteDescriptionEn = String(it['voteDescriptionEn'] || '').trim();
        const voteDescriptionSi = String(it['voteDescriptionSi'] || voteDescriptionEn).trim();
        const voteDescriptionTa = String(it['voteDescriptionTa'] || voteDescriptionEn).trim();
        const expenditureCategory = String(it['expenditureCategory'] || 'Recurrent').includes('Cap')
          ? 'Capital'
          : 'Recurrent';

        if (!validInstIds.has(institutionId) || !voteNumber || !expenditureCode || toCents(originalAllocation) < 0) {
          res.status(400).json({
            error: `Invalid institution, vote number, expenditure code, or amount on row ${i + 1}.`,
          });
          return;
        }
        normalized.push({
          institutionId,
          voteNumber,
          expenditureCode,
          expenditureCategory,
          voteDescriptionEn: voteDescriptionEn || `${voteNumber} (${expenditureCode})`,
          voteDescriptionSi: voteDescriptionSi || voteDescriptionEn || voteNumber,
          voteDescriptionTa: voteDescriptionTa || voteDescriptionEn || voteNumber,
          originalAllocation,
          additionalAllocation,
        });
      }

      const result = await db.transaction(async (tx) => {
        let createdVotes = 0;
        let updatedVotes = 0;
        let syncedBudgets = 0;
        let totalRevisedCents = 0;

        for (const item of normalized) {
          const existingVote = await tx
            .select()
            .from(voteAllocations)
            .where(
              and(
                eq(voteAllocations.institutionId, item.institutionId),
                eq(voteAllocations.financialYearId, financialYearId),
                eq(voteAllocations.voteNumber, item.voteNumber),
                eq(voteAllocations.expenditureCode, item.expenditureCode),
              ),
            )
            .limit(1);

          if (existingVote.length > 0) {
            const prev = existingVote[0];
            const calc = computeVoteBalances({
              originalAllocation: item.originalAllocation,
              additionalAllocation: item.additionalAllocation,
              expenditureRecorded: prev.expenditureRecorded,
            });
            totalRevisedCents += toCents(calc.revisedAllocation);
            await tx
              .update(voteAllocations)
              .set({
                voteDescriptionEn: item.voteDescriptionEn,
                voteDescriptionSi: item.voteDescriptionSi,
                voteDescriptionTa: item.voteDescriptionTa,
                originalAllocation: item.originalAllocation,
                additionalAllocation: item.additionalAllocation,
                revisedAllocation: calc.revisedAllocation,
                remainingBalance: calc.remainingBalance,
                updatedAt: new Date(),
              })
              .where(eq(voteAllocations.id, prev.id));
            updatedVotes += 1;
          } else {
            const calc = computeVoteBalances({
              originalAllocation: item.originalAllocation,
              additionalAllocation: item.additionalAllocation,
              expenditureRecorded: '0.00',
            });
            totalRevisedCents += toCents(calc.revisedAllocation);
            await tx.insert(voteAllocations).values({
              institutionId: item.institutionId,
              financialYearId,
              voteNumber: item.voteNumber,
              voteDescriptionEn: item.voteDescriptionEn,
              voteDescriptionSi: item.voteDescriptionSi,
              voteDescriptionTa: item.voteDescriptionTa,
              expenditureCode: item.expenditureCode,
              originalAllocation: item.originalAllocation,
              additionalAllocation: item.additionalAllocation,
              revisedAllocation: calc.revisedAllocation,
              amountReleased: '0.00',
              expenditureRecorded: '0.00',
              remainingBalance: calc.remainingBalance,
              createdBy: user.id,
            });
            createdVotes += 1;
          }
        }

        if (createApprovedBudgets) {
          const byInst = new Map<number, NormalizedImportRow[]>();
          for (const item of normalized) {
            const list = byInst.get(item.institutionId) || [];
            list.push(item);
            byInst.set(item.institutionId, list);
          }

          for (const [instId, instItems] of byInst.entries()) {
            const totalApproved = addMoney(
              ...instItems.map((it) =>
                addMoney(it.originalAllocation, it.additionalAllocation),
              ),
            );
            const existingBudget = await tx
              .select()
              .from(annualBudgets)
              .where(
                and(
                  eq(annualBudgets.institutionId, instId),
                  eq(annualBudgets.financialYearId, financialYearId),
                ),
              )
              .limit(1);

            if (existingBudget.length > 0) {
              const bud = existingBudget[0];
              await tx
                .delete(annualBudgetItems)
                .where(eq(annualBudgetItems.annualBudgetId, bud.id));
              await tx
                .update(annualBudgets)
                .set({
                  totalProposedAllocation: totalApproved,
                  totalApprovedAllocation: totalApproved,
                  status: 'approved',
                  recommendations: `AI Excel Budget Import (${sourceFilename})`,
                  reviewedBy: user.id,
                  reviewedAt: new Date(),
                  updatedAt: new Date(),
                })
                .where(eq(annualBudgets.id, bud.id));
              await tx.insert(annualBudgetItems).values(
                instItems.map((it) => ({
                  annualBudgetId: bud.id,
                  voteNumber: it.voteNumber,
                  expenditureCategory: it.expenditureCategory,
                  expenditureCode: it.expenditureCode,
                  descriptionEn: it.voteDescriptionEn,
                  descriptionSi: it.voteDescriptionSi,
                  descriptionTa: it.voteDescriptionTa,
                  previousYearAllocation: '0.00',
                  proposedAllocation: addMoney(it.originalAllocation, it.additionalAllocation),
                  approvedAllocation: addMoney(it.originalAllocation, it.additionalAllocation),
                  justification: `Imported from ${sourceFilename}`,
                })),
              );
            } else {
              const [createdBud] = await tx
                .insert(annualBudgets)
                .values({
                  institutionId: instId,
                  financialYearId,
                  totalPreviousAllocation: '0.00',
                  totalProposedAllocation: totalApproved,
                  totalApprovedAllocation: totalApproved,
                  status: 'approved',
                  justification: `Provincial Budget AI Excel Import (${sourceFilename})`,
                  recommendations: `Auto-imported & approved from ${sourceFilename}`,
                  submittedBy: user.id,
                  submittedAt: new Date(),
                  reviewedBy: user.id,
                  reviewedAt: new Date(),
                })
                .returning();
              await tx.insert(annualBudgetItems).values(
                instItems.map((it) => ({
                  annualBudgetId: createdBud.id,
                  voteNumber: it.voteNumber,
                  expenditureCategory: it.expenditureCategory,
                  expenditureCode: it.expenditureCode,
                  descriptionEn: it.voteDescriptionEn,
                  descriptionSi: it.voteDescriptionSi,
                  descriptionTa: it.voteDescriptionTa,
                  previousYearAllocation: '0.00',
                  proposedAllocation: addMoney(it.originalAllocation, it.additionalAllocation),
                  approvedAllocation: addMoney(it.originalAllocation, it.additionalAllocation),
                  justification: `Imported from ${sourceFilename}`,
                })),
              );
            }
            syncedBudgets += 1;
          }
        }

        return {
          createdVotes,
          updatedVotes,
          syncedBudgets,
          totalAllocationLkr: fromCents(totalRevisedCents),
          affectedInstitutionIds: Array.from(new Set(normalized.map((n) => n.institutionId))),
        };
      });

      await recordAuditLog({
        userId: user.id,
        userEmail: user.email,
        action: 'PROVINCIAL_BUDGET_AI_EXCEL_IMPORTED',
        entityType: 'vote_allocations',
        entityId: sourceFilename,
        newValues: {
          financialYearId,
          yearCode: fyRows[0].yearCode,
          createdVotes: result.createdVotes,
          updatedVotes: result.updatedVotes,
          syncedBudgets: result.syncedBudgets,
          totalAllocationLkr: result.totalAllocationLkr,
        },
        ipAddress: req.ip || '',
      });

      await Promise.all(
        result.affectedInstitutionIds.map((instId) =>
          createNotification({
            recipientInstitutionId: instId,
            type: 'budget_allocated',
            titleEn: `FY ${fyRows[0].yearCode} Vote Allocations Imported`,
            titleSi: `${fyRows[0].yearCode} මූල්‍ය වර්ෂය සඳහා වැය ශීර්ෂ ප්‍රතිපාදන ඇතුළත් කරන ලදී`,
            titleTa: `${fyRows[0].yearCode} நிதியாண்டிற்கான வாக்குப்பண ஒதுக்கீடுகள் பதிவேற்றப்பட்டன`,
            messageEn: `Provincial budget votes for FY ${fyRows[0].yearCode} have been uploaded and activated for your institution.`,
            messageSi: `${fyRows[0].yearCode} මූල්‍ය වර්ෂයේ පළාත් අයවැය ප්‍රතිපාදන ඔබ ආයතනය වෙනුවෙන් යාවත්කාලීන කරන ලදී.`,
            messageTa: `${fyRows[0].yearCode} நிதியாண்டிற்கான மாகாண வரவு செலவு ஒதுக்கீடுகள் உங்கள் நிறுவனத்திற்குப் புதுப்பிக்கப்பட்டன.`,
            linkModule: 'votes',
          }),
        ),
      );

      res.status(201).json(result);
    } catch (error) {
      console.error('Commit Excel budget import error:', error);
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Failed to commit AI-analyzed budget allocations.',
      });
    }
  },
);

export default router;

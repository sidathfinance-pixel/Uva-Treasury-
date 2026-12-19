import { Router } from 'express';
import { and, desc, eq, or } from 'drizzle-orm';
import * as XLSX from 'xlsx';
import { db } from '../db/index.ts';
import {
  advanceBAccounts,
  annualBudgets,
  auditLogs,
  bankReconciliations,
  cashReleases,
  cashRequirements,
  circulars,
  documentAttachments,
  financialYears,
  fr66Transfers,
  institutions,
  monthlyAccounts,
  notices,
  notifications,
  publicDocuments,
  revenueRemittances,
  submissionPeriods,
  systemSettings,
  voteAllocations,
} from '../db/schema.ts';
import { addMoney, fromCents, toCents } from '../lib/financial.ts';
import {
  computeCompliancePercent,
  isReportRequired,
  resolveReportKeyFromModule,
} from '../lib/reportRequirements.ts';
import {
  logAccessDenied,
  requireAuth,
  requirePermission,
  requireRole,
  resolveScopedInstitutionId,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createNotification, recordAuditLog } from '../services/audit.ts';

const router = Router();

// --- DASHBOARD SUMMARY (CALCULATED FROM REAL DB RECORDS) ---
router.get('/dashboard/summary', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    if (user.primaryRole === 'pending') {
      res.json({ pendingAssignment: true });
      return;
    }

    const scope = resolveScopedInstitutionId(user, req.query['institutionId'] as string | undefined);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }

    const years = await db.select().from(financialYears).orderBy(desc(financialYears.yearCode));
    const reqFyId = req.query['financialYearId'] ? Number(req.query['financialYearId']) : null;
    const activeFy = reqFyId
      ? years.find((y) => y.id === reqFyId)
      : years.find((y) => y.isActive) || years[0];
    const activeMonthSetting = await db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.settingKey, 'active_reporting_month'))
      .limit(1);
    const defaultReportingMonth = Number(activeMonthSetting[0]?.settingValue);
    const reportingMonth = req.query['month']
      ? Number(req.query['month'])
      : Number.isInteger(defaultReportingMonth) && defaultReportingMonth >= 1 && defaultReportingMonth <= 12
      ? defaultReportingMonth
      : 11;

    if (!activeFy) {
      res.json({ years: [], activeYear: null });
      return;
    }

    const instFilter = scope.institutionId !== null ? eq(institutions.id, scope.institutionId) : undefined;
    const [
      instRows,
      recRows,
      cashReqRows,
      budgetRows,
      voteRows,
      monthlyAcctRows,
      releaseRows,
      revenueRows,
      advanceBRows,
    ] = await Promise.all([
      db
        .select()
        .from(institutions)
        .where(instFilter ? and(eq(institutions.status, 'active'), instFilter) : eq(institutions.status, 'active')),
      db
        .select()
        .from(bankReconciliations)
        .where(
          scope.institutionId !== null
            ? and(
                eq(bankReconciliations.financialYearId, activeFy.id),
                eq(bankReconciliations.institutionId, scope.institutionId),
              )
            : eq(bankReconciliations.financialYearId, activeFy.id),
        ),
      db
        .select()
        .from(cashRequirements)
        .where(
          scope.institutionId !== null
            ? and(
                eq(cashRequirements.financialYearId, activeFy.id),
                eq(cashRequirements.institutionId, scope.institutionId),
              )
            : eq(cashRequirements.financialYearId, activeFy.id),
        ),
      db
        .select()
        .from(annualBudgets)
        .where(
          scope.institutionId !== null
            ? and(
                eq(annualBudgets.financialYearId, activeFy.id),
                eq(annualBudgets.institutionId, scope.institutionId),
              )
            : eq(annualBudgets.financialYearId, activeFy.id),
        ),
      db
        .select()
        .from(voteAllocations)
        .where(
          scope.institutionId !== null
            ? and(
                eq(voteAllocations.financialYearId, activeFy.id),
                eq(voteAllocations.institutionId, scope.institutionId),
              )
            : eq(voteAllocations.financialYearId, activeFy.id),
        ),
      db
        .select()
        .from(monthlyAccounts)
        .where(
          scope.institutionId !== null
            ? and(
                eq(monthlyAccounts.financialYearId, activeFy.id),
                eq(monthlyAccounts.institutionId, scope.institutionId),
              )
            : eq(monthlyAccounts.financialYearId, activeFy.id),
        ),
      db
        .select()
        .from(cashReleases)
        .where(
          scope.institutionId !== null
            ? and(
                eq(cashReleases.financialYearId, activeFy.id),
                eq(cashReleases.institutionId, scope.institutionId),
              )
            : eq(cashReleases.financialYearId, activeFy.id),
        ),
      db
        .select()
        .from(revenueRemittances)
        .where(
          scope.institutionId !== null
            ? and(
                eq(revenueRemittances.financialYearId, activeFy.id),
                eq(revenueRemittances.institutionId, scope.institutionId),
              )
            : eq(revenueRemittances.financialYearId, activeFy.id),
        ),
      db
        .select()
        .from(advanceBAccounts)
        .where(
          scope.institutionId !== null
            ? and(
                eq(advanceBAccounts.financialYearId, activeFy.id),
                eq(advanceBAccounts.institutionId, scope.institutionId),
              )
            : eq(advanceBAccounts.financialYearId, activeFy.id),
        ),
    ]);

    const monthRecs = recRows.filter((r) => r.month === reportingMonth);
    const monthAccts = monthlyAcctRows.filter((m) => m.month === reportingMonth);
    const monthCashReqs = cashReqRows.filter((c) => c.month === reportingMonth);
    const monthRev = revenueRows.filter((r) => r.month === reportingMonth);
    const monthAdvB = advanceBRows.filter((a) => a.month === reportingMonth);

    const totalRequestedFunds = addMoney(...cashReqRows.map((c) => c.totalRequested));
    const totalApprovedFunds = addMoney(...cashReqRows.map((c) => c.totalApproved));
    const totalReleasedFunds = addMoney(...releaseRows.map((r) => r.releasedAmount));

    const totalVoteAllocation = addMoney(...voteRows.map((v) => v.revisedAllocation));
    const totalExpenditure = addMoney(...voteRows.map((v) => v.expenditureRecorded));
    const remainingAllocation = fromCents(
      toCents(totalVoteAllocation) - toCents(totalExpenditure),
    );

    const fr66Rows = await db
      .select()
      .from(fr66Transfers)
      .where(
        scope.institutionId !== null
          ? and(
              eq(fr66Transfers.financialYearId, activeFy.id),
              eq(fr66Transfers.institutionId, scope.institutionId),
            )
          : eq(fr66Transfers.financialYearId, activeFy.id),
      );

    const pendingReviewsCount =
      recRows.filter((r) => ['submitted', 'under_review', 'resubmitted'].includes(r.status)).length +
      cashReqRows.filter((c) => ['submitted', 'under_review'].includes(c.status)).length +
      budgetRows.filter((b) => ['submitted', 'under_review', 'resubmitted'].includes(b.status)).length +
      monthlyAcctRows.filter((m) => ['submitted', 'under_review', 'resubmitted'].includes(m.status)).length +
      revenueRows.filter((r) => ['submitted', 'under_review', 'resubmitted'].includes(r.status)).length +
      advanceBRows.filter((a) => ['submitted', 'under_review', 'resubmitted'].includes(a.status)).length +
      fr66Rows.filter((f) => ['pending_feasibility', 'documents_submitted'].includes(f.status)).length;

    const returnedCount =
      recRows.filter((r) => r.status === 'returned_for_correction').length +
      cashReqRows.filter((c) => c.status === 'returned_for_correction').length +
      budgetRows.filter((b) => b.status === 'returned_for_correction').length +
      monthlyAcctRows.filter((m) => m.status === 'returned_for_correction').length +
      revenueRows.filter((r) => r.status === 'returned_for_correction').length +
      advanceBRows.filter((a) => a.status === 'returned_for_correction').length +
      fr66Rows.filter((f) => ['not_feasible', 'returned_for_correction'].includes(f.status)).length;

    const recRequiredInsts = instRows.filter((i) =>
      isReportRequired(i.requiredReports, 'bank_reconciliation'),
    );
    const recRequiredIds = new Set(recRequiredInsts.map((i) => i.id));
    const submittedInstIdsForRec = new Set(
      monthRecs.filter((r) => recRequiredIds.has(r.institutionId)).map((r) => r.institutionId),
    );
    const overdueReconciliationInstitutions = recRequiredInsts
      .filter((i) => !submittedInstIdsForRec.has(i.id))
      .map((i) => ({
        id: i.id,
        institutionCode: i.institutionCode,
        nameEn: i.nameEn,
        nameSi: i.nameSi,
        nameTa: i.nameTa,
        district: i.district,
      }));

    const acctRequiredInsts = instRows.filter((i) =>
      isReportRequired(i.requiredReports, 'monthly_account'),
    );
    const acctRequiredIds = new Set(acctRequiredInsts.map((i) => i.id));
    const submittedInstIdsForAcct = new Set(
      monthAccts.filter((a) => acctRequiredIds.has(a.institutionId)).map((a) => a.institutionId),
    );

    const budgetRequiredInsts = instRows.filter((i) =>
      isReportRequired(i.requiredReports, 'annual_budget'),
    );
    const budgetRequiredIds = new Set(budgetRequiredInsts.map((i) => i.id));
    const submittedInstIdsForBudget = new Set(
      budgetRows.filter((b) => budgetRequiredIds.has(b.institutionId)).map((b) => b.institutionId),
    );

    const cashReqRequiredInsts = instRows.filter((i) =>
      isReportRequired(i.requiredReports, 'cash_requirement'),
    );
    const cashReqRequiredIds = new Set(cashReqRequiredInsts.map((i) => i.id));
    const submittedInstIdsForCashReq = new Set(
      monthCashReqs.filter((c) => cashReqRequiredIds.has(c.institutionId)).map((c) => c.institutionId),
    );

    const revRequiredInsts = instRows.filter((i) =>
      isReportRequired(i.requiredReports, 'revenue_remittance'),
    );
    const revRequiredIds = new Set(revRequiredInsts.map((i) => i.id));
    const submittedInstIdsForRev = new Set(
      monthRev.filter((r) => revRequiredIds.has(r.institutionId)).map((r) => r.institutionId),
    );
    const overdueRevenueInstitutions = revRequiredInsts
      .filter((i) => !submittedInstIdsForRev.has(i.id))
      .map((i) => ({
        id: i.id,
        institutionCode: i.institutionCode,
        nameEn: i.nameEn,
        nameSi: i.nameSi,
        nameTa: i.nameTa,
        district: i.district,
      }));

    const advBRequiredInsts = instRows.filter((i) =>
      isReportRequired(i.requiredReports, 'advance_b_account'),
    );
    const advBRequiredIds = new Set(advBRequiredInsts.map((i) => i.id));
    const submittedInstIdsForAdvB = new Set(
      monthAdvB.filter((a) => advBRequiredIds.has(a.institutionId)).map((a) => a.institutionId),
    );
    const missingAdvanceBInstitutions = advBRequiredInsts
      .filter((i) => !submittedInstIdsForAdvB.has(i.id))
      .map((i) => ({
        id: i.id,
        institutionCode: i.institutionCode,
        nameEn: i.nameEn,
        nameSi: i.nameSi,
        nameTa: i.nameTa,
        district: i.district,
      }));

    // Monthly reconciliation trend for chart (months 1..12, counting required institutions only)
    const monthlyComplianceTrend = Array.from({ length: 12 }, (_, idx) => {
      const m = idx + 1;
      const mRecs = recRows.filter((r) => r.month === m && recRequiredIds.has(r.institutionId));
      return {
        month: m,
        approved: mRecs.filter((r) => r.status === 'approved').length,
        submitted: mRecs.filter((r) => ['submitted', 'under_review', 'resubmitted'].includes(r.status)).length,
        returned: mRecs.filter((r) => r.status === 'returned_for_correction').length,
        notSubmitted: Math.max(0, recRequiredInsts.length - new Set(mRecs.map((r) => r.institutionId)).size),
      };
    });

    res.json({
      years,
      activeYear: activeFy,
      reportingMonth,
      metrics: {
        totalInstitutions: instRows.length,
        bankReconciliation: {
          required: recRequiredInsts.length,
          submitted: submittedInstIdsForRec.size,
          approved: monthRecs.filter((r) => r.status === 'approved' && recRequiredIds.has(r.institutionId)).length,
          pendingReview: monthRecs.filter((r) => ['submitted', 'under_review', 'resubmitted'].includes(r.status) && recRequiredIds.has(r.institutionId)).length,
          returned: monthRecs.filter((r) => r.status === 'returned_for_correction' && recRequiredIds.has(r.institutionId)).length,
          notSubmitted: overdueReconciliationInstitutions.length,
          compliancePercent: computeCompliancePercent(submittedInstIdsForRec.size, recRequiredInsts.length),
        },
        monthlyAccounts: {
          required: acctRequiredInsts.length,
          submitted: submittedInstIdsForAcct.size,
          approved: monthAccts.filter((a) => a.status === 'approved' && acctRequiredIds.has(a.institutionId)).length,
          pending: monthAccts.filter((a) => ['submitted', 'under_review', 'resubmitted'].includes(a.status) && acctRequiredIds.has(a.institutionId)).length,
          notSubmitted: Math.max(0, acctRequiredInsts.length - submittedInstIdsForAcct.size),
          compliancePercent: computeCompliancePercent(submittedInstIdsForAcct.size, acctRequiredInsts.length),
        },
        annualBudgets: {
          required: budgetRequiredInsts.length,
          submitted: submittedInstIdsForBudget.size,
          approved: budgetRows.filter((b) => b.status === 'approved' && budgetRequiredIds.has(b.institutionId)).length,
          pending: budgetRows.filter((b) => ['submitted', 'under_review', 'resubmitted'].includes(b.status) && budgetRequiredIds.has(b.institutionId)).length,
          notSubmitted: Math.max(0, budgetRequiredInsts.length - submittedInstIdsForBudget.size),
          compliancePercent: computeCompliancePercent(submittedInstIdsForBudget.size, budgetRequiredInsts.length),
          totalProposed: addMoney(...budgetRows.map((b) => b.totalProposedAllocation)),
          totalApproved: addMoney(...budgetRows.map((b) => b.totalApprovedAllocation)),
        },
        cashRequirements: {
          required: cashReqRequiredInsts.length,
          submitted: submittedInstIdsForCashReq.size,
          monthSubmissions: monthCashReqs.length,
          notSubmitted: Math.max(0, cashReqRequiredInsts.length - submittedInstIdsForCashReq.size),
          compliancePercent: computeCompliancePercent(submittedInstIdsForCashReq.size, cashReqRequiredInsts.length),
          totalRequested: totalRequestedFunds,
          totalApproved: totalApprovedFunds,
          totalReleased: totalReleasedFunds,
        },
        votes: {
          totalAllocation: totalVoteAllocation,
          totalExpenditure,
          remainingAllocation,
          utilizationPercent:
            toCents(totalVoteAllocation) > 0
              ? Math.round((toCents(totalExpenditure) / toCents(totalVoteAllocation)) * 10000) / 100
              : 0,
        },
        pendingReviewsCount,
        returnedCount,
        revenueRemittances: {
          required: revRequiredInsts.length,
          submitted: submittedInstIdsForRev.size,
          approved: monthRev.filter((r) => r.status === 'approved' && revRequiredIds.has(r.institutionId)).length,
          pendingReview: monthRev.filter((r) => ['submitted', 'under_review', 'resubmitted'].includes(r.status) && revRequiredIds.has(r.institutionId)).length,
          totalCollected: addMoney(...monthRev.map((r) => r.collectedAmount)),
          totalRemitted: addMoney(...monthRev.map((r) => r.remittedAmount)),
          totalPendingBalance: addMoney(...monthRev.map((r) => r.pendingBalance)),
          notSubmitted: overdueRevenueInstitutions.length,
          compliancePercent: computeCompliancePercent(submittedInstIdsForRev.size, revRequiredInsts.length),
        },
        advanceBAccounts: {
          required: advBRequiredInsts.length,
          submitted: submittedInstIdsForAdvB.size,
          approved: monthAdvB.filter((a) => a.status === 'approved' && advBRequiredIds.has(a.institutionId)).length,
          totalClosingBalance: addMoney(...monthAdvB.map((a) => a.closingBalance)),
          totalOverdueRecoveries: addMoney(...monthAdvB.map((a) => a.overdueRecoveriesAmount)),
          limitExceededCount: monthAdvB.filter(
            (a) => toCents(a.closingBalance) > toCents(a.authorizedDebitLimit),
          ).length,
          notSubmitted: missingAdvanceBInstitutions.length,
          compliancePercent: computeCompliancePercent(submittedInstIdsForAdvB.size, advBRequiredInsts.length),
        },
      },
      overdueReconciliationInstitutions,
      overdueRevenueInstitutions,
      missingAdvanceBInstitutions,
      monthlyComplianceTrend,
    });
  } catch (error) {
    console.error('Dashboard summary error:', error);
    res.status(500).json({ error: 'Failed to compute dashboard statistics.' });
  }
});

// --- REPORTING MODULE (14 OFFICIAL REPORTS + XLSX EXPORT) ---
router.get('/reports/generate', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const scope = resolveScopedInstitutionId(user, req.query['institutionId'] as string | undefined);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }

    const reportType = String(req.query['reportType'] || 'bank_reconciliation_status');
    const financialYearId = req.query['financialYearId'] ? Number(req.query['financialYearId']) : null;
    const month = req.query['month'] ? Number(req.query['month']) : null;
    const format = String(req.query['format'] || 'json');
    const langParam = String(req.query['lang'] || 'si');

    const instCond = scope.institutionId !== null ? eq(institutions.id, scope.institutionId) : undefined;
    const instRows = await db
      .select()
      .from(institutions)
      .where(instCond ? and(eq(institutions.status, 'active'), instCond) : eq(institutions.status, 'active'))
      .orderBy(institutions.institutionCode);

    const instName = (inst: typeof instRows[number]) =>
      langParam === 'ta' ? inst.nameTa || inst.nameEn : langParam === 'si' ? inst.nameSi || inst.nameEn : inst.nameEn;

    const instMap = Object.fromEntries(instRows.map((i) => [i.id, i]));
    let rows: Array<Record<string, string | number>> = [];

    if (
      [
        'bank_reconciliation_status',
        'annual_bank_compliance',
        'outstanding_submissions',
      ].includes(reportType)
    ) {
      const recs = await db
        .select()
        .from(bankReconciliations)
        .where(
          and(
            financialYearId ? eq(bankReconciliations.financialYearId, financialYearId) : undefined,
            scope.institutionId ? eq(bankReconciliations.institutionId, scope.institutionId) : undefined,
          ),
        );

      if (reportType === 'outstanding_submissions') {
        const targetMonth = month || 11;
        const submittedIds = new Set(
          recs.filter((r) => r.month === targetMonth).map((r) => r.institutionId),
        );
        rows = instRows
          .filter((i) => isReportRequired(i.requiredReports, 'bank_reconciliation') && !submittedIds.has(i.id))
          .map((i) => ({
            Code: i.institutionCode,
            Institution: instName(i),
            'Institution (EN)': i.nameEn,
            'Institution (SI)': i.nameSi,
            'Institution (TA)': i.nameTa,
            District: i.district,
            Month: targetMonth,
            Status: 'Not Submitted',
          }));
      } else if (reportType === 'annual_bank_compliance') {
        rows = instRows
          .filter((i) => isReportRequired(i.requiredReports, 'bank_reconciliation'))
          .map((i) => {
            const iRecs = recs.filter((r) => r.institutionId === i.id);
            const approvedCount = iRecs.filter((r) => r.status === 'approved').length;
            return {
              Code: i.institutionCode,
              Institution: instName(i),
              'Institution (EN)': i.nameEn,
              'Institution (SI)': i.nameSi,
              'Institution (TA)': i.nameTa,
              District: i.district,
              'Submitted Months': iRecs.length,
              'Approved Months': approvedCount,
              'Compliance %': `${Math.round((iRecs.length / 12) * 100)}%`,
            };
          });
      } else {
        rows = recs
          .filter((r) => (!month || r.month === month) && instMap[r.institutionId])
          .map((r) => ({
            Code: instMap[r.institutionId].institutionCode,
            Institution: instName(instMap[r.institutionId]),
            Month: r.month,
            'Cash Book (LKR)': r.cashBookBalance,
            'Bank Stmt (LKR)': r.bankStatementBalance,
            'Reconciled (LKR)': r.reconciledBalance,
            Status: r.status,
            Version: r.version,
            'Submitted At': r.submittedAt ? new Date(r.submittedAt).toISOString() : '-',
          }));
      }
    } else if (
      ['monthly_cash_requirements', 'monthly_cash_releases', 'requested_vs_released'].includes(reportType)
    ) {
      const cashReqs = await db
        .select()
        .from(cashRequirements)
        .where(
          and(
            financialYearId ? eq(cashRequirements.financialYearId, financialYearId) : undefined,
            scope.institutionId ? eq(cashRequirements.institutionId, scope.institutionId) : undefined,
          ),
        );
      rows = cashReqs
        .filter((c) => (!month || c.month === month) && instMap[c.institutionId])
        .map((c) => ({
          Code: instMap[c.institutionId].institutionCode,
          Institution: instName(instMap[c.institutionId]),
          Month: c.month,
          'Requested (LKR)': c.totalRequested,
          'Approved (LKR)': c.totalApproved,
          'Released (LKR)': c.totalReleased,
          'Pending Release (LKR)': fromCents(toCents(c.totalApproved) - toCents(c.totalReleased)),
          Status: c.status,
        }));
    } else if (['annual_budget_submissions', 'institution_annual_budget'].includes(reportType)) {
      const buds = await db
        .select()
        .from(annualBudgets)
        .where(
          and(
            financialYearId ? eq(annualBudgets.financialYearId, financialYearId) : undefined,
            scope.institutionId ? eq(annualBudgets.institutionId, scope.institutionId) : undefined,
          ),
        );
      rows = buds
        .filter((b) => instMap[b.institutionId])
        .map((b) => ({
          Code: instMap[b.institutionId].institutionCode,
          Institution: instName(instMap[b.institutionId]),
          'Previous Year (LKR)': b.totalPreviousAllocation,
          'Proposed (LKR)': b.totalProposedAllocation,
          'Approved (LKR)': b.totalApprovedAllocation,
          Status: b.status,
        }));
    } else if (
      ['vote_wise_allocation', 'vote_wise_expenditure', 'remaining_allocation'].includes(reportType)
    ) {
      const votes = await db
        .select()
        .from(voteAllocations)
        .where(
          and(
            financialYearId ? eq(voteAllocations.financialYearId, financialYearId) : undefined,
            scope.institutionId ? eq(voteAllocations.institutionId, scope.institutionId) : undefined,
          ),
        );
      rows = votes
        .filter((v) => instMap[v.institutionId])
        .map((v) => ({
          Code: instMap[v.institutionId].institutionCode,
          Institution: instName(instMap[v.institutionId]),
          'Vote Number': v.voteNumber,
          'Exp Code': v.expenditureCode,
          'Original (LKR)': v.originalAllocation,
          'Additional (LKR)': v.additionalAllocation,
          'Revised (LKR)': v.revisedAllocation,
          'Expenditure (LKR)': v.expenditureRecorded,
          'Remaining (LKR)': v.remainingBalance,
        }));
    } else if (reportType === 'monthly_account_summary') {
      const accts = await db
        .select()
        .from(monthlyAccounts)
        .where(
          and(
            financialYearId ? eq(monthlyAccounts.financialYearId, financialYearId) : undefined,
            scope.institutionId ? eq(monthlyAccounts.institutionId, scope.institutionId) : undefined,
          ),
        );
      rows = accts
        .filter((a) => (!month || a.month === month) && instMap[a.institutionId])
        .map((a) => ({
          Code: instMap[a.institutionId].institutionCode,
          Institution: instName(instMap[a.institutionId]),
          Month: a.month,
          Type: a.accountSummaryType,
          'Receipts (LKR)': a.totalReceipts,
          'Expenditure (LKR)': a.totalExpenditure,
          'Balance (LKR)': a.closingBalance,
          Status: a.status,
          Version: a.version,
          'Revision Status': a.revisionRequestStatus,
          'Submitted At': a.submittedAt ? new Date(a.submittedAt).toISOString() : '-',
        }));
    } else if (reportType === 'revenue_remittance_status') {
      const revs = await db
        .select()
        .from(revenueRemittances)
        .where(
          and(
            financialYearId ? eq(revenueRemittances.financialYearId, financialYearId) : undefined,
            scope.institutionId ? eq(revenueRemittances.institutionId, scope.institutionId) : undefined,
          ),
        );
      rows = revs
        .filter((r) => (!month || r.month === month) && instMap[r.institutionId])
        .map((r) => ({
          Code: instMap[r.institutionId].institutionCode,
          Institution: instName(instMap[r.institutionId]),
          Month: r.month,
          'Revenue Code': r.revenueCode,
          'Collected (LKR)': r.collectedAmount,
          'Remitted (LKR)': r.remittedAmount,
          'Pending Remittance (LKR)': r.pendingBalance,
          'Treasury Receipt #': r.treasuryReceiptNumber || '-',
          'Head Office Receipt #': r.headOfficeReceiptNumber || '-',
          'Receipt Issued Date': r.receiptIssuedAt
            ? new Date(r.receiptIssuedAt).toISOString().slice(0, 10)
            : '-',
          Status: r.status,
        }));
    } else if (reportType === 'advance_b_account_summary') {
      const advs = await db
        .select()
        .from(advanceBAccounts)
        .where(
          and(
            financialYearId ? eq(advanceBAccounts.financialYearId, financialYearId) : undefined,
            scope.institutionId ? eq(advanceBAccounts.institutionId, scope.institutionId) : undefined,
          ),
        );
      rows = advs
        .filter((a) => (!month || a.month === month) && instMap[a.institutionId])
        .map((a) => ({
          Code: instMap[a.institutionId].institutionCode,
          Institution: instName(instMap[a.institutionId]),
          Month: a.month,
          'Account Code': a.advanceAccountCode,
          'Authorized Limit (LKR)': a.authorizedDebitLimit,
          'Opening (LKR)': a.openingBalance,
          'Debits (LKR)': a.monthlyDebits,
          'Credits (LKR)': a.monthlyCredits,
          'Closing (LKR)': a.closingBalance,
          'Overdue Recoveries (LKR)': a.overdueRecoveriesAmount,
          Status: a.status,
        }));
    } else if (reportType === 'fr66_transfers_register') {
      const fr66s = await db
        .select()
        .from(fr66Transfers)
        .where(
          and(
            financialYearId ? eq(fr66Transfers.financialYearId, financialYearId) : undefined,
            scope.institutionId ? eq(fr66Transfers.institutionId, scope.institutionId) : undefined,
          ),
        )
        .orderBy(desc(fr66Transfers.createdAt));
      rows = fr66s
        .filter((f) => instMap[f.institutionId])
        .map((f) => ({
          'Request #': f.requestNumber,
          Code: instMap[f.institutionId].institutionCode,
          Institution: instName(instMap[f.institutionId]),
          Pattern: f.transferMode.replace(/_/g, ' '),
          'Total Transfer (LKR)': f.totalTransferAmount,
          'Doc Ref #': f.documentReference || '-',
          'Executed to Votes': f.executedToVotes ? 'Yes' : 'No',
          Status: f.status,
        }));
    } else {
      // institution_financial_performance or consolidated_financial_report
      const [votes, cashReqs, recs] = await Promise.all([
        db.select().from(voteAllocations),
        db.select().from(cashRequirements),
        db.select().from(bankReconciliations),
      ]);
      rows = instRows.map((i) => {
        const iVotes = votes.filter((v) => v.institutionId === i.id);
        const iCash = cashReqs.filter((c) => c.institutionId === i.id);
        const iRecs = recs.filter((r) => r.institutionId === i.id);
        return {
          Code: i.institutionCode,
          Institution: instName(i),
          District: i.district,
          'Revised Vote Allocation (LKR)': addMoney(...iVotes.map((v) => v.revisedAllocation)),
          'Recorded Expenditure (LKR)': addMoney(...iVotes.map((v) => v.expenditureRecorded)),
          'Cash Requested (LKR)': addMoney(...iCash.map((c) => c.totalRequested)),
          'Cash Released (LKR)': addMoney(...iCash.map((c) => c.totalReleased)),
          'Approved Reconciliations': iRecs.filter((r) => r.status === 'approved').length,
        };
      });
    }

    if (format === 'xlsx') {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ Message: 'No records matched filters' }]);
      XLSX.utils.book_append_sheet(wb, ws, 'UPFMS_Report');
      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
      res.setHeader('Content-Disposition', `attachment; filename="UPFMS_${reportType}.xlsx"`);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.send(buf);
      return;
    }

    res.json({ reportType, rows, generatedAt: new Date().toISOString() });
  } catch (error) {
    console.error('Generate report error:', error);
    res.status(500).json({ error: 'Failed to generate report.' });
  }
});

// --- NOTIFICATIONS ---
router.get('/notifications', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const condition =
      user.primaryRole === 'institution_user' && user.institutionId
        ? or(
            eq(notifications.recipientUserId, user.id),
            eq(notifications.recipientInstitutionId, user.institutionId),
          )
        : or(
            eq(notifications.recipientUserId, user.id),
            eq(notifications.recipientRole, user.primaryRole),
            eq(notifications.recipientRole, 'super_admin'),
          );

    const list = await db
      .select()
      .from(notifications)
      .where(condition)
      .orderBy(desc(notifications.createdAt))
      .limit(50);

    res.json({ notifications: list });
  } catch (error) {
    console.error('List notifications error:', error);
    res.status(500).json({ error: 'Failed to load notifications.' });
  }
});

router.patch('/notifications/:id/read', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    await db.update(notifications).set({ isRead: true }).where(eq(notifications.id, id));
    res.json({ ok: true });
  } catch (error) {
    console.error('Mark notification read error:', error);
    res.status(500).json({ error: 'Failed to update notification.' });
  }
});

router.post(
  '/notifications/remind',
  requireAuth,
  requirePermission('send_notifications'),
  async (req: AuthRequest, res) => {
    try {
      const b = req.body || {};
      const institutionId = b['institutionId'] ? Number(b['institutionId']) : null;
      const titleEn = String(b['titleEn'] || 'Submission Deadline Reminder');
      const titleSi = String(b['titleSi'] || 'ඉදිරිපත් කිරීමේ අවසන් දින සිහිකැඳවීම');
      const titleTa = String(b['titleTa'] || 'சமர்ப்பிப்பு இறுதித் திகதி நினைவூட்டல்');
      const messageEn = String(b['messageEn'] || 'Please complete your pending financial submission.');
      const messageSi = String(b['messageSi'] || 'කරුණාකර ඔබගේ පොරොත්තු මූල්‍ය වාර්තා ඉදිරිපත් කරන්න.');
      const messageTa = String(b['messageTa'] || 'தயவுசெய்து நிலுவையிலுள்ள உங்கள் நிதி அறிக்கைகளை சமர்ப்பிக்கவும்.');

      const linkModule = String(b['linkModule'] || 'bank-reconciliation');
      const reportKey = resolveReportKeyFromModule(
        typeof b['moduleType'] === 'string' ? b['moduleType'] : linkModule,
      );
      const remindAllPending = b['remindAllPending'] === true;
      const targetMonth = b['month'] ? Number(b['month']) : null;
      const targetFyId = b['financialYearId'] ? Number(b['financialYearId']) : null;
      let recipientsCount = 0;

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
        if (reportKey && !b['force'] && !isReportRequired(inst.requiredReports, reportKey)) {
          res.status(400).json({
            error: 'This report is marked as not required for the selected institution.',
          });
          return;
        }
        await createNotification({
          recipientInstitutionId: institutionId,
          type: 'deadline_reminder',
          titleEn,
          titleSi,
          titleTa,
          messageEn,
          messageSi,
          messageTa,
          linkModule,
        });
        recipientsCount = 1;
      } else {
        const activeInsts = await db
          .select({ id: institutions.id, requiredReports: institutions.requiredReports })
          .from(institutions)
          .where(eq(institutions.status, 'active'));

        let eligibleInsts = reportKey
          ? activeInsts.filter((i) => isReportRequired(i.requiredReports, reportKey))
          : activeInsts;

        if (remindAllPending && reportKey === 'bank_reconciliation' && targetMonth) {
          const fyId =
            targetFyId ||
            (
              await db
                .select({ id: financialYears.id })
                .from(financialYears)
                .where(eq(financialYears.isActive, true))
                .limit(1)
            )[0]?.id;
          if (fyId) {
            const submittedRows = await db
              .select({ institutionId: bankReconciliations.institutionId })
              .from(bankReconciliations)
              .where(
                and(
                  eq(bankReconciliations.financialYearId, fyId),
                  eq(bankReconciliations.month, targetMonth),
                ),
              );
            const submittedSet = new Set(submittedRows.map((r) => r.institutionId));
            eligibleInsts = eligibleInsts.filter((i) => !submittedSet.has(i.id));
          }
        }

        for (const inst of eligibleInsts) {
          await createNotification({
            recipientInstitutionId: inst.id,
            type: 'deadline_reminder',
            titleEn,
            titleSi,
            titleTa,
            messageEn,
            messageSi,
            messageTa,
            linkModule,
          });
        }
        recipientsCount = eligibleInsts.length;
      }

      await recordAuditLog({
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        institutionId,
        action: 'REMINDER_DISPATCHED',
        entityType: 'notifications',
        entityId: institutionId ?? 'broadcast',
        newValues: { titleEn, reportKey, recipientsCount },
        ipAddress: req.ip || '',
      });

      res.status(201).json({ ok: true, recipientsCount });
    } catch (error) {
      console.error('Send reminder error:', error);
      res.status(500).json({ error: 'Failed to dispatch reminders.' });
    }
  },
);

// --- CMS (CIRCULARS, NOTICES, DOWNLOADABLE DOCUMENTS) ---
router.get('/cms', requireAuth, requireRole(['super_admin', 'financial_officer']), async (_req, res) => {
  try {
    const [allCirculars, allNotices, allDocs] = await Promise.all([
      db
        .select({
          id: circulars.id,
          circularNumber: circulars.circularNumber,
          titleEn: circulars.titleEn,
          titleSi: circulars.titleSi,
          titleTa: circulars.titleTa,
          summaryEn: circulars.summaryEn,
          summarySi: circulars.summarySi,
          summaryTa: circulars.summaryTa,
          issuedDate: circulars.issuedDate,
          category: circulars.category,
          documentId: circulars.documentId,
          documentFilename: documentAttachments.originalFilename,
          isPublished: circulars.isPublished,
          publishedBy: circulars.publishedBy,
          createdAt: circulars.createdAt,
        })
        .from(circulars)
        .leftJoin(documentAttachments, eq(circulars.documentId, documentAttachments.id))
        .orderBy(desc(circulars.createdAt)),
      db.select().from(notices).orderBy(desc(notices.createdAt)),
      db.select().from(publicDocuments).orderBy(desc(publicDocuments.createdAt)),
    ]);
    res.json({ circulars: allCirculars, notices: allNotices, documents: allDocs });
  } catch (error) {
    console.error('CMS fetch error:', error);
    res.status(500).json({ error: 'Failed to load CMS content.' });
  }
});

async function verifyPublicCircularPdf(docId: number): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!Number.isInteger(docId) || docId <= 0) {
    return { ok: false, error: 'Invalid circular PDF document ID.' };
  }
  const rows = await db
    .select({
      id: documentAttachments.id,
      institutionId: documentAttachments.institutionId,
      isPublic: documentAttachments.isPublic,
      mimeType: documentAttachments.mimeType,
      originalFilename: documentAttachments.originalFilename,
    })
    .from(documentAttachments)
    .where(eq(documentAttachments.id, docId))
    .limit(1);

  if (rows.length === 0) {
    return { ok: false, error: 'Attached circular PDF document not found.' };
  }
  const doc = rows[0];
  if (!doc.isPublic || doc.institutionId !== null) {
    return { ok: false, error: 'Circular attachments must be uploaded as public CMS files.' };
  }
  const isPdf =
    doc.mimeType === 'application/pdf' || doc.originalFilename.toLowerCase().endsWith('.pdf');
  if (!isPdf) {
    return { ok: false, error: 'Only PDF files can be attached to official circulars.' };
  }
  return { ok: true };
}

router.post('/cms/circulars', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res) => {
  try {
    const b = req.body || {};
    const documentId = b['documentId'] ? Number(b['documentId']) : null;
    if (documentId !== null) {
      const check = await verifyPublicCircularPdf(documentId);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
    }

    const [created] = await db
      .insert(circulars)
      .values({
        circularNumber: String(b['circularNumber'] || '').trim(),
        titleEn: String(b['titleEn'] || '').trim(),
        titleSi: String(b['titleSi'] || '').trim(),
        titleTa: String(b['titleTa'] || b['titleEn'] || '').trim(),
        summaryEn: String(b['summaryEn'] || '').trim(),
        summarySi: String(b['summarySi'] || '').trim(),
        summaryTa: String(b['summaryTa'] || b['summaryEn'] || '').trim(),
        issuedDate: String(b['issuedDate'] || new Date().toISOString().slice(0, 10)),
        category: String(b['category'] || 'Financial'),
        documentId,
        isPublished: b['isPublished'] !== false,
        publishedBy: req.dbUser!.id,
      })
      .returning();

    await recordAuditLog({
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CMS_CIRCULAR_PUBLISHED',
      entityType: 'circulars',
      entityId: created.id,
      newValues: { circularNumber: created.circularNumber, documentId },
      ipAddress: req.ip || '',
    });

    res.status(201).json({ circular: created });
  } catch (error) {
    console.error('Create circular error:', error);
    res.status(400).json({ error: 'Failed to publish circular.' });
  }
});

router.patch('/cms/circulars/:id', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid circular ID.' });
      return;
    }

    const existing = await db.select().from(circulars).where(eq(circulars.id, id)).limit(1);
    if (existing.length === 0) {
      res.status(404).json({ error: 'Circular not found.' });
      return;
    }

    const b = req.body || {};
    const documentId =
      b['documentId'] === null ? null : b['documentId'] ? Number(b['documentId']) : existing[0].documentId;

    if (documentId !== null && documentId !== existing[0].documentId) {
      const check = await verifyPublicCircularPdf(documentId);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
    }

    const [updated] = await db
      .update(circulars)
      .set({
        documentId,
        ...(typeof b['isPublished'] === 'boolean' ? { isPublished: b['isPublished'] } : {}),
      })
      .where(eq(circulars.id, id))
      .returning();

    await recordAuditLog({
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CMS_CIRCULAR_UPDATED',
      entityType: 'circulars',
      entityId: id,
      previousValues: { documentId: existing[0].documentId },
      newValues: { documentId: updated.documentId },
      ipAddress: req.ip || '',
    });

    res.json({ circular: updated });
  } catch (error) {
    console.error('Update circular error:', error);
    res.status(400).json({ error: 'Failed to update circular PDF.' });
  }
});

router.post('/cms/notices', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res) => {
  try {
    const b = req.body || {};
    const [created] = await db
      .insert(notices)
      .values({
        titleEn: String(b['titleEn'] || '').trim(),
        titleSi: String(b['titleSi'] || '').trim(),
        titleTa: String(b['titleTa'] || b['titleEn'] || '').trim(),
        bodyEn: String(b['bodyEn'] || '').trim(),
        bodySi: String(b['bodySi'] || '').trim(),
        bodyTa: String(b['bodyTa'] || b['bodyEn'] || '').trim(),
        priority: String(b['priority'] || 'normal'),
        publishedDate: String(b['publishedDate'] || new Date().toISOString().slice(0, 10)),
        expiryDate: b['expiryDate'] ? String(b['expiryDate']) : null,
        isPublished: b['isPublished'] !== false,
        publishedBy: req.dbUser!.id,
      })
      .returning();

    await recordAuditLog({
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CMS_NOTICE_PUBLISHED',
      entityType: 'notices',
      entityId: created.id,
      newValues: { titleEn: created.titleEn },
      ipAddress: req.ip || '',
    });

    res.status(201).json({ notice: created });
  } catch (error) {
    console.error('Create notice error:', error);
    res.status(400).json({ error: 'Failed to publish notice.' });
  }
});

router.delete('/cms/:type/:id', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res) => {
  try {
    const type = req.params['type'];
    const id = Number(req.params['id']);
    if (type === 'circulars') {
      await db.delete(circulars).where(eq(circulars.id, id));
    } else if (type === 'notices') {
      await db.delete(notices).where(eq(notices.id, id));
    } else if (type === 'documents') {
      await db.delete(publicDocuments).where(eq(publicDocuments.id, id));
    } else {
      res.status(400).json({ error: 'Unknown CMS entity type.' });
      return;
    }
    await recordAuditLog({
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'CMS_ITEM_DELETED',
      entityType: String(type),
      entityId: id,
      ipAddress: req.ip || '',
    });
    res.json({ ok: true });
  } catch (error) {
    console.error('Delete CMS item error:', error);
    res.status(500).json({ error: 'Failed to delete CMS item.' });
  }
});

// --- FINANCIAL YEARS, PERIODS, SETTINGS, AUDIT LOGS ---
router.get('/financial-years', requireAuth, async (_req, res) => {
  const [years, periods, activeMonthRow] = await Promise.all([
    db.select().from(financialYears).orderBy(desc(financialYears.yearCode)),
    db.select().from(submissionPeriods),
    db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.settingKey, 'active_reporting_month'))
      .limit(1),
  ]);
  const parsedMonth = Number(activeMonthRow[0]?.settingValue);
  const activeReportingMonth =
    Number.isInteger(parsedMonth) && parsedMonth >= 1 && parsedMonth <= 12 ? parsedMonth : 11;
  res.json({ financialYears: years, submissionPeriods: periods, activeReportingMonth });
});

router.post('/financial-years', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res) => {
  try {
    const b = req.body || {};
    const yearCode = String(b['yearCode'] || '').trim();
    if (!yearCode) {
      res.status(400).json({ error: 'Year code is required.' });
      return;
    }
    const [created] = await db
      .insert(financialYears)
      .values({
        yearCode,
        labelEn: String(b['labelEn'] || `Financial Year ${yearCode}`),
        labelSi: String(b['labelSi'] || `${yearCode} මූල්‍ය වර්ෂය`),
        labelTa: String(b['labelTa'] || `${yearCode} நிதியாண்டு`),
        startDate: String(b['startDate'] || `${yearCode}-01-01`),
        endDate: String(b['endDate'] || `${yearCode}-12-31`),
        isActive: Boolean(b['isActive']),
        isClosed: false,
      })
      .returning();

    await recordAuditLog({
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'FINANCIAL_YEAR_CREATED',
      entityType: 'financial_years',
      entityId: created.id,
      newValues: { yearCode },
      ipAddress: req.ip || '',
    });

    res.status(201).json({ financialYear: created });
  } catch (error) {
    console.error('Create financial year error:', error);
    res.status(400).json({ error: 'Failed to create financial year.' });
  }
});

router.get('/audit-logs', requireAuth, requireRole(['super_admin']), async (req, res) => {
  try {
    const actionFilter = typeof req.query['action'] === 'string' ? req.query['action'] : '';
    const rows = await db
      .select({
        id: auditLogs.id,
        userId: auditLogs.userId,
        userEmail: auditLogs.userEmail,
        institutionId: auditLogs.institutionId,
        institutionNameEn: institutions.nameEn,
        institutionNameSi: institutions.nameSi,
        institutionNameTa: institutions.nameTa,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        previousValues: auditLogs.previousValues,
        newValues: auditLogs.newValues,
        ipAddress: auditLogs.ipAddress,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .leftJoin(institutions, eq(auditLogs.institutionId, institutions.id))
      .where(actionFilter && actionFilter !== 'all' ? eq(auditLogs.action, actionFilter) : undefined)
      .orderBy(desc(auditLogs.createdAt))
      .limit(200);

    res.json({ auditLogs: rows });
  } catch (error) {
    console.error('Audit logs error:', error);
    res.status(500).json({ error: 'Failed to load audit logs.' });
  }
});

router.get('/settings', requireAuth, requireRole(['super_admin']), async (_req, res) => {
  const settings = await db.select().from(systemSettings);
  res.json({ settings });
});

router.patch('/settings', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res) => {
  try {
    const updates = req.body?.['settings'];
    if (!updates || typeof updates !== 'object') {
      res.status(400).json({ error: 'Invalid settings payload.' });
      return;
    }

    for (const [key, val] of Object.entries(updates)) {
      await db
        .insert(systemSettings)
        .values({
          settingKey: key,
          settingValue: String(val),
          updatedBy: req.dbUser!.id,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: systemSettings.settingKey,
          set: {
            settingValue: String(val),
            updatedBy: req.dbUser!.id,
            updatedAt: new Date(),
          },
        });
    }

    await recordAuditLog({
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      action: 'SYSTEM_SETTINGS_UPDATED',
      entityType: 'system_settings',
      entityId: 'config',
      newValues: updates,
      ipAddress: req.ip || '',
    });

    const refreshed = await db.select().from(systemSettings);
    res.json({ settings: refreshed });
  } catch (error) {
    console.error('Update settings error:', error);
    res.status(500).json({ error: 'Failed to update system settings.' });
  }
});

export default router;

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { and, count, desc, eq, inArray } from 'drizzle-orm';
import JSZip from 'jszip';
import { db } from '../db/index.ts';
import {
  advanceBAccounts,
  annualBudgetItems,
  annualBudgets,
  bankAccounts,
  bankReconciliations,
  cashReleases,
  cashRequirementItems,
  cashRequirements,
  documentAttachments,
  financialYears,
  fr66TransferItems,
  fr66Transfers,
  institutions,
  monthEndBackups,
  monthlyAccounts,
  revenueRemittances,
  submissionPeriods,
  systemSettings,
  users,
  voteAdjustments,
  voteAllocations,
  voteExpenditures,
} from '../db/schema.ts';
import { addMoney } from '../lib/financial.ts';
import { requireAuth, requireRole, type AuthRequest } from '../middleware/auth.ts';
import { createNotification, recordAuditLog } from '../services/audit.ts';

const router = Router();

const BACKUP_DIR = path.resolve(process.cwd(), 'storage', 'month_end_backups');
const PRIVATE_DOC_DIR = path.resolve(process.cwd(), 'storage', 'private_documents');

function ensureBackupDir(): void {
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }
}

function csvEscape(val: unknown): string {
  let s = val === null || val === undefined ? '' : String(val);
  // Neutralize spreadsheet formula injection unless pure negative number
  if (
    /^[=+@\t\r]/.test(s) ||
    (s.startsWith('-') && !/^-?\d+(\.\d+)?$/.test(s.trim()))
  ) {
    s = `'${s}`;
  }
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function rowsToCsv(headers: string[], rows: Array<Record<string, unknown>>): string {
  const lines: string[] = [headers.map((h) => csvEscape(h)).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => csvEscape(row[h])).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

async function getActiveReportingMonth(): Promise<number> {
  const rows = await db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.settingKey, 'active_reporting_month'))
    .limit(1);
  const val = Number(rows[0]?.settingValue);
  return Number.isInteger(val) && val >= 1 && val <= 12 ? val : 11;
}

router.get(
  '/overview',
  requireAuth,
  requireRole(['super_admin', 'financial_officer']),
  async (req: AuthRequest, res) => {
    try {
      const years = await db.select().from(financialYears).orderBy(desc(financialYears.yearCode));
      const reqFyId = req.query['financialYearId'] ? Number(req.query['financialYearId']) : null;
      const activeFy = reqFyId
        ? years.find((y) => y.id === reqFyId)
        : years.find((y) => y.isActive) || years[0];

      const activeReportingMonth = await getActiveReportingMonth();
      const monthParam = req.query['month'] ? Number(req.query['month']) : activeReportingMonth;
      const month = Number.isInteger(monthParam) && monthParam >= 1 && monthParam <= 12
        ? monthParam
        : activeReportingMonth;

      if (!activeFy) {
        res.json({
          activeReportingMonth,
          financialYear: null,
          activeYearIsClosed: false,
          month,
          previewCounts: {
            bankReconciliations: 0,
            cashRequirements: 0,
            cashReleases: 0,
            monthlyAccounts: 0,
            revenueRemittances: 0,
            advanceBAccounts: 0,
          },
          voteCarryForward: {
            voteCount: 0,
            totalRevisedLkr: '0.00',
            totalExpenditureYtdLkr: '0.00',
            totalRemainingLkr: '0.00',
          },
          submissionPeriods: [],
          backups: [],
        });
        return;
      }

      const [
        bankRecCount,
        cashReqCount,
        cashRelCount,
        monthlyAcctCount,
        revCount,
        advCount,
        periodRows,
        voteRows,
        backupRows,
      ] = await Promise.all([
        db
          .select({ value: count() })
          .from(bankReconciliations)
          .where(and(eq(bankReconciliations.financialYearId, activeFy.id), eq(bankReconciliations.month, month))),
        db
          .select({ value: count() })
          .from(cashRequirements)
          .where(and(eq(cashRequirements.financialYearId, activeFy.id), eq(cashRequirements.month, month))),
        db
          .select({ value: count() })
          .from(cashReleases)
          .where(and(eq(cashReleases.financialYearId, activeFy.id), eq(cashReleases.month, month))),
        db
          .select({ value: count() })
          .from(monthlyAccounts)
          .where(and(eq(monthlyAccounts.financialYearId, activeFy.id), eq(monthlyAccounts.month, month))),
        db
          .select({ value: count() })
          .from(revenueRemittances)
          .where(and(eq(revenueRemittances.financialYearId, activeFy.id), eq(revenueRemittances.month, month))),
        db
          .select({ value: count() })
          .from(advanceBAccounts)
          .where(and(eq(advanceBAccounts.financialYearId, activeFy.id), eq(advanceBAccounts.month, month))),
        db
          .select()
          .from(submissionPeriods)
          .where(and(eq(submissionPeriods.financialYearId, activeFy.id), eq(submissionPeriods.month, month))),
        db
          .select({
            revisedAllocation: voteAllocations.revisedAllocation,
            expenditureRecorded: voteAllocations.expenditureRecorded,
            remainingBalance: voteAllocations.remainingBalance,
          })
          .from(voteAllocations)
          .where(eq(voteAllocations.financialYearId, activeFy.id)),
        db
          .select({
            id: monthEndBackups.id,
            financialYearId: monthEndBackups.financialYearId,
            yearCode: monthEndBackups.yearCode,
            month: monthEndBackups.month,
            closingType: monthEndBackups.closingType,
            backupFilename: monthEndBackups.backupFilename,
            fileSize: monthEndBackups.fileSize,
            recordCounts: monthEndBackups.recordCounts,
            totalsSummary: monthEndBackups.totalsSummary,
            resetPerformed: monthEndBackups.resetPerformed,
            nextActiveMonth: monthEndBackups.nextActiveMonth,
            remarks: monthEndBackups.remarks,
            closedAt: monthEndBackups.closedAt,
            closedByEmail: users.email,
            closedByName: users.fullName,
          })
          .from(monthEndBackups)
          .leftJoin(users, eq(monthEndBackups.closedBy, users.id))
          .orderBy(desc(monthEndBackups.closedAt)),
      ]);

      const voteCarryForward = {
        voteCount: voteRows.length,
        totalRevisedLkr: addMoney(...voteRows.map((v) => v.revisedAllocation)),
        totalExpenditureYtdLkr: addMoney(...voteRows.map((v) => v.expenditureRecorded)),
        totalRemainingLkr: addMoney(...voteRows.map((v) => v.remainingBalance)),
      };

      res.json({
        activeReportingMonth,
        financialYear: activeFy,
        activeYearIsClosed: activeFy.isClosed,
        month,
        previewCounts: {
          bankReconciliations: bankRecCount[0]?.value ?? 0,
          cashRequirements: cashReqCount[0]?.value ?? 0,
          cashReleases: cashRelCount[0]?.value ?? 0,
          monthlyAccounts: monthlyAcctCount[0]?.value ?? 0,
          revenueRemittances: revCount[0]?.value ?? 0,
          advanceBAccounts: advCount[0]?.value ?? 0,
        },
        voteCarryForward,
        submissionPeriods: periodRows,
        backups: backupRows,
      });
    } catch (error) {
      console.error('Month-end overview error:', error);
      res.status(500).json({ error: 'Failed to load Month-End overview.' });
    }
  },
);

router.post(
  '/close',
  requireAuth,
  requireRole(['super_admin']),
  async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const b = req.body || {};
      const financialYearId = Number(b['financialYearId']);
      const month = Number(b['month']);
      const resetData = b['resetData'] !== false;
      const remarks = String(b['remarks'] || '').trim();

      if (!Number.isInteger(financialYearId) || financialYearId <= 0 || !Number.isInteger(month) || month < 1 || month > 12) {
        res.status(400).json({ error: 'Valid financial year and reporting month (1-12) are required.' });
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
      const fy = fyRows[0];
      if (fy.isClosed) {
        res.status(400).json({ error: 'Cannot execute Month-End on a closed financial year.' });
        return;
      }

      // Gather all monthly records + YTD vote allocations (which carry forward)
      const [
        allInsts,
        allBankAccts,
        recRows,
        cashReqRows,
        cashRelRows,
        monthlyAcctRows,
        revRows,
        advRows,
        voteRows,
      ] = await Promise.all([
        db.select().from(institutions),
        db.select().from(bankAccounts),
        db
          .select()
          .from(bankReconciliations)
          .where(and(eq(bankReconciliations.financialYearId, financialYearId), eq(bankReconciliations.month, month))),
        db
          .select()
          .from(cashRequirements)
          .where(and(eq(cashRequirements.financialYearId, financialYearId), eq(cashRequirements.month, month))),
        db
          .select()
          .from(cashReleases)
          .where(and(eq(cashReleases.financialYearId, financialYearId), eq(cashReleases.month, month))),
        db
          .select()
          .from(monthlyAccounts)
          .where(and(eq(monthlyAccounts.financialYearId, financialYearId), eq(monthlyAccounts.month, month))),
        db
          .select()
          .from(revenueRemittances)
          .where(and(eq(revenueRemittances.financialYearId, financialYearId), eq(revenueRemittances.month, month))),
        db
          .select()
          .from(advanceBAccounts)
          .where(and(eq(advanceBAccounts.financialYearId, financialYearId), eq(advanceBAccounts.month, month))),
        db
          .select()
          .from(voteAllocations)
          .where(eq(voteAllocations.financialYearId, financialYearId)),
      ]);

      const voteIds = voteRows.map((v) => v.id);
      const voteExpRows =
        voteIds.length > 0
          ? await db
              .select()
              .from(voteExpenditures)
              .where(inArray(voteExpenditures.voteAllocationId, voteIds))
          : [];

      const cashReqIds = cashReqRows.map((c) => c.id);
      const cashReqItemRows =
        cashReqIds.length > 0
          ? await db
              .select()
              .from(cashRequirementItems)
              .where(inArray(cashRequirementItems.cashRequirementId, cashReqIds))
          : [];

      const extraCashReleaseRows =
        cashReqIds.length > 0
          ? await db
              .select()
              .from(cashReleases)
              .where(inArray(cashReleases.cashRequirementId, cashReqIds))
          : [];

      const mergedCashReleaseMap = new Map<number, (typeof cashRelRows)[number]>();
      for (const r of [...cashRelRows, ...extraCashReleaseRows]) {
        mergedCashReleaseMap.set(r.id, r);
      }
      const allCashReleases = Array.from(mergedCashReleaseMap.values());

      const instMap = new Map(allInsts.map((i) => [i.id, i]));
      const bankMap = new Map(allBankAccts.map((ba) => [ba.id, ba]));

      // Collect referenced document attachments safely
      const docIds = new Set<number>();
      for (const r of recRows) if (r.documentId) docIds.add(r.documentId);
      for (const c of cashReqRows) if (c.documentId) docIds.add(c.documentId);
      for (const m of monthlyAcctRows) if (m.documentId) docIds.add(m.documentId);
      for (const rv of revRows) {
        if (rv.documentId) docIds.add(rv.documentId);
        if (rv.receiptDocumentId) docIds.add(rv.receiptDocumentId);
      }
      for (const ab of advRows) if (ab.documentId) docIds.add(ab.documentId);

      const docRows =
        docIds.size > 0
          ? await db
              .select()
              .from(documentAttachments)
              .where(inArray(documentAttachments.id, Array.from(docIds)))
          : [];

      const recordCounts: Record<string, number> = {
        bankReconciliations: recRows.length,
        cashRequirements: cashReqRows.length,
        cashRequirementItems: cashReqItemRows.length,
        cashReleases: allCashReleases.length,
        monthlyAccounts: monthlyAcctRows.length,
        revenueRemittances: revRows.length,
        advanceBAccounts: advRows.length,
        voteAllocationsCarriedForward: voteRows.length,
        voteExpendituresYtd: voteExpRows.length,
        attachmentsPackaged: 0,
      };

      const totalsSummary: Record<string, string | number> = {
        cashRequestedLkr: addMoney(...cashReqRows.map((c) => c.totalRequested)),
        cashReleasedLkr: addMoney(...allCashReleases.map((r) => r.releasedAmount)),
        monthlyReceiptsLkr: addMoney(...monthlyAcctRows.map((m) => m.totalReceipts)),
        monthlyExpenditureLkr: addMoney(...monthlyAcctRows.map((m) => m.totalExpenditure)),
        revenueCollectedLkr: addMoney(...revRows.map((r) => r.collectedAmount)),
        revenueRemittedLkr: addMoney(...revRows.map((r) => r.remittedAmount)),
        advanceBClosingLkr: addMoney(...advRows.map((a) => a.closingBalance)),
        voteRevisedTotalLkr: addMoney(...voteRows.map((v) => v.revisedAllocation)),
        voteExpenditureCarriedForwardLkr: addMoney(...voteRows.map((v) => v.expenditureRecorded)),
        voteRemainingCarriedForwardLkr: addMoney(...voteRows.map((v) => v.remainingBalance)),
      };

      const zip = new JSZip();

      // CSV Exports inside ZIP
      zip.file(
        '01_bank_reconciliations.csv',
        rowsToCsv(
          [
            'ID',
            'InstitutionCode',
            'InstitutionName',
            'BankAccount',
            'CashBookBalance',
            'BankStatementBalance',
            'UnpresentedCheques',
            'UnrealizedDeposits',
            'ReconciledBalance',
            'Status',
            'Version',
            'SubmittedAt',
            'ReviewedAt',
            'ReviewComments',
          ],
          recRows.map((r) => {
            const inst = instMap.get(r.institutionId);
            const ba = bankMap.get(r.bankAccountId);
            return {
              ID: r.id,
              InstitutionCode: inst?.institutionCode || r.institutionId,
              InstitutionName: inst?.nameEn || '',
              BankAccount: ba ? `${ba.bankName} (${ba.accountNumber})` : r.bankAccountId,
              CashBookBalance: r.cashBookBalance,
              BankStatementBalance: r.bankStatementBalance,
              UnpresentedCheques: r.unpresentedCheques,
              UnrealizedDeposits: r.unrealizedDeposits,
              ReconciledBalance: r.reconciledBalance,
              Status: r.status,
              Version: r.version,
              SubmittedAt: r.submittedAt ? new Date(r.submittedAt).toISOString() : '',
              ReviewedAt: r.reviewedAt ? new Date(r.reviewedAt).toISOString() : '',
              ReviewComments: r.reviewComments,
            };
          }),
        ),
      );

      zip.file(
        '02_cash_requirements.csv',
        rowsToCsv(
          ['ID', 'InstitutionCode', 'InstitutionName', 'TotalRequested', 'TotalApproved', 'TotalReleased', 'Status', 'SubmittedAt'],
          cashReqRows.map((c) => {
            const inst = instMap.get(c.institutionId);
            return {
              ID: c.id,
              InstitutionCode: inst?.institutionCode || c.institutionId,
              InstitutionName: inst?.nameEn || '',
              TotalRequested: c.totalRequested,
              TotalApproved: c.totalApproved,
              TotalReleased: c.totalReleased,
              Status: c.status,
              SubmittedAt: c.submittedAt ? new Date(c.submittedAt).toISOString() : '',
            };
          }),
        ),
      );

      zip.file(
        '02b_cash_releases.csv',
        rowsToCsv(
          ['ID', 'CashRequirementID', 'InstitutionCode', 'ReleasedAmount', 'ReleaseReference', 'ReleaseDate', 'Remarks'],
          allCashReleases.map((r) => {
            const inst = instMap.get(r.institutionId);
            return {
              ID: r.id,
              CashRequirementID: r.cashRequirementId,
              InstitutionCode: inst?.institutionCode || r.institutionId,
              ReleasedAmount: r.releasedAmount,
              ReleaseReference: r.referenceNumber,
              ReleaseDate: r.releaseDate,
              Remarks: r.remarks,
            };
          }),
        ),
      );

      zip.file(
        '03_monthly_accounts.csv',
        rowsToCsv(
          [
            'ID',
            'InstitutionCode',
            'InstitutionName',
            'SummaryType',
            'TotalReceipts',
            'TotalExpenditure',
            'ClosingBalance',
            'Status',
            'Version',
            'RevisionRequestStatus',
            'RevisionRequestReason',
            'SubmittedAt',
            'ReviewedAt',
            'ReviewComments',
          ],
          monthlyAcctRows.map((m) => {
            const inst = instMap.get(m.institutionId);
            return {
              ID: m.id,
              InstitutionCode: inst?.institutionCode || m.institutionId,
              InstitutionName: inst?.nameEn || '',
              SummaryType: m.accountSummaryType,
              TotalReceipts: m.totalReceipts,
              TotalExpenditure: m.totalExpenditure,
              ClosingBalance: m.closingBalance,
              Status: m.status,
              Version: m.version,
              RevisionRequestStatus: m.revisionRequestStatus,
              RevisionRequestReason: m.revisionRequestReason,
              SubmittedAt: m.submittedAt ? new Date(m.submittedAt).toISOString() : '',
              ReviewedAt: m.reviewedAt ? new Date(m.reviewedAt).toISOString() : '',
              ReviewComments: m.reviewComments,
            };
          }),
        ),
      );

      zip.file(
        '04_revenue_remittances.csv',
        rowsToCsv(
          [
            'ID',
            'InstitutionCode',
            'InstitutionName',
            'RevenueCode',
            'CollectedAmount',
            'RemittedAmount',
            'PendingBalance',
            'TreasuryReceiptNumber',
            'HeadOfficeReceiptNumber',
            'Status',
            'SubmittedAt',
          ],
          revRows.map((rv) => {
            const inst = instMap.get(rv.institutionId);
            return {
              ID: rv.id,
              InstitutionCode: inst?.institutionCode || rv.institutionId,
              InstitutionName: inst?.nameEn || '',
              RevenueCode: rv.revenueCode,
              CollectedAmount: rv.collectedAmount,
              RemittedAmount: rv.remittedAmount,
              PendingBalance: rv.pendingBalance,
              TreasuryReceiptNumber: rv.treasuryReceiptNumber,
              HeadOfficeReceiptNumber: rv.headOfficeReceiptNumber,
              Status: rv.status,
              SubmittedAt: rv.submittedAt ? new Date(rv.submittedAt).toISOString() : '',
            };
          }),
        ),
      );

      zip.file(
        '05_advance_b_accounts.csv',
        rowsToCsv(
          [
            'ID',
            'InstitutionCode',
            'InstitutionName',
            'AdvanceAccountCode',
            'AuthorizedDebitLimit',
            'OpeningBalance',
            'MonthlyDebits',
            'MonthlyCredits',
            'ClosingBalance',
            'ActiveBorrowersCount',
            'OverdueRecoveriesAmount',
            'Status',
            'SubmittedAt',
          ],
          advRows.map((ab) => {
            const inst = instMap.get(ab.institutionId);
            return {
              ID: ab.id,
              InstitutionCode: inst?.institutionCode || ab.institutionId,
              InstitutionName: inst?.nameEn || '',
              AdvanceAccountCode: ab.advanceAccountCode,
              AuthorizedDebitLimit: ab.authorizedDebitLimit,
              OpeningBalance: ab.openingBalance,
              MonthlyDebits: ab.monthlyDebits,
              MonthlyCredits: ab.monthlyCredits,
              ClosingBalance: ab.closingBalance,
              ActiveBorrowersCount: ab.activeBorrowersCount,
              OverdueRecoveriesAmount: ab.overdueRecoveriesAmount,
              Status: ab.status,
              SubmittedAt: ab.submittedAt ? new Date(ab.submittedAt).toISOString() : '',
            };
          }),
        ),
      );

      zip.file(
        '06_vote_allocations_ytd_carry_forward.csv',
        rowsToCsv(
          [
            'ID',
            'InstitutionCode',
            'InstitutionName',
            'VoteNumber',
            'ExpenditureCode',
            'Description',
            'OriginalAllocation',
            'AdditionalAllocation',
            'RevisedAllocation',
            'AmountReleased',
            'ExpenditureRecordedYTD_CarriedForward',
            'RemainingBalance',
          ],
          voteRows.map((v) => {
            const inst = instMap.get(v.institutionId);
            return {
              ID: v.id,
              InstitutionCode: inst?.institutionCode || v.institutionId,
              InstitutionName: inst?.nameEn || '',
              VoteNumber: v.voteNumber,
              ExpenditureCode: v.expenditureCode,
              Description: v.voteDescriptionEn,
              OriginalAllocation: v.originalAllocation,
              AdditionalAllocation: v.additionalAllocation,
              RevisedAllocation: v.revisedAllocation,
              AmountReleased: v.amountReleased,
              ExpenditureRecordedYTD_CarriedForward: v.expenditureRecorded,
              RemainingBalance: v.remainingBalance,
            };
          }),
        ),
      );

      zip.file(
        '06b_vote_expenditures_ytd.csv',
        rowsToCsv(
          ['ID', 'VoteAllocationID', 'InstitutionCode', 'Month', 'Amount', 'VoucherNumber', 'Description', 'RecordedAt'],
          voteExpRows.map((ve) => {
            const inst = instMap.get(ve.institutionId);
            return {
              ID: ve.id,
              VoteAllocationID: ve.voteAllocationId,
              InstitutionCode: inst?.institutionCode || ve.institutionId,
              Month: ve.month,
              Amount: ve.amount,
              VoucherNumber: ve.voucherNumber,
              Description: ve.description,
              RecordedAt: ve.recordedAt ? new Date(ve.recordedAt).toISOString() : '',
            };
          }),
        ),
      );

      // Raw JSON payloads for lossless archival restore/auditing
      zip.file(
        'json/monthly_snapshot.json',
        JSON.stringify(
          {
            financialYear: fy,
            month,
            voteYtdCarriedForward: true,
            bankReconciliations: recRows,
            cashRequirements: cashReqRows,
            cashRequirementItems: cashReqItemRows,
            cashReleases: allCashReleases,
            monthlyAccounts: monthlyAcctRows,
            revenueRemittances: revRows,
            advanceBAccounts: advRows,
            voteAllocationsYtd: voteRows,
            voteExpendituresYtd: voteExpRows,
          },
          null,
          2,
        ),
      );

      // Include available uploaded document attachments
      let packagedDocs = 0;
      for (const doc of docRows) {
        const docPath = path.resolve(PRIVATE_DOC_DIR, doc.storedFilename);
        if (docPath.startsWith(PRIVATE_DOC_DIR + path.sep) && fs.existsSync(docPath)) {
          const buf = fs.readFileSync(docPath);
          const safeName = doc.originalFilename.replace(/[^\w.\-() ]+/g, '_');
          zip.file(`attachments/${doc.id}_${safeName}`, buf);
          packagedDocs += 1;
        }
      }
      recordCounts['attachmentsPackaged'] = packagedDocs;

      const closedAt = new Date();
      zip.file(
        'manifest.json',
        JSON.stringify(
          {
            system: 'Uva Provincial Financial Management System (UPFMS)',
            closingType: 'month_end',
            financialYearCode: fy.yearCode,
            financialYearId,
            month,
            voteYtdCarriedForward: true,
            closedBy: user.email,
            closedAt: closedAt.toISOString(),
            resetPerformed: resetData,
            remarks,
            recordCounts,
            totalsSummary,
          },
          null,
          2,
        ),
      );

      const zipBuffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });

      ensureBackupDir();
      const storedFilename = `${crypto.randomUUID()}.zip`;
      const destPath = path.resolve(BACKUP_DIR, storedFilename);
      if (!destPath.startsWith(BACKUP_DIR + path.sep)) {
        res.status(500).json({ error: 'Invalid backup destination path.' });
        return;
      }
      fs.writeFileSync(destPath, zipBuffer);

      const dateStamp = closedAt.toISOString().slice(0, 10);
      const backupFilename = `UPFMS_MonthEnd_FY${fy.yearCode}_M${String(month).padStart(2, '0')}_${dateStamp}.zip`;
      const nextActiveMonth = resetData ? (month === 12 ? 1 : month + 1) : month;

      const backupRecord = await db.transaction(async (tx) => {
        const [insertedBackup] = await tx
          .insert(monthEndBackups)
          .values({
            financialYearId,
            yearCode: fy.yearCode,
            month,
            closingType: 'month_end',
            backupFilename,
            storedFilename,
            fileSize: zipBuffer.length,
            recordCounts,
            totalsSummary,
            resetPerformed: resetData,
            nextActiveMonth,
            remarks,
            closedBy: user.id,
            closedAt,
          })
          .returning();

        if (resetData) {
          if (cashReqIds.length > 0) {
            await tx.delete(cashReleases).where(inArray(cashReleases.cashRequirementId, cashReqIds));
            await tx
              .delete(cashRequirementItems)
              .where(inArray(cashRequirementItems.cashRequirementId, cashReqIds));
          }
          await tx
            .delete(cashReleases)
            .where(and(eq(cashReleases.financialYearId, financialYearId), eq(cashReleases.month, month)));
          await tx
            .delete(cashRequirements)
            .where(and(eq(cashRequirements.financialYearId, financialYearId), eq(cashRequirements.month, month)));
          await tx
            .delete(bankReconciliations)
            .where(and(eq(bankReconciliations.financialYearId, financialYearId), eq(bankReconciliations.month, month)));
          await tx
            .delete(monthlyAccounts)
            .where(and(eq(monthlyAccounts.financialYearId, financialYearId), eq(monthlyAccounts.month, month)));
          await tx
            .delete(revenueRemittances)
            .where(and(eq(revenueRemittances.financialYearId, financialYearId), eq(revenueRemittances.month, month)));
          await tx
            .delete(advanceBAccounts)
            .where(and(eq(advanceBAccounts.financialYearId, financialYearId), eq(advanceBAccounts.month, month)));

          await tx
            .update(submissionPeriods)
            .set({ isOpen: false })
            .where(and(eq(submissionPeriods.financialYearId, financialYearId), eq(submissionPeriods.month, month)));

          await tx
            .insert(systemSettings)
            .values({
              settingKey: 'active_reporting_month',
              settingValue: String(nextActiveMonth),
              description: 'Current active monthly reporting cycle after Month-End close.',
              updatedBy: user.id,
              updatedAt: closedAt,
            })
            .onConflictDoUpdate({
              target: systemSettings.settingKey,
              set: {
                settingValue: String(nextActiveMonth),
                updatedBy: user.id,
                updatedAt: closedAt,
              },
            });
        }

        return insertedBackup;
      });

      await recordAuditLog({
        userId: user.id,
        userEmail: user.email,
        action: resetData ? 'MONTH_END_CLOSED_AND_RESET' : 'MONTH_END_BACKUP_CREATED',
        entityType: 'month_end_backups',
        entityId: backupRecord.id,
        newValues: {
          financialYearId,
          yearCode: fy.yearCode,
          month,
          nextActiveMonth,
          backupFilename,
          fileSize: zipBuffer.length,
          recordCounts,
          resetPerformed: resetData,
        },
        ipAddress: req.ip || '',
      });

      if (resetData) {
        const activeInsts = await db
          .select({ id: institutions.id })
          .from(institutions)
          .where(eq(institutions.status, 'active'));
        await Promise.all(
          activeInsts.map((inst) =>
            createNotification({
              recipientInstitutionId: inst.id,
              type: 'month_end_closed',
              titleEn: `Month ${month} Closed & New Reporting Month Opened`,
              titleSi: `${month} මාසය අවසන් (Month-End) කර නව මාසය ආරම්භ කරන ලදී`,
              titleTa: `${month} ஆம் மாதம் முடிக்கப்பட்டு புதிய அறிக்கை மாதம் திறக்கப்பட்டது`,
              messageEn: `Month ${month} (${fy.yearCode}) monthly records were archived and reset. Cumulative vote expenditure to date has been carried forward into Month ${nextActiveMonth}.`,
              messageSi: `${fy.yearCode} වර්ෂයේ ${month} මාසයේ තොරතුරු බැකප් කර රීසෙට් කරන ලදී. වැය ශීර්ෂවල මේ දක්වා වියදම (YTD) ${nextActiveMonth} මාසය වෙත ඉදිරියට ගෙන ගොස් ඇත.`,
              messageTa: `${fy.yearCode} ஆம் ஆண்டின் ${month} ஆம் மாதத் தரவுகள் காப்புப் பிரதி எடுக்கப்பட்டு மீட்டமைக்கப்பட்டன. வாக்குச் செலவினங்கள் ${nextActiveMonth} ஆம் மாதத்திற்கு முன்னெடுக்கப்பட்டுள்ளன.`,
              linkModule: 'dashboard',
            }),
          ),
        );
      }

      res.status(201).json({
        backup: {
          ...backupRecord,
          closedByEmail: user.email,
          closedByName: user.fullName,
        },
        nextActiveMonth,
      });
    } catch (error) {
      console.error('Month-end execution error:', error);
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to execute Month-End backup and reset.',
      });
    }
  },
);

router.get(
  '/backups/:id/download',
  requireAuth,
  requireRole(['super_admin', 'financial_officer']),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid backup ID.' });
        return;
      }

      const rows = await db
        .select()
        .from(monthEndBackups)
        .where(eq(monthEndBackups.id, id))
        .limit(1);

      if (rows.length === 0) {
        res.status(404).json({ error: 'Backup record not found.' });
        return;
      }

      const backup = rows[0];
      const resolvedPath = path.resolve(BACKUP_DIR, backup.storedFilename);
      if (!resolvedPath.startsWith(BACKUP_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
        res.status(404).json({ error: 'Backup ZIP file is unavailable on disk.' });
        return;
      }

      await recordAuditLog({
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'MONTH_END_BACKUP_DOWNLOADED',
        entityType: 'month_end_backups',
        entityId: backup.id,
        newValues: { backupFilename: backup.backupFilename },
        ipAddress: req.ip || '',
      });

      const safeFilename = backup.backupFilename.replace(/[^\w.\-()]+/g, '_');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
      res.setHeader('Content-Type', 'application/zip');
      res.sendFile(resolvedPath);
    } catch (error) {
      console.error('Download month-end backup error:', error);
      res.status(500).json({ error: 'Failed to download Month-End backup ZIP.' });
    }
  },
);

router.post(
  '/year-end-close',
  requireAuth,
  requireRole(['super_admin']),
  async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const b = req.body || {};
      const financialYearId = Number(b['financialYearId']);
      const remarks = String(b['remarks'] || '').trim();
      let nextYearCode = String(b['nextYearCode'] || '').trim();

      if (!Number.isInteger(financialYearId) || financialYearId <= 0) {
        res.status(400).json({ error: 'Valid financial year ID is required for Year-End closing.' });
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
      const fy = fyRows[0];
      if (fy.isClosed) {
        res.status(400).json({ error: `Financial Year ${fy.yearCode} is already closed.` });
        return;
      }

      if (!nextYearCode) {
        if (/^\d{4}$/.test(fy.yearCode)) {
          nextYearCode = String(Number(fy.yearCode) + 1);
        } else {
          nextYearCode = `${fy.yearCode}-NEXT`;
        }
      }
      if (nextYearCode.length < 2 || nextYearCode.length > 20 || nextYearCode === fy.yearCode) {
        res.status(400).json({ error: 'Provide a valid distinct next financial year code (e.g. 2027).' });
        return;
      }

      // Gather FULL Financial Year dataset across every UPFMS module
      const [
        allInsts,
        allBankAccts,
        budgetRows,
        voteRows,
        fr66Rows,
        recRows,
        cashReqRows,
        cashRelByFyRows,
        monthlyAcctRows,
        revRows,
        advRows,
      ] = await Promise.all([
        db.select().from(institutions),
        db.select().from(bankAccounts),
        db.select().from(annualBudgets).where(eq(annualBudgets.financialYearId, financialYearId)),
        db.select().from(voteAllocations).where(eq(voteAllocations.financialYearId, financialYearId)),
        db.select().from(fr66Transfers).where(eq(fr66Transfers.financialYearId, financialYearId)),
        db.select().from(bankReconciliations).where(eq(bankReconciliations.financialYearId, financialYearId)),
        db.select().from(cashRequirements).where(eq(cashRequirements.financialYearId, financialYearId)),
        db.select().from(cashReleases).where(eq(cashReleases.financialYearId, financialYearId)),
        db.select().from(monthlyAccounts).where(eq(monthlyAccounts.financialYearId, financialYearId)),
        db.select().from(revenueRemittances).where(eq(revenueRemittances.financialYearId, financialYearId)),
        db.select().from(advanceBAccounts).where(eq(advanceBAccounts.financialYearId, financialYearId)),
      ]);

      const budgetIds = budgetRows.map((x) => x.id);
      const voteIds = voteRows.map((x) => x.id);
      const fr66Ids = fr66Rows.map((x) => x.id);
      const cashReqIds = cashReqRows.map((x) => x.id);

      const [budgetItemRows, voteAdjRows, voteExpRows, fr66ItemRows, cashReqItemRows, extraCashRelRows] =
        await Promise.all([
          budgetIds.length > 0
            ? db.select().from(annualBudgetItems).where(inArray(annualBudgetItems.annualBudgetId, budgetIds))
            : Promise.resolve([]),
          voteIds.length > 0
            ? db.select().from(voteAdjustments).where(inArray(voteAdjustments.voteAllocationId, voteIds))
            : Promise.resolve([]),
          voteIds.length > 0
            ? db.select().from(voteExpenditures).where(inArray(voteExpenditures.voteAllocationId, voteIds))
            : Promise.resolve([]),
          fr66Ids.length > 0
            ? db.select().from(fr66TransferItems).where(inArray(fr66TransferItems.fr66TransferId, fr66Ids))
            : Promise.resolve([]),
          cashReqIds.length > 0
            ? db.select().from(cashRequirementItems).where(inArray(cashRequirementItems.cashRequirementId, cashReqIds))
            : Promise.resolve([]),
          cashReqIds.length > 0
            ? db.select().from(cashReleases).where(inArray(cashReleases.cashRequirementId, cashReqIds))
            : Promise.resolve([]),
        ]);

      const mergedCashReleaseMap = new Map<number, (typeof cashRelByFyRows)[number]>();
      for (const r of [...cashRelByFyRows, ...extraCashRelRows]) {
        mergedCashReleaseMap.set(r.id, r);
      }
      const allCashReleases = Array.from(mergedCashReleaseMap.values());

      const instMap = new Map(allInsts.map((i) => [i.id, i]));
      const bankMap = new Map(allBankAccts.map((ba) => [ba.id, ba]));

      // Package all referenced documents
      const docIds = new Set<number>();
      for (const bRow of budgetRows) if (bRow.documentId) docIds.add(bRow.documentId);
      for (const fRow of fr66Rows) {
        if (fRow.fr66DocumentId) docIds.add(fRow.fr66DocumentId);
        if (fRow.supportingDocumentId) docIds.add(fRow.supportingDocumentId);
      }
      for (const r of recRows) if (r.documentId) docIds.add(r.documentId);
      for (const c of cashReqRows) if (c.documentId) docIds.add(c.documentId);
      for (const m of monthlyAcctRows) if (m.documentId) docIds.add(m.documentId);
      for (const rv of revRows) {
        if (rv.documentId) docIds.add(rv.documentId);
        if (rv.receiptDocumentId) docIds.add(rv.receiptDocumentId);
      }
      for (const ab of advRows) if (ab.documentId) docIds.add(ab.documentId);

      const docRows =
        docIds.size > 0
          ? await db.select().from(documentAttachments).where(inArray(documentAttachments.id, Array.from(docIds)))
          : [];

      const recordCounts: Record<string, number> = {
        annualBudgets: budgetRows.length,
        annualBudgetItems: budgetItemRows.length,
        voteAllocations: voteRows.length,
        voteAdjustments: voteAdjRows.length,
        voteExpenditures: voteExpRows.length,
        fr66Transfers: fr66Rows.length,
        bankReconciliations: recRows.length,
        cashRequirements: cashReqRows.length,
        cashReleases: allCashReleases.length,
        monthlyAccounts: monthlyAcctRows.length,
        revenueRemittances: revRows.length,
        advanceBAccounts: advRows.length,
        attachmentsPackaged: 0,
      };

      const totalsSummary: Record<string, string | number> = {
        annualBudgetApprovedLkr: addMoney(...budgetRows.map((x) => x.totalApprovedAllocation)),
        voteRevisedTotalLkr: addMoney(...voteRows.map((x) => x.revisedAllocation)),
        voteTotalExpenditureLkr: addMoney(...voteRows.map((x) => x.expenditureRecorded)),
        voteUnspentBalanceLkr: addMoney(...voteRows.map((x) => x.remainingBalance)),
        cashRequestedLkr: addMoney(...cashReqRows.map((c) => c.totalRequested)),
        cashReleasedLkr: addMoney(...allCashReleases.map((r) => r.releasedAmount)),
        monthlyReceiptsLkr: addMoney(...monthlyAcctRows.map((m) => m.totalReceipts)),
        monthlyExpenditureLkr: addMoney(...monthlyAcctRows.map((m) => m.totalExpenditure)),
        revenueRemittedLkr: addMoney(...revRows.map((r) => r.remittedAmount)),
        advanceBClosingLkr: addMoney(...advRows.map((a) => a.closingBalance)),
      };

      const zip = new JSZip();

      zip.file(
        '01_annual_budgets.csv',
        rowsToCsv(
          ['ID', 'InstitutionCode', 'InstitutionName', 'TotalPrevious', 'TotalProposed', 'TotalApproved', 'Status', 'SubmittedAt'],
          budgetRows.map((x) => {
            const inst = instMap.get(x.institutionId);
            return {
              ID: x.id,
              InstitutionCode: inst?.institutionCode || x.institutionId,
              InstitutionName: inst?.nameEn || '',
              TotalPrevious: x.totalPreviousAllocation,
              TotalProposed: x.totalProposedAllocation,
              TotalApproved: x.totalApprovedAllocation,
              Status: x.status,
              SubmittedAt: x.submittedAt ? new Date(x.submittedAt).toISOString() : '',
            };
          }),
        ),
      );

      zip.file(
        '01b_annual_budget_items.csv',
        rowsToCsv(
          ['ID', 'AnnualBudgetID', 'VoteNumber', 'Category', 'ExpenditureCode', 'Description', 'PreviousYear', 'Proposed', 'Approved'],
          budgetItemRows.map((x) => ({
            ID: x.id,
            AnnualBudgetID: x.annualBudgetId,
            VoteNumber: x.voteNumber,
            Category: x.expenditureCategory,
            ExpenditureCode: x.expenditureCode,
            Description: x.descriptionEn,
            PreviousYear: x.previousYearAllocation,
            Proposed: x.proposedAllocation,
            Approved: x.approvedAllocation,
          })),
        ),
      );

      zip.file(
        '02_vote_allocations_final.csv',
        rowsToCsv(
          [
            'ID',
            'InstitutionCode',
            'InstitutionName',
            'VoteNumber',
            'ExpenditureCode',
            'Description',
            'OriginalAllocation',
            'AdditionalAllocation',
            'RevisedAllocation',
            'AmountReleased',
            'FinalExpenditure',
            'UnspentRemainingBalance',
          ],
          voteRows.map((v) => {
            const inst = instMap.get(v.institutionId);
            return {
              ID: v.id,
              InstitutionCode: inst?.institutionCode || v.institutionId,
              InstitutionName: inst?.nameEn || '',
              VoteNumber: v.voteNumber,
              ExpenditureCode: v.expenditureCode,
              Description: v.voteDescriptionEn,
              OriginalAllocation: v.originalAllocation,
              AdditionalAllocation: v.additionalAllocation,
              RevisedAllocation: v.revisedAllocation,
              AmountReleased: v.amountReleased,
              FinalExpenditure: v.expenditureRecorded,
              UnspentRemainingBalance: v.remainingBalance,
            };
          }),
        ),
      );

      zip.file(
        '02b_vote_adjustments.csv',
        rowsToCsv(
          ['ID', 'VoteAllocationID', 'Type', 'Amount', 'ReferenceNumber', 'Reason', 'CreatedAt'],
          voteAdjRows.map((a) => ({
            ID: a.id,
            VoteAllocationID: a.voteAllocationId,
            Type: a.adjustmentType,
            Amount: a.amount,
            ReferenceNumber: a.referenceNumber,
            Reason: a.reason,
            CreatedAt: a.createdAt ? new Date(a.createdAt).toISOString() : '',
          })),
        ),
      );

      zip.file(
        '02c_vote_expenditures.csv',
        rowsToCsv(
          ['ID', 'VoteAllocationID', 'InstitutionCode', 'Month', 'Amount', 'VoucherNumber', 'Description', 'RecordedAt'],
          voteExpRows.map((ve) => {
            const inst = instMap.get(ve.institutionId);
            return {
              ID: ve.id,
              VoteAllocationID: ve.voteAllocationId,
              InstitutionCode: inst?.institutionCode || ve.institutionId,
              Month: ve.month,
              Amount: ve.amount,
              VoucherNumber: ve.voucherNumber,
              Description: ve.description,
              RecordedAt: ve.recordedAt ? new Date(ve.recordedAt).toISOString() : '',
            };
          }),
        ),
      );

      zip.file(
        '03_fr66_transfers.csv',
        rowsToCsv(
          ['ID', 'RequestNumber', 'InstitutionCode', 'TransferMode', 'TotalTransferAmount', 'Status', 'Justification', 'FeasibilityComments', 'FinalReviewComments'],
          fr66Rows.map((f) => {
            const inst = instMap.get(f.institutionId);
            return {
              ID: f.id,
              RequestNumber: f.requestNumber,
              InstitutionCode: inst?.institutionCode || f.institutionId,
              TransferMode: f.transferMode,
              TotalTransferAmount: f.totalTransferAmount,
              Status: f.status,
              Justification: f.justification,
              FeasibilityComments: f.feasibilityComments,
              FinalReviewComments: f.finalReviewComments,
            };
          }),
        ),
      );

      zip.file(
        '04_bank_reconciliations.csv',
        rowsToCsv(
          ['ID', 'Month', 'InstitutionCode', 'BankAccount', 'CashBookBalance', 'BankStatementBalance', 'ReconciledBalance', 'Status', 'SubmittedAt'],
          recRows.map((r) => {
            const inst = instMap.get(r.institutionId);
            const ba = bankMap.get(r.bankAccountId);
            return {
              ID: r.id,
              Month: r.month,
              InstitutionCode: inst?.institutionCode || r.institutionId,
              BankAccount: ba ? `${ba.bankName} (${ba.accountNumber})` : r.bankAccountId,
              CashBookBalance: r.cashBookBalance,
              BankStatementBalance: r.bankStatementBalance,
              ReconciledBalance: r.reconciledBalance,
              Status: r.status,
              SubmittedAt: r.submittedAt ? new Date(r.submittedAt).toISOString() : '',
            };
          }),
        ),
      );

      zip.file(
        '05_cash_requirements.csv',
        rowsToCsv(
          ['ID', 'Month', 'InstitutionCode', 'TotalRequested', 'TotalApproved', 'TotalReleased', 'Status'],
          cashReqRows.map((c) => {
            const inst = instMap.get(c.institutionId);
            return {
              ID: c.id,
              Month: c.month,
              InstitutionCode: inst?.institutionCode || c.institutionId,
              TotalRequested: c.totalRequested,
              TotalApproved: c.totalApproved,
              TotalReleased: c.totalReleased,
              Status: c.status,
            };
          }),
        ),
      );

      zip.file(
        '05b_cash_releases.csv',
        rowsToCsv(
          ['ID', 'Month', 'CashRequirementID', 'InstitutionCode', 'ReleasedAmount', 'ReferenceNumber', 'ReleaseDate'],
          allCashReleases.map((r) => {
            const inst = instMap.get(r.institutionId);
            return {
              ID: r.id,
              Month: r.month,
              CashRequirementID: r.cashRequirementId,
              InstitutionCode: inst?.institutionCode || r.institutionId,
              ReleasedAmount: r.releasedAmount,
              ReferenceNumber: r.referenceNumber,
              ReleaseDate: r.releaseDate,
            };
          }),
        ),
      );

      zip.file(
        '06_monthly_accounts.csv',
        rowsToCsv(
          ['ID', 'Month', 'InstitutionCode', 'SummaryType', 'TotalReceipts', 'TotalExpenditure', 'ClosingBalance', 'Status', 'SubmittedAt'],
          monthlyAcctRows.map((m) => {
            const inst = instMap.get(m.institutionId);
            return {
              ID: m.id,
              Month: m.month,
              InstitutionCode: inst?.institutionCode || m.institutionId,
              SummaryType: m.accountSummaryType,
              TotalReceipts: m.totalReceipts,
              TotalExpenditure: m.totalExpenditure,
              ClosingBalance: m.closingBalance,
              Status: m.status,
              SubmittedAt: m.submittedAt ? new Date(m.submittedAt).toISOString() : '',
            };
          }),
        ),
      );

      zip.file(
        '07_revenue_remittances.csv',
        rowsToCsv(
          ['ID', 'Month', 'InstitutionCode', 'RevenueCode', 'CollectedAmount', 'RemittedAmount', 'PendingBalance', 'HeadOfficeReceiptNumber', 'Status'],
          revRows.map((rv) => {
            const inst = instMap.get(rv.institutionId);
            return {
              ID: rv.id,
              Month: rv.month,
              InstitutionCode: inst?.institutionCode || rv.institutionId,
              RevenueCode: rv.revenueCode,
              CollectedAmount: rv.collectedAmount,
              RemittedAmount: rv.remittedAmount,
              PendingBalance: rv.pendingBalance,
              HeadOfficeReceiptNumber: rv.headOfficeReceiptNumber,
              Status: rv.status,
            };
          }),
        ),
      );

      zip.file(
        '08_advance_b_accounts.csv',
        rowsToCsv(
          ['ID', 'Month', 'InstitutionCode', 'AdvanceAccountCode', 'OpeningBalance', 'MonthlyDebits', 'MonthlyCredits', 'ClosingBalance', 'Status'],
          advRows.map((ab) => {
            const inst = instMap.get(ab.institutionId);
            return {
              ID: ab.id,
              Month: ab.month,
              InstitutionCode: inst?.institutionCode || ab.institutionId,
              AdvanceAccountCode: ab.advanceAccountCode,
              OpeningBalance: ab.openingBalance,
              MonthlyDebits: ab.monthlyDebits,
              MonthlyCredits: ab.monthlyCredits,
              ClosingBalance: ab.closingBalance,
              Status: ab.status,
            };
          }),
        ),
      );

      zip.file(
        'json/full_year_snapshot.json',
        JSON.stringify(
          {
            closedFinancialYear: fy,
            openedNextFinancialYearCode: nextYearCode,
            annualBudgets: budgetRows,
            annualBudgetItems: budgetItemRows,
            voteAllocations: voteRows,
            voteAdjustments: voteAdjRows,
            voteExpenditures: voteExpRows,
            fr66Transfers: fr66Rows,
            fr66TransferItems: fr66ItemRows,
            bankReconciliations: recRows,
            cashRequirements: cashReqRows,
            cashRequirementItems: cashReqItemRows,
            cashReleases: allCashReleases,
            monthlyAccounts: monthlyAcctRows,
            revenueRemittances: revRows,
            advanceBAccounts: advRows,
          },
          null,
          2,
        ),
      );

      let packagedDocs = 0;
      for (const doc of docRows) {
        const docPath = path.resolve(PRIVATE_DOC_DIR, doc.storedFilename);
        if (docPath.startsWith(PRIVATE_DOC_DIR + path.sep) && fs.existsSync(docPath)) {
          const buf = fs.readFileSync(docPath);
          const safeName = doc.originalFilename.replace(/[^\w.\-() ]+/g, '_');
          zip.file(`attachments/${doc.id}_${safeName}`, buf);
          packagedDocs += 1;
        }
      }
      recordCounts['attachmentsPackaged'] = packagedDocs;

      const closedAt = new Date();
      zip.file(
        'manifest.json',
        JSON.stringify(
          {
            system: 'Uva Provincial Financial Management System (UPFMS)',
            closingType: 'year_end',
            closedFinancialYearCode: fy.yearCode,
            closedFinancialYearId: financialYearId,
            openedNextFinancialYearCode: nextYearCode,
            closedBy: user.email,
            closedAt: closedAt.toISOString(),
            remarks,
            recordCounts,
            totalsSummary,
          },
          null,
          2,
        ),
      );

      const zipBuffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });

      ensureBackupDir();
      const storedFilename = `${crypto.randomUUID()}.zip`;
      const destPath = path.resolve(BACKUP_DIR, storedFilename);
      if (!destPath.startsWith(BACKUP_DIR + path.sep)) {
        res.status(500).json({ error: 'Invalid backup destination path.' });
        return;
      }
      fs.writeFileSync(destPath, zipBuffer);

      const dateStamp = closedAt.toISOString().slice(0, 10);
      const backupFilename = `UPFMS_YearEnd_FY${fy.yearCode}_${dateStamp}.zip`;

      const txResult = await db.transaction(async (tx) => {
        const [insertedBackup] = await tx
          .insert(monthEndBackups)
          .values({
            financialYearId,
            yearCode: fy.yearCode,
            month: 12,
            closingType: 'year_end',
            backupFilename,
            storedFilename,
            fileSize: zipBuffer.length,
            recordCounts,
            totalsSummary,
            resetPerformed: true,
            nextActiveMonth: 1,
            remarks: remarks || `Year-End closed FY ${fy.yearCode} and opened FY ${nextYearCode}`,
            closedBy: user.id,
            closedAt,
          })
          .returning();

        // Close current financial year & its submission periods (preserving archived read-only history)
        await tx
          .update(financialYears)
          .set({ isActive: false, isClosed: true })
          .where(eq(financialYears.id, financialYearId));

        await tx
          .update(submissionPeriods)
          .set({ isOpen: false })
          .where(eq(submissionPeriods.financialYearId, financialYearId));

        // Deactivate any other active FYs before activating the next year
        await tx.update(financialYears).set({ isActive: false });

        const existingNext = await tx
          .select()
          .from(financialYears)
          .where(eq(financialYears.yearCode, nextYearCode))
          .limit(1);

        let nextFy;
        if (existingNext.length > 0) {
          if (existingNext[0].isClosed) {
            throw new Error(`Financial Year ${nextYearCode} is already closed and cannot be reopened.`);
          }
          const [activated] = await tx
            .update(financialYears)
            .set({ isActive: true, isClosed: false })
            .where(eq(financialYears.id, existingNext[0].id))
            .returning();
          nextFy = activated;
        } else {
          const numericYear = /^\d{4}$/.test(nextYearCode) ? Number(nextYearCode) : new Date().getFullYear() + 1;
          const [createdFy] = await tx
            .insert(financialYears)
            .values({
              yearCode: nextYearCode,
              labelEn: `Financial Year ${nextYearCode}`,
              labelSi: `${nextYearCode} මූල්‍ය වර්ෂය`,
              labelTa: `${nextYearCode} நிதியாண்டு`,
              startDate: `${numericYear}-01-01`,
              endDate: `${numericYear}-12-31`,
              isActive: true,
              isClosed: false,
            })
            .returning();
          nextFy = createdFy;
        }

        await tx
          .insert(systemSettings)
          .values({
            settingKey: 'active_reporting_month',
            settingValue: '1',
            description: `Reset to Month 1 upon Year-End closing of FY ${fy.yearCode}.`,
            updatedBy: user.id,
            updatedAt: closedAt,
          })
          .onConflictDoUpdate({
            target: systemSettings.settingKey,
            set: {
              settingValue: '1',
              updatedBy: user.id,
              updatedAt: closedAt,
            },
          });

        return { insertedBackup, nextFy };
      });

      await recordAuditLog({
        userId: user.id,
        userEmail: user.email,
        action: 'YEAR_END_CLOSED_AND_NEW_YEAR_OPENED',
        entityType: 'financial_years',
        entityId: financialYearId,
        newValues: {
          closedYearCode: fy.yearCode,
          openedNextYearCode: txResult.nextFy.yearCode,
          openedNextYearId: txResult.nextFy.id,
          backupFilename,
          fileSize: zipBuffer.length,
          recordCounts,
        },
        ipAddress: req.ip || '',
      });

      const activeInsts = await db
        .select({ id: institutions.id })
        .from(institutions)
        .where(eq(institutions.status, 'active'));
      await Promise.all(
        activeInsts.map((inst) =>
          createNotification({
            recipientInstitutionId: inst.id,
            type: 'year_end_closed',
            titleEn: `Financial Year ${fy.yearCode} Closed · FY ${txResult.nextFy.yearCode} Opened`,
            titleSi: `${fy.yearCode} මූල්‍ය වර්ෂය අවසන් (Year-End) කර ${txResult.nextFy.yearCode} නව වර්ෂය ආරම්භ කරන ලදී`,
            titleTa: `${fy.yearCode} நிதியாண்டு முடிக்கப்பட்டு புதிய ${txResult.nextFy.yearCode} நிதியாண்டு ஆரம்பிக்கப்பட்டது`,
            messageEn: `Year-End closing archived all FY ${fy.yearCode} returns into a full ZIP backup. Reporting is now open for FY ${txResult.nextFy.yearCode} (Month 1).`,
            messageSi: `${fy.yearCode} මූල්‍ය වර්ෂයේ සියලු වාර්තා සම්පූර්ණ ZIP බැකප් එකක් ලෙස සංරක්ෂණය කරන ලදී. දැන් ${txResult.nextFy.yearCode} නව වර්ෂයේ ජනවාරි මාසයෙන් වාර්තාකරණය ආරම්භ වී ඇත.`,
            messageTa: `${fy.yearCode} நிதியாண்டின் அனைத்து தரவுகளும் முழுமையான ZIP காப்பாகப் பாதுகாக்கப்பட்டுள்ளன. தற்போது ${txResult.nextFy.yearCode} நிதியாண்டின் ஜனவரி மாதம் திறக்கப்பட்டுள்ளது.`,
            linkModule: 'dashboard',
          }),
        ),
      );

      res.status(201).json({
        backup: {
          ...txResult.insertedBackup,
          closedByEmail: user.email,
          closedByName: user.fullName,
        },
        closedFinancialYearId: fy.id,
        nextFinancialYear: txResult.nextFy,
        nextActiveMonth: 1,
      });
    } catch (error) {
      console.error('Year-end execution error:', error);
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to execute Year-End closing.',
      });
    }
  },
);

export default router;

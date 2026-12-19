import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import * as XLSX from 'xlsx';
import { db } from '../db/index.ts';
import {
  circulars,
  documentAttachments,
  institutionCategories,
  institutions,
  notices,
  publicDocuments,
  systemSettings,
} from '../db/schema.ts';

const PRIVATE_UPLOAD_DIR = path.resolve(process.cwd(), 'storage', 'private_documents');

const router = Router();

router.get('/overview', async (_req, res) => {
  try {
    const [pubNotices, pubCirculars, pubDocs, pubInsts, settingsRows] = await Promise.all([
      db
        .select()
        .from(notices)
        .where(eq(notices.isPublished, true))
        .orderBy(desc(notices.publishedDate))
        .limit(10),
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
        .where(eq(circulars.isPublished, true))
        .orderBy(desc(circulars.issuedDate))
        .limit(12),
      db
        .select()
        .from(publicDocuments)
        .where(eq(publicDocuments.isPublished, true))
        .orderBy(desc(publicDocuments.createdAt)),
      db
        .select({
          id: institutions.id,
          district: institutions.district,
          institutionType: institutions.institutionType,
        })
        .from(institutions)
        .where(and(eq(institutions.status, 'active'), eq(institutions.isPublicListed, true))),
      db.select().from(systemSettings),
    ]);

    const settings = Object.fromEntries(settingsRows.map((s) => [s.settingKey, s.settingValue]));

    res.json({
      notices: pubNotices,
      circulars: pubCirculars,
      documents: pubDocs,
      institutionStats: {
        totalActivePublic: pubInsts.length,
        badullaCount: pubInsts.filter((i) => i.district === 'Badulla').length,
        monaragalaCount: pubInsts.filter((i) => i.district === 'Monaragala').length,
      },
      settings: {
        institutionNameSi: settings['institution_name_si'] || 'ඌව පළාත් මූල්‍ය කළමනාකරණ කාර්යාලය',
        institutionNameTa: settings['institution_name_ta'] || 'ஊவா மாகாண நிதி முகாமைத்துவ அலுவலகம்',
        institutionNameEn: settings['institution_name_en'] || 'Uva Provincial Financial Management Office',
        defaultLanguage: settings['default_language'] || 'si',
      },
    });
  } catch (error) {
    console.error('Public overview error:', error);
    res.status(500).json({ error: 'Unable to load public information.' });
  }
});

router.get('/institutions', async (req, res) => {
  try {
    const district = typeof req.query['district'] === 'string' ? req.query['district'] : '';
    const search = typeof req.query['search'] === 'string' ? req.query['search'].toLowerCase() : '';

    const rows = await db
      .select({
        id: institutions.id,
        institutionCode: institutions.institutionCode,
        nameEn: institutions.nameEn,
        nameSi: institutions.nameSi,
        nameTa: institutions.nameTa,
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
        categoryNameEn: institutionCategories.nameEn,
        categoryNameSi: institutionCategories.nameSi,
        categoryNameTa: institutionCategories.nameTa,
        isDemoData: institutions.isDemoData,
      })
      .from(institutions)
      .innerJoin(institutionCategories, eq(institutions.categoryId, institutionCategories.id))
      .where(and(eq(institutions.status, 'active'), eq(institutions.isPublicListed, true)))
      .orderBy(institutions.institutionCode);

    const filtered = rows.filter((row) => {
      if (district && district !== 'all' && row.district !== district) return false;
      if (
        search &&
        !row.nameEn.toLowerCase().includes(search) &&
        !row.nameSi.toLowerCase().includes(search) &&
        !row.nameTa.toLowerCase().includes(search) &&
        !row.institutionCode.toLowerCase().includes(search)
      ) {
        return false;
      }
      return true;
    });

    res.json({ institutions: filtered });
  } catch (error) {
    console.error('Public institutions error:', error);
    res.status(500).json({ error: 'Unable to load public institutions.' });
  }
});

router.get('/circulars/:id/download', async (req, res) => {
  try {
    const circularId = Number(req.params['id']);
    if (!Number.isInteger(circularId) || circularId <= 0) {
      res.status(400).json({ error: 'Invalid circular ID.' });
      return;
    }

    const rows = await db
      .select({
        circularId: circulars.id,
        circularNumber: circulars.circularNumber,
        isPublished: circulars.isPublished,
        documentId: documentAttachments.id,
        storedFilename: documentAttachments.storedFilename,
        originalFilename: documentAttachments.originalFilename,
        mimeType: documentAttachments.mimeType,
        isPublic: documentAttachments.isPublic,
      })
      .from(circulars)
      .innerJoin(documentAttachments, eq(circulars.documentId, documentAttachments.id))
      .where(and(eq(circulars.id, circularId), eq(circulars.isPublished, true)))
      .limit(1);

    if (rows.length === 0 || !rows[0].isPublic) {
      res.status(404).json({ error: 'Circular PDF attachment not found.' });
      return;
    }

    const doc = rows[0];
    const resolvedPath = path.resolve(PRIVATE_UPLOAD_DIR, doc.storedFilename);
    if (!resolvedPath.startsWith(PRIVATE_UPLOAD_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
      res.status(404).json({ error: 'Circular PDF file is unavailable.' });
      return;
    }

    const safeFilename = (doc.originalFilename || `${doc.circularNumber}.pdf`).replace(
      /[^\w.\-() ]+/g,
      '_',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.setHeader('Content-Type', doc.mimeType || 'application/pdf');
    res.sendFile(resolvedPath);
  } catch (error) {
    console.error('Public circular PDF download error:', error);
    res.status(500).json({ error: 'Failed to download circular PDF.' });
  }
});

router.get('/templates/:code/download', (req, res) => {
  const code = String(req.params['code'] || '').replace(/[^A-Za-z0-9_-]/g, '');
  const wb = XLSX.utils.book_new();
  let filename = `${code || 'upfms_template'}.xlsx`;
  let rows: Array<Record<string, string | number>> = [];

  if (code === 'TPL-BANK-REC') {
    filename = 'UPFMS_Bank_Reconciliation_Template.xlsx';
    rows = [
      {
        'Institution Code': 'UVA-XX-001',
        'Financial Year': '2026',
        Month: 11,
        'Bank Account Number': '00701100450',
        'Cash Book Balance (LKR)': 0.0,
        'Bank Statement Balance (LKR)': 0.0,
        'Less: Unpresented Cheques (LKR)': 0.0,
        'Add: Unrealized Deposits (LKR)': 0.0,
        'Reconciled Balance (LKR)': 0.0,
        Remarks: 'Certified by Accounting Officer',
      },
    ];
  } else if (code === 'TPL-CASH-REQ') {
    filename = 'UPFMS_Monthly_Cash_Requirement_Template.xlsx';
    rows = [
      {
        'Institution Code': 'UVA-XX-001',
        'Financial Year': '2026',
        Month: 11,
        'Vote Number': '400-01-01',
        'Expenditure Code': '1001',
        'Description (English)': 'Personal Emoluments',
        'Description (Sinhala)': 'පෞද්ගලික පඩිනඩි',
        'Description (Tamil)': 'ஆளணி வேதனம்',
        'Requested Amount (LKR)': 0.0,
        Reason: 'Monthly payroll requirement',
      },
    ];
  } else if (code === 'TPL-ANNUAL-BUDGET') {
    filename = 'UPFMS_Annual_Budget_Proposal_Template.xlsx';
    rows = [
      {
        'Vote Number': '400-01-01',
        Category: 'Recurrent',
        'Expenditure Code': '1001',
        'Description (English)': 'Salaries and Wages',
        'Description (Sinhala)': 'වැටුප් හා වේතන',
        'Description (Tamil)': 'சம்பளமும் ஊதியமும்',
        'Previous Year Allocation (LKR)': 0.0,
        'Proposed Allocation (LKR)': 0.0,
        Justification: 'Annual cadre projection',
      },
    ];
  } else if (code === 'TPL-REV-REMIT') {
    filename = 'UPFMS_Revenue_Remittance_Template.xlsx';
    rows = [
      {
        'Institution Code': 'UVA-XX-001',
        'Financial Year': '2026',
        Month: 11,
        'Revenue Code': 'REV-1001-01',
        'Revenue Head (English)': 'Stamp Duty & Registration Fees',
        'Collected Amount (LKR)': 0.0,
        'Remitted Amount (LKR)': 0.0,
        'Pending Balance (LKR)': 0.0,
        'Treasury Receipt Number': 'TR-2026-11-XXXX',
        'Remittance Date': '2026-11-15',
        'Bank Reference': 'BOC-UVA-XXXXX',
        Remarks: 'Certified provincial revenue remittance schedule',
      },
    ];
  } else if (code === 'TPL-ADV-B') {
    filename = 'UPFMS_Advance_B_Account_Template.xlsx';
    rows = [
      {
        'Institution Code': 'UVA-XX-001',
        'Financial Year': '2026',
        Month: 11,
        'Advance B Account Code': 'ADV-B-30101',
        'Authorized Debit Limit (LKR)': 15000000.0,
        'Opening Balance (LKR)': 0.0,
        'Monthly Debits (Advances Paid LKR)': 0.0,
        'Monthly Credits (Recoveries LKR)': 0.0,
        'Closing Balance (LKR)': 0.0,
        'Active Borrowers Count': 0,
        'Overdue Recoveries (LKR)': 0.0,
        'Reconciled With Treasury': 'Yes',
      },
    ];
  } else if (code === 'TPL-FR66') {
    filename = 'UPFMS_Standard_FR66_Virement_Schedule.xlsx';
    rows = [
      {
        'Request Reference': 'FR66-2026-XXXX',
        'Institution Code': 'UVA-XX-001',
        Direction: 'FROM (Source Vote)',
        'Vote Number': '400-01-01',
        'Expenditure Code': '1001',
        'Transfer Amount (LKR)': 250000.0,
        Justification: 'Savings available due to deferred procurement',
        'Accounting Officer Pre-Check': 'Confirmed Feasible',
      },
      {
        'Request Reference': 'FR66-2026-XXXX',
        'Institution Code': 'UVA-XX-001',
        Direction: 'TO (Destination Vote)',
        'Vote Number': '400-02-01',
        'Expenditure Code': '2102',
        'Transfer Amount (LKR)': 250000.0,
        Justification: 'Urgent equipment replacement & service continuity',
        'Accounting Officer Pre-Check': 'Confirmed Feasible',
      },
    ];
  } else {
    filename = 'UPFMS_Reporting_Guidelines_Summary.xlsx';
    rows = [
      {
        Module: 'Monthly Bank Reconciliation',
        'Statutory Deadline': '15th of following month',
        'Required Format': 'PDF (Signed) or XLSX',
        'Responsible Officer': 'Accountant / Accounting Officer',
      },
      {
        Module: 'Monthly Cash Requirement',
        'Statutory Deadline': '20th of reporting month',
        'Required Format': 'Online Vote Entry + Annex',
        'Responsible Officer': 'Accountant / Head of Institution',
      },
      {
        Module: 'Monthly Account Summary',
        'Statutory Deadline': '10th of following month',
        'Required Format': 'Structured Summary + Certified PDF',
        'Responsible Officer': 'Accountant',
      },
      {
        Module: 'Monthly Provincial Revenue Remittance',
        'Statutory Deadline': '5th & 20th of month (Final: 5th next month)',
        'Required Format': 'Treasury Receipt + Remittance Statement (PDF/XLSX)',
        'Responsible Officer': 'Revenue Officer / Accountant',
      },
      {
        Module: "Public Officers' Advance Account 'B' Return",
        'Statutory Deadline': '12th of following month',
        'Required Format': 'Advance B Ledger Summary + Reconciliation (PDF/XLSX)',
        'Responsible Officer': 'Accountant / Subject Clerk',
      },
      {
        Module: 'Annual Budget Proposal',
        'Statutory Deadline': 'August 31',
        'Required Format': 'Vote-wise Budget + Justification',
        'Responsible Officer': 'Head of Institution',
      },
    ];
  }

  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'UPFMS_Template');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  res.send(buf);
});

export default router;

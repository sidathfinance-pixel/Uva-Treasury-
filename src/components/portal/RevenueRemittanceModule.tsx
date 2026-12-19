import React, { useCallback, useEffect, useState } from 'react';
import { BellRing, CheckCircle2, Download, FileUp, Plus, Printer, Receipt, Send } from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';
import { addMoney, formatLkr, subtractMoney } from '../../lib/financial.ts';
import { getMonthName, pickLang, translations, type Lang } from '../../i18n/translations.ts';
import type { AuthUser, FinancialYear, InstitutionRecord } from '../../types/upfms.ts';
import { StatusIndicator } from '../StatusBadge.tsx';

interface RevenueRemittanceRecord {
  id: number;
  institutionId: number;
  institutionCode: string;
  institutionNameEn: string;
  institutionNameSi: string;
  institutionNameTa?: string;
  financialYearId: number;
  yearCode: string;
  month: number;
  revenueCode: string;
  revenueHeadEn: string;
  revenueHeadSi: string;
  revenueHeadTa: string;
  collectedAmount: string;
  remittedAmount: string;
  pendingBalance: string;
  treasuryReceiptNumber: string;
  remittanceDate: string;
  bankReference: string;
  remarks: string;
  documentId: number | null;
  documentFilename: string | null;
  headOfficeReceiptNumber: string;
  receiptIssuedAt: string | null;
  receiptIssuedByName: string | null;
  receiptRemarks: string;
  receiptDocumentId: number | null;
  receiptDocumentFilename: string | null;
  status: string;
  reviewComments: string;
}

interface PendingInstitution {
  id: number;
  institutionCode: string;
  nameEn: string;
  nameSi: string;
  nameTa?: string;
  district: string;
}

interface RevenueRemittanceProps {
  lang: Lang;
  user: AuthUser;
  years: FinancialYear[];
  selectedYearId: number | null;
  selectedMonth: number;
}

const REVENUE_HEAD_PRESETS = [
  {
    code: 'REV-1001-01',
    en: 'Stamp Duty & Registration Fees',
    si: 'මුද්දර ගාස්තු සහ ලියාපදිංචි ගාස්තු',
    ta: 'முத்திரைக் கட்டணம் மற்றும் பதிவுக் கட்டணங்கள்',
  },
  {
    code: 'REV-1002-04',
    en: 'Motor Traffic & Licensing Revenue',
    si: 'මෝටර් රථ ප්‍රවාහන හා බලපත්‍ර ආදායම',
    ta: 'மோட்டார் போக்குவரத்து மற்றும் அனுமதிப்பத்திர வருமானம்',
  },
  {
    code: 'REV-1003-02',
    en: 'Hospital & Laboratory User Fees',
    si: 'රෝහල් සහ රසායනාගාර සේවා ගාස්තු',
    ta: 'வைத்தியசாலை மற்றும் ஆய்வுகூட சேவைக் கட்டணங்கள்',
  },
  {
    code: 'REV-1004-03',
    en: 'Local Rates, Trade Licenses & Rents',
    si: 'වරිපනම්, වෙළඳ බලපත්‍ර සහ කුලී ආදායම',
    ta: 'ஆதன வரி, வர்த்தக அனுமதி மற்றும் வாடகை வருமானம்',
  },
];

export const RevenueRemittanceModule: React.FC<RevenueRemittanceProps> = ({
  lang,
  user,
  years,
  selectedYearId,
  selectedMonth,
}) => {
  const t = translations[lang];
  const [records, setRecords] = useState<RevenueRemittanceRecord[]>([]);
  const [pendingInstitutions, setPendingInstitutions] = useState<PendingInstitution[]>([]);
  const [compliance, setCompliance] = useState<{
    requiredCount: number;
    submittedRequiredCount: number;
    compliancePercent: number | null;
  }>({ requiredCount: 0, submittedRequiredCount: 0, compliancePercent: null });
  const [institutions, setInstitutions] = useState<InstitutionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [resubmitTarget, setResubmitTarget] = useState<RevenueRemittanceRecord | null>(null);
  const [reviewTarget, setReviewTarget] = useState<RevenueRemittanceRecord | null>(null);
  const [reviewComments, setReviewComments] = useState('');
  const [receiptTarget, setReceiptTarget] = useState<RevenueRemittanceRecord | null>(null);
  const [receiptForm, setReceiptForm] = useState({
    headOfficeReceiptNumber: '',
    receiptRemarks: '',
    markApproved: true,
    receiptDocumentId: null as number | null,
    receiptDocumentFilename: '',
  });
  const [issuingReceipt, setIssuingReceipt] = useState(false);
  const [uploadingReceiptDoc, setUploadingReceiptDoc] = useState(false);
  const [printReceiptTarget, setPrintReceiptTarget] = useState<RevenueRemittanceRecord | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [customReminderNote, setCustomReminderNote] = useState('');
  const [remindingKey, setRemindingKey] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [form, setForm] = useState({
    institutionId: user.institutionId ? String(user.institutionId) : '',
    financialYearId: selectedYearId ? String(selectedYearId) : '',
    month: String(selectedMonth || 11),
    revenueCode: REVENUE_HEAD_PRESETS[0].code,
    revenueHeadEn: REVENUE_HEAD_PRESETS[0].en,
    revenueHeadSi: REVENUE_HEAD_PRESETS[0].si,
    revenueHeadTa: REVENUE_HEAD_PRESETS[0].ta,
    collectedAmount: '0.00',
    remittedAmount: '0.00',
    treasuryReceiptNumber: '',
    remittanceDate: new Date().toISOString().slice(0, 10),
    bankReference: '',
    remarks: '',
    documentId: null as number | null,
    documentFilename: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (selectedYearId) params.set('financialYearId', String(selectedYearId));
      if (selectedMonth) params.set('month', String(selectedMonth));
      if (statusFilter !== 'all') params.set('status', statusFilter);

      const [rRes, iRes] = await Promise.all([
        authFetch(`/api/revenue-remittances?${params.toString()}`),
        authFetch('/api/institutions'),
      ]);
      if (rRes.ok) {
        const json = await rRes.json();
        setRecords(json.revenueRemittances || []);
        setPendingInstitutions(json.pendingRemittanceInstitutions || []);
        setCompliance({
          requiredCount: json.requiredCount ?? 0,
          submittedRequiredCount: json.submittedRequiredCount ?? 0,
          compliancePercent: json.compliancePercent === undefined ? null : json.compliancePercent,
        });
      }
      if (iRes.ok) {
        const iJson = await iRes.json();
        const list: InstitutionRecord[] = iJson.institutions || [];
        setInstitutions(list);
        if (!form.institutionId && list.length > 0) {
          setForm((f) => ({ ...f, institutionId: String(user.institutionId || list[0].id) }));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load revenue remittances');
    } finally {
      setLoading(false);
    }
  }, [selectedYearId, selectedMonth, statusFilter, user.institutionId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (selectedYearId) setForm((f) => ({ ...f, financialYearId: String(selectedYearId) }));
  }, [selectedYearId]);

  useEffect(() => {
    setForm((f) => ({ ...f, month: String(selectedMonth || 11) }));
  }, [selectedMonth]);

  let computedPending = '0.00';
  try {
    computedPending = subtractMoney(form.collectedAmount || '0', form.remittedAmount || '0');
  } catch {
    computedPending = '0.00';
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('moduleType', 'revenue_remittance');
      if (form.institutionId) fd.append('institutionId', form.institutionId);
      const res = await authFetch('/api/documents/upload', { method: 'POST', body: fd });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Upload failed');
      setForm((f) => ({
        ...f,
        documentId: json.document.id,
        documentFilename: json.document.originalFilename,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    }
  }

  async function handleDownloadDocument(docId: number, filename: string) {
    try {
      const res = await authFetch(`/api/documents/${docId}/download`);
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `revenue_remittance_${docId}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      // Ignore silent failure
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const url = resubmitTarget
        ? `/api/revenue-remittances/${resubmitTarget.id}/resubmit`
        : '/api/revenue-remittances';
      const res = await authFetch(url, {
        method: resubmitTarget ? 'PUT' : 'POST',
        body: JSON.stringify({
          institutionId: Number(form.institutionId),
          financialYearId: Number(form.financialYearId || years[0]?.id),
          month: Number(form.month),
          revenueCode: form.revenueCode,
          revenueHeadEn: form.revenueHeadEn,
          revenueHeadSi: form.revenueHeadSi,
          revenueHeadTa: form.revenueHeadTa,
          collectedAmount: form.collectedAmount,
          remittedAmount: form.remittedAmount,
          treasuryReceiptNumber: form.treasuryReceiptNumber,
          remittanceDate: form.remittanceDate,
          bankReference: form.bankReference,
          remarks: form.remarks,
          documentId: form.documentId,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Submission failed');
      setShowForm(false);
      setResubmitTarget(null);
      setMessage(
        pickLang(lang, {
          si: 'ආදායම් ප්‍රේෂණ වාර්තාව සාර්ථකව ඉදිරිපත් කරන ලදී.',
          ta: 'வருமான அனுப்புகை அறிக்கை வெற்றிகரமாகச் சமர்ப்பிக்கப்பட்டது.',
          en: 'Revenue remittance statement submitted successfully.',
        }),
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission error');
    }
  }

  async function handleReview(status: 'under_review' | 'approved' | 'returned_for_correction') {
    if (!reviewTarget) return;
    setError('');
    try {
      const res = await authFetch(`/api/revenue-remittances/${reviewTarget.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ status, reviewComments }),
      });
      if (!res.ok) throw new Error('Review update failed');
      setReviewTarget(null);
      setReviewComments('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Review failed');
    }
  }

  function openIssueReceiptModal(r: RevenueRemittanceRecord) {
    setReceiptTarget(r);
    setReceiptForm({
      headOfficeReceiptNumber: r.headOfficeReceiptNumber || '',
      receiptRemarks:
        r.receiptRemarks ||
        'Verified Provincial Treasury credit and issued official Head Office receipt.',
      markApproved: true,
      receiptDocumentId: r.receiptDocumentId,
      receiptDocumentFilename: r.receiptDocumentFilename || '',
    });
  }

  async function handleUploadReceiptDoc(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !receiptTarget) return;
    setError('');
    setUploadingReceiptDoc(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('moduleType', 'revenue_receipt');
      fd.append('institutionId', String(receiptTarget.institutionId));
      const res = await authFetch('/api/documents/upload', { method: 'POST', body: fd });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Upload failed');
      setReceiptForm((prev) => ({
        ...prev,
        receiptDocumentId: json.document.id,
        receiptDocumentFilename: json.document.originalFilename,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Receipt attachment upload failed');
    } finally {
      setUploadingReceiptDoc(false);
    }
  }

  async function handleIssueReceipt(e: React.FormEvent) {
    e.preventDefault();
    if (!receiptTarget) return;
    setIssuingReceipt(true);
    setError('');
    setMessage('');
    try {
      const res = await authFetch(`/api/revenue-remittances/${receiptTarget.id}/issue-receipt`, {
        method: 'POST',
        body: JSON.stringify({
          headOfficeReceiptNumber: receiptForm.headOfficeReceiptNumber,
          receiptRemarks: receiptForm.receiptRemarks,
          markApproved: receiptForm.markApproved,
          receiptDocumentId: receiptForm.receiptDocumentId,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to issue receipt');
      const issuedNumber = json.revenueRemittance?.headOfficeReceiptNumber || '';
      setReceiptTarget(null);
      setMessage(
        pickLang(lang, {
          si: `නිල ආදායම් රිසිට්පත (${issuedNumber}) සාර්ථකව නිකුත් කර අදාළ කාර්යාලයට දැනුම් දෙන ලදී.`,
          ta: `உத்தியோகபூர்வ வருமானப் பற்றுச்சீட்டு (${issuedNumber}) வெற்றிகரமாக வழங்கப்பட்டது.`,
          en: `Official Head Office receipt (${issuedNumber}) issued and institution notified.`,
        }),
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to issue receipt');
    } finally {
      setIssuingReceipt(false);
    }
  }

  async function handleSendReminder(institutionId: number | null, remindAllPending = false) {
    const key = remindAllPending ? 'all' : String(institutionId);
    setRemindingKey(key);
    setError('');
    setMessage('');
    try {
      const res = await authFetch('/api/revenue-remittances/remind', {
        method: 'POST',
        body: JSON.stringify({
          institutionId,
          month: selectedMonth || 11,
          remindAllPending,
          customMessage: customReminderNote.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Reminder dispatch failed');
      setMessage(
        pickLang(lang, {
          si: `ආයතන ${json.recipientsCount ?? 1} කට ආදායම් ප්‍රේෂණ සිහිකැඳවීම් සාර්ථකව යවන ලදී.`,
          ta: `${json.recipientsCount ?? 1} நிறுவனங்களுக்கு வருமான அனுப்புகை நினைவூட்டல்கள் அனுப்பப்பட்டன.`,
          en: `Dispatched revenue remittance reminder to ${json.recipientsCount ?? 1} institution(s).`,
        }),
      );
      setCustomReminderNote('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send reminder');
    } finally {
      setRemindingKey(null);
    }
  }

  const canManage = user.primaryRole === 'super_admin' || user.primaryRole === 'financial_officer';
  const totalCollected = addMoney(...records.map((r) => r.collectedAmount));
  const totalRemitted = addMoney(...records.map((r) => r.remittedAmount));
  const totalPending = addMoney(...records.map((r) => r.pendingBalance));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#0B1F3A]">{t.portal.revenueRemittances}</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {pickLang(lang, {
              si: 'පළාත් ආදායම් රැස්කිරීම්, භාණ්ඩාගාර ප්‍රේෂණ සටහන් කිරීම සහ ප්‍රමාද ආයතන වෙත සිහිකැඳවීම් යැවීම',
              ta: 'மாகாண வருமான வசூலிப்பு, திறைசேரி அனுப்புகை பதிவு மற்றும் நிலுவை நிறுவனங்களுக்கான நினைவூட்டல்கள்',
              en: 'Monthly provincial revenue collection, Treasury remittance receipts, and overdue institutional reminders',
            })}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setResubmitTarget(null);
            setShowForm((v) => !v);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>
            {pickLang(lang, {
              si: 'ආදායම් ප්‍රේෂණයක් ඉදිරිපත් කරන්න',
              ta: 'வருமான அனுப்புகையைச் சமர்ப்பி',
              en: 'Submit Revenue Remittance',
            })}
          </span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">
            {pickLang(lang, {
              si: 'මුළු රැස් කළ ආදායම',
              ta: 'மொத்த வசூலிக்கப்பட்ட வருமானம்',
              en: 'Total Collected Revenue',
            })}
          </div>
          <div className="mt-1 text-lg font-bold font-mono-num text-[#0B1F3A]">
            {formatLkr(totalCollected)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">
            {pickLang(lang, {
              si: 'භාණ්ඩාගාරයට ප්‍රේෂණය කළ මුදල',
              ta: 'திறைசேரிக்கு அனுப்பப்பட்ட தொகை',
              en: 'Total Remitted to Treasury',
            })}
          </div>
          <div className="mt-1 text-lg font-bold font-mono-num text-emerald-700">
            {formatLkr(totalRemitted)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">
            {pickLang(lang, {
              si: 'ප්‍රේෂණය කිරීමට ඉතිරි ශේෂය',
              ta: 'அனுப்ப வேண்டிய நிலுவை',
              en: 'Pending Remittance Balance',
            })}
          </div>
          <div className="mt-1 text-lg font-bold font-mono-num text-amber-700">
            {formatLkr(totalPending)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">
            {pickLang(lang, {
              si: 'ඉදිරිපත් කිරීමේ ප්‍රගතිය',
              ta: 'சமர்ப்பிப்பு முன்னேற்றம்',
              en: 'Submission Progress',
            })}
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-lg font-bold font-mono-num text-[#0B1F3A]">
              {compliance.requiredCount === 0 || compliance.compliancePercent === null
                ? 'N/A'
                : `${compliance.compliancePercent}%`}
            </span>
            <span className="text-xs font-mono-num text-slate-500">
              {compliance.submittedRequiredCount}/{compliance.requiredCount}
            </span>
          </div>
          <div className="mt-2 w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-600 rounded-full transition-all"
              style={{
                width: `${
                  compliance.requiredCount > 0 && compliance.compliancePercent !== null
                    ? Math.min(100, compliance.compliancePercent)
                    : 0
                }%`,
              }}
            />
          </div>
        </div>
      </div>

      {message && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">
          {error}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
        >
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
            {user.primaryRole !== 'institution_user' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {pickLang(lang, { si: 'ආයතනය', ta: 'நிறுவனம்', en: 'Institution' })}
                </label>
                <select
                  disabled={Boolean(resubmitTarget)}
                  value={form.institutionId}
                  onChange={(e) => setForm({ ...form, institutionId: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                >
                  {institutions.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.institutionCode} - {pickLang(lang, { si: i.nameSi, ta: i.nameTa, en: i.nameEn })}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t.portal.reportingMonth}
              </label>
              <select
                disabled={Boolean(resubmitTarget)}
                value={form.month}
                onChange={(e) => setForm({ ...form, month: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                  <option key={m} value={m}>
                    {getMonthName(m, lang)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'ආදායම් ශීර්ෂය (Revenue Head)',
                  ta: 'வருமானத் தலைப்பு',
                  en: 'Revenue Head Preset',
                })}
              </label>
              <select
                disabled={Boolean(resubmitTarget)}
                value={form.revenueCode}
                onChange={(e) => {
                  const preset = REVENUE_HEAD_PRESETS.find((p) => p.code === e.target.value);
                  if (preset) {
                    setForm({
                      ...form,
                      revenueCode: preset.code,
                      revenueHeadEn: preset.en,
                      revenueHeadSi: preset.si,
                      revenueHeadTa: preset.ta,
                    });
                  }
                }}
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                {REVENUE_HEAD_PRESETS.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.code} · {pickLang(lang, { si: p.si, ta: p.ta, en: p.en })}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'රැස් කළ මුදල (LKR)',
                  ta: 'வசூலிக்கப்பட்ட தொகை (LKR)',
                  en: 'Collected Amount (LKR)',
                })}
              </label>
              <input
                required
                type="number"
                step="0.01"
                value={form.collectedAmount}
                onChange={(e) => setForm({ ...form, collectedAmount: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'ප්‍රේෂණය කළ මුදල (LKR)',
                  ta: 'அனுப்பப்பட்ட தொகை (LKR)',
                  en: 'Remitted Amount (LKR)',
                })}
              </label>
              <input
                required
                type="number"
                step="0.01"
                value={form.remittedAmount}
                onChange={(e) => setForm({ ...form, remittedAmount: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
            </div>

            <div className="flex flex-col justify-end">
              <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded text-xs">
                <span className="text-slate-500">
                  {pickLang(lang, { si: 'ප්‍රේෂණ ශේෂය: ', ta: 'நிலுவை: ', en: 'Pending Balance: ' })}
                </span>
                <span className="font-mono-num font-bold text-[#0B1F3A]">
                  {formatLkr(computedPending)}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'භාණ්ඩාගාර රිසිට්පත් අංකය',
                  ta: 'திறைசேரி பற்றுச்சீட்டு இலக்கம்',
                  en: 'Treasury Receipt Number',
                })}
              </label>
              <input
                value={form.treasuryReceiptNumber}
                onChange={(e) => setForm({ ...form, treasuryReceiptNumber: e.target.value })}
                placeholder="TR-2026-11-XXXX"
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'ප්‍රේෂණය කළ දිනය',
                  ta: 'அனுப்பப்பட்ட திகதி',
                  en: 'Remittance Date',
                })}
              </label>
              <input
                type="date"
                value={form.remittanceDate}
                onChange={(e) => setForm({ ...form, remittanceDate: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'බැංකු යොමු අංකය',
                  ta: 'வங்கி குறிப்பு இலக்கம்',
                  en: 'Bank Reference',
                })}
              </label>
              <input
                value={form.bankReference}
                onChange={(e) => setForm({ ...form, bankReference: e.target.value })}
                placeholder="BOC-UVA-XXXXX"
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <input
              placeholder={pickLang(lang, {
                si: 'සටහන් / ප්‍රමාද හේතු',
                ta: 'குறிப்புகள்',
                en: 'Remarks / Explanations',
              })}
              value={form.remarks}
              onChange={(e) => setForm({ ...form, remarks: e.target.value })}
              className="flex-1 min-w-[220px] px-3 py-2 border border-slate-300 rounded text-sm"
            />
            <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 rounded cursor-pointer">
              <FileUp className="w-4 h-4" />
              <span>{form.documentFilename || t.portal.uploadDoc}</span>
              <input
                type="file"
                accept=".pdf,.xlsx,.xls,.csv,.zip,.png,.jpg,.jpeg"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 text-xs border border-slate-300 rounded"
            >
              {t.portal.cancel}
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded cursor-pointer"
            >
              {resubmitTarget ? t.portal.resubmit : t.portal.submit}
            </button>
          </div>
        </form>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-slate-600 font-medium">
          {getMonthName(selectedMonth || 11, lang)} ·{' '}
          {pickLang(lang, {
            si: `වාර්තා ${records.length}`,
            ta: `${records.length} பதிவுகள்`,
            en: `${records.length} Remittance Records`,
          })}
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-1.5 text-xs border border-slate-300 rounded bg-white"
        >
          <option value="all">{t.portal.allStatuses}</option>
          <option value="submitted">{t.statuses.submitted}</option>
          <option value="under_review">{t.statuses.under_review}</option>
          <option value="approved">{t.statuses.approved}</option>
          <option value="returned_for_correction">{t.statuses.returned_for_correction}</option>
        </select>
      </div>

      {/* Remittances Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        {loading ? (
          <div className="p-6 text-sm text-slate-500">{t.portal.loading}</div>
        ) : records.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">{t.portal.noRecords}</div>
        ) : (
          <table className="w-full text-left border-collapse text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'ආයතනය', ta: 'நிறுவனம்', en: 'Institution' })}
                </th>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'ආදායම් ශීර්ෂය', ta: 'வருமானத் தலைப்பு', en: 'Revenue Head' })}
                </th>
                <th className="py-3 px-4 text-right">
                  {pickLang(lang, { si: 'රැස් කළ මුදල', ta: 'வசூல்', en: 'Collected' })}
                </th>
                <th className="py-3 px-4 text-right">
                  {pickLang(lang, { si: 'ප්‍රේෂිත මුදල', ta: 'அனுப்பியது', en: 'Remitted' })}
                </th>
                <th className="py-3 px-4 text-right">
                  {pickLang(lang, { si: 'හිඟ ශේෂය', ta: 'நிலுவை', en: 'Pending' })}
                </th>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'රිසිට්පත් / දිනය', ta: 'பற்றுச்சீட்டு', en: 'Receipt' })}
                </th>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'තත්ත්වය', ta: 'நிலை', en: 'Status' })}
                </th>
                <th className="py-3 px-4 text-right">
                  {pickLang(lang, { si: 'ක්‍රියා', ta: 'செயல்கள்', en: 'Actions' })}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {records.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4">
                    <div className="font-medium text-slate-900">
                      {pickLang(lang, {
                        si: r.institutionNameSi,
                        ta: r.institutionNameTa,
                        en: r.institutionNameEn,
                      })}
                    </div>
                    <div className="text-xs text-slate-500 font-mono-num">{r.institutionCode}</div>
                  </td>
                  <td className="py-3 px-4 text-xs">
                    <div className="font-mono-num font-semibold text-[#0B1F3A]">{r.revenueCode}</div>
                    <div className="text-slate-600">
                      {pickLang(lang, {
                        si: r.revenueHeadSi,
                        ta: r.revenueHeadTa,
                        en: r.revenueHeadEn,
                      })}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-right font-mono-num text-xs">
                    {formatLkr(r.collectedAmount, false)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono-num text-xs font-semibold text-emerald-700">
                    {formatLkr(r.remittedAmount, false)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono-num text-xs font-semibold text-amber-700">
                    {formatLkr(r.pendingBalance, false)}
                  </td>
                  <td className="py-3 px-4 text-xs font-mono-num text-slate-600">
                    <div>
                      <span className="text-[11px] text-slate-400">TR:</span>{' '}
                      {r.treasuryReceiptNumber || '-'}
                    </div>
                    {r.headOfficeReceiptNumber ? (
                      <div className="mt-0.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold text-[11px]">
                        <Receipt className="w-3 h-3" />
                        <span>{r.headOfficeReceiptNumber}</span>
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-400">{r.remittanceDate}</div>
                    )}
                  </td>
                  <td className="py-3 px-4">
                    <StatusIndicator status={r.status} lang={lang} />
                  </td>
                  <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                    {r.documentId && (
                      <button
                        type="button"
                        onClick={() =>
                          handleDownloadDocument(r.documentId!, r.documentFilename || 'remittance.pdf')
                        }
                        className="inline-flex items-center p-1.5 border border-slate-300 rounded text-slate-600 hover:bg-slate-100 cursor-pointer"
                        title={t.portal.downloadDoc}
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {r.headOfficeReceiptNumber && (
                      <button
                        type="button"
                        onClick={() => setPrintReceiptTarget(r)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold border border-emerald-600 text-emerald-800 bg-emerald-50 rounded hover:bg-emerald-100 cursor-pointer"
                        title={pickLang(lang, {
                          si: 'නිල රිසිට්පත බලන්න / මුද්‍රණය කරන්න',
                          ta: 'உத்தியோகபூர்வ பற்றுச்சீட்டைப் பார் / அச்சிடு',
                          en: 'View / Print Official Receipt',
                        })}
                      >
                        <Printer className="w-3 h-3" />
                        <span>
                          {pickLang(lang, {
                            si: 'රිසිට්පත',
                            ta: 'பற்றுச்சீட்டு',
                            en: 'Receipt',
                          })}
                        </span>
                      </button>
                    )}
                    {r.receiptDocumentId && (
                      <button
                        type="button"
                        onClick={() =>
                          handleDownloadDocument(
                            r.receiptDocumentId!,
                            r.receiptDocumentFilename || `receipt_${r.headOfficeReceiptNumber || r.id}.pdf`,
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-slate-300 rounded text-slate-700 hover:bg-slate-100 cursor-pointer"
                        title={pickLang(lang, {
                          si: 'ප්‍රධාන කාර්යාල රිසිට් ගොනුව බාගත කරන්න',
                          ta: 'தலைமை அலுவலக பற்றுச்சீட்டு கோப்பு',
                          en: 'Download HQ Receipt File',
                        })}
                      >
                        <Download className="w-3 h-3" />
                      </button>
                    )}
                    {r.status === 'returned_for_correction' && (
                      <button
                        type="button"
                        onClick={() => {
                          setResubmitTarget(r);
                          setForm({
                            institutionId: String(r.institutionId),
                            financialYearId: String(r.financialYearId),
                            month: String(r.month),
                            revenueCode: r.revenueCode,
                            revenueHeadEn: r.revenueHeadEn,
                            revenueHeadSi: r.revenueHeadSi,
                            revenueHeadTa: r.revenueHeadTa,
                            collectedAmount: r.collectedAmount,
                            remittedAmount: r.remittedAmount,
                            treasuryReceiptNumber: r.treasuryReceiptNumber,
                            remittanceDate: r.remittanceDate,
                            bankReference: r.bankReference,
                            remarks: r.remarks,
                            documentId: r.documentId,
                            documentFilename: r.documentFilename || '',
                          });
                          setShowForm(true);
                        }}
                        className="px-2.5 py-1 text-xs font-semibold bg-amber-600 text-white rounded cursor-pointer"
                      >
                        {t.portal.resubmit}
                      </button>
                    )}
                    {canManage && (
                      <>
                        <button
                          type="button"
                          onClick={() => openIssueReceiptModal(r)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-[#B47B09] text-white rounded hover:bg-[#996707] cursor-pointer"
                        >
                          <Receipt className="w-3 h-3" />
                          <span>
                            {r.headOfficeReceiptNumber
                              ? pickLang(lang, {
                                  si: 'රිසිට් යාවත්කාලීන',
                                  ta: 'பற்றுச்சீட்டு புதுப்பி',
                                  en: 'Update Receipt',
                                })
                              : pickLang(lang, {
                                  si: 'රිසිට්පත නිකුත් කරන්න',
                                  ta: 'பற்றுச்சீட்டு வழங்கு',
                                  en: 'Issue Receipt',
                                })}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReviewTarget(r);
                            setReviewComments(r.reviewComments || '');
                          }}
                          className="px-2.5 py-1 text-xs font-semibold bg-[#0B1F3A] text-white rounded cursor-pointer"
                        >
                          {pickLang(lang, { si: 'සමාලෝචනය', ta: 'மீளாய்வு', en: 'Review' })}
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Officer / Admin Revenue Remittance Reminder Panel */}
      {canManage && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-[#0B1F3A] flex items-center gap-2">
                <BellRing className="w-4 h-4 text-[#B47B09]" />
                <span>
                  {pickLang(lang, {
                    si: `ආදායම් ප්‍රේෂණ සිහිකැඳවීම් යැවීම (${getMonthName(selectedMonth || 11, 'si')})`,
                    ta: `வருமான அனுப்புகை நினைவூட்டல்கள் (${getMonthName(selectedMonth || 11, 'ta')})`,
                    en: `Send Revenue Remittance Reminders (${getMonthName(selectedMonth || 11, 'en')})`,
                  })}
                </span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {pickLang(lang, {
                  si: `ආදායම් ප්‍රේෂණ වාර්තා අවශ්‍ය ආයතන අතුරින් ඉදිරිපත් නොකළ ගණන: ${pendingInstitutions.length} / ${compliance.requiredCount}`,
                  ta: `தேவையான நிறுவனங்களில் சமர்ப்பிக்காதவை: ${pendingInstitutions.length} / ${compliance.requiredCount}`,
                  en: `Pending among required institutions: ${pendingInstitutions.length} / ${compliance.requiredCount}`,
                })}
              </p>
            </div>

            {pendingInstitutions.length > 0 && (
              <button
                type="button"
                disabled={remindingKey === 'all'}
                onClick={() => handleSendReminder(null, true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#C69214] text-slate-950 rounded hover:bg-[#B47B09] cursor-pointer disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {pickLang(lang, {
                    si: 'ප්‍රමාද සියලුම ආයතන වෙත සිහිකැඳවීම් යවන්න',
                    ta: 'நிலுவை நிறுவனங்கள் அனைத்திற்கும் நினைவூட்டு',
                    en: 'Remind All Pending Institutions',
                  })}
                </span>
              </button>
            )}
          </div>

          <input
            type="text"
            value={customReminderNote}
            onChange={(e) => setCustomReminderNote(e.target.value)}
            placeholder={pickLang(lang, {
              si: 'විකල්ප අමතර පණිවිඩයක් (උදා: භාණ්ඩාගාර රිසිට්පත් සමඟ සිකුරාදාට පෙර ප්‍රේෂණය කරන්න)...',
              ta: 'விருப்பமான தனிப்பயன் நினைவூட்டல் குறிப்பு...',
              en: 'Optional custom reminder instruction (leave blank for standard trilingual notice)...',
            })}
            className="w-full px-3 py-2 text-xs border border-slate-300 rounded"
          />

          {pendingInstitutions.length === 0 ? (
            <div className="text-xs text-emerald-700 font-medium">
              {pickLang(lang, {
                si: 'ආදායම් ප්‍රේෂණ අවශ්‍ය සියලුම ආයතන මෙම මාසයේ වාර්තා ඉදිරිපත් කර ඇත.',
                ta: 'சமர்ப்பிக்க வேண்டிய அனைத்து நிறுவனங்களும் இம்மாத வருமான அனுப்புகையைச் சமர்ப்பித்துள்ளன.',
                en: 'All required active institutions have submitted revenue remittances for this month.',
              })}
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3">
                      {pickLang(lang, { si: 'කේතය', ta: 'குறியீடு', en: 'Code' })}
                    </th>
                    <th className="py-2.5 px-3">
                      {pickLang(lang, { si: 'ආයතනය', ta: 'நிறுவனம்', en: 'Institution' })}
                    </th>
                    <th className="py-2.5 px-3">
                      {pickLang(lang, { si: 'දිස්ත්‍රික්කය', ta: 'மாவட்டம்', en: 'District' })}
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      {pickLang(lang, { si: 'සිහිකැඳවීම', ta: 'நினைவூட்டல்', en: 'Reminder' })}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pendingInstitutions.map((inst) => (
                    <tr key={inst.id}>
                      <td className="py-2.5 px-3 font-mono-num font-semibold text-[#0B1F3A]">
                        {inst.institutionCode}
                      </td>
                      <td className="py-2.5 px-3 text-slate-800">
                        {pickLang(lang, { si: inst.nameSi, ta: inst.nameTa, en: inst.nameEn })}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{inst.district}</td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          disabled={remindingKey === String(inst.id)}
                          onClick={() => handleSendReminder(inst.id, false)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-300 rounded text-[#0B1F3A] hover:bg-slate-50 cursor-pointer"
                        >
                          <BellRing className="w-3 h-3 text-[#B47B09]" />
                          <span>
                            {pickLang(lang, {
                              si: 'සිහිකැඳවීම යවන්න',
                              ta: 'நினைவூட்டு அனுப்பு',
                              en: 'Send Reminder',
                            })}
                          </span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Head Office Issue Official Revenue Receipt Modal */}
      {receiptTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleIssueReceipt}
            className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-6 space-y-4"
          >
            <h3 className="text-base font-semibold text-[#0B1F3A] flex items-center gap-2">
              <Receipt className="w-4 h-4 text-[#B47B09]" />
              <span>
                {pickLang(lang, {
                  si: 'ප්‍රධාන කාර්යාල නිල ආදායම් රිසිට්පත නිකුත් කිරීම',
                  ta: 'தலைமை அலுவலக உத்தியோகபூர்வ வருமானப் பற்றுச்சீட்டு வழங்குதல்',
                  en: 'Issue Head Office Official Revenue Receipt',
                })}
              </span>
            </h3>

            <div className="text-xs text-slate-700 bg-slate-50 p-3 rounded border border-slate-200 space-y-1">
              <div className="font-semibold text-[#0B1F3A]">
                {receiptTarget.institutionCode} —{' '}
                {pickLang(lang, {
                  si: receiptTarget.institutionNameSi,
                  ta: receiptTarget.institutionNameTa,
                  en: receiptTarget.institutionNameEn,
                })}
              </div>
              <div className="font-mono-num">
                {receiptTarget.yearCode} · {getMonthName(receiptTarget.month, lang)} ·{' '}
                {receiptTarget.revenueCode} · Remitted:{' '}
                <strong>{formatLkr(receiptTarget.remittedAmount)}</strong>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'නිල රිසිට්පත් අංකය (හිස්ව තැබුවහොත් ස්වයංක්‍රීයව නිකුත් වේ)',
                  ta: 'உத்தியோகபூர்வ பற்றுச்சீட்டு இலக்கம் (தானியங்கியாக உருவாக்க வெறுமையாக விடவும்)',
                  en: 'Official Receipt Number (leave blank to auto-generate UPFMS-RCT-...)',
                })}
              </label>
              <input
                value={receiptForm.headOfficeReceiptNumber}
                onChange={(e) =>
                  setReceiptForm({ ...receiptForm, headOfficeReceiptNumber: e.target.value })
                }
                placeholder={`UPFMS-RCT-${receiptTarget.yearCode}-XXXX`}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm font-mono-num"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'ප්‍රධාන කාර්යාල රිසිට්පත් සටහන්',
                  ta: 'தலைமை அலுவலகப் பற்றுச்சீட்டு குறிப்புகள்',
                  en: 'Head Office Receipt Remarks',
                })}
              </label>
              <textarea
                rows={2}
                value={receiptForm.receiptRemarks}
                onChange={(e) => setReceiptForm({ ...receiptForm, receiptRemarks: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer">
                <FileUp className="w-4 h-4 text-[#0B1F3A]" />
                <span>
                  {uploadingReceiptDoc
                    ? pickLang(lang, { si: 'උඩුගත වෙමින්...', ta: 'பதிவேற்றுகிறது...', en: 'Uploading...' })
                    : receiptForm.receiptDocumentFilename ||
                      pickLang(lang, {
                        si: 'අත්සන් කළ රිසිට් පිටපතක් අමුණන්න (විකල්ප)',
                        ta: 'கையொப்பமிட்ட பற்றுச்சீட்டுப் பிரதியை இணைக்கவும் (விருப்பம்)',
                        en: 'Attach Signed Receipt Copy (Optional PDF/JPG/ZIP)',
                      })}
                </span>
                <input
                  type="file"
                  accept=".pdf,.xlsx,.xls,.csv,.zip,.png,.jpg,.jpeg"
                  onChange={handleUploadReceiptDoc}
                  className="hidden"
                />
              </label>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={receiptForm.markApproved}
                  onChange={(e) =>
                    setReceiptForm({ ...receiptForm, markApproved: e.target.checked })
                  }
                />
                <span>
                  {pickLang(lang, {
                    si: 'ප්‍රේෂණය අනුමත ලෙස සලකුණු කරන්න',
                    ta: 'அனுப்புகையை அங்கீகரிக்கப்பட்டதாகக் குறி',
                    en: 'Mark remittance Approved',
                  })}
                </span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReceiptTarget(null)}
                className="px-4 py-2 text-xs border border-slate-300 rounded"
              >
                {t.portal.cancel}
              </button>
              <button
                type="submit"
                disabled={issuingReceipt || uploadingReceiptDoc}
                className="px-4 py-2 text-xs font-semibold bg-[#B47B09] text-white rounded hover:bg-[#996707] cursor-pointer disabled:opacity-60"
              >
                {pickLang(lang, {
                  si: 'නිල රිසිට්පත නිකුත් කරන්න',
                  ta: 'உத்தியோகபூர்வ பற்றுச்சீட்டை வழங்கு',
                  en: 'Issue Official Receipt',
                })}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Printable Official Head Office Revenue Receipt Modal */}
      {printReceiptTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-300 rounded-lg max-w-2xl w-full p-8 space-y-5 shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b-2 border-[#0B1F3A] pb-4">
              <div className="flex items-center gap-3">
                <img
                  src="/assets/aistudio/WhatsApp_Image_2026-12-16_at_11.01.55_AM_d8e74273.jpeg"
                  alt="Uva Provincial Treasury"
                  className="w-14 h-14 object-contain"
                />
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-[#B47B09]">
                    {t.provincialCouncil}
                  </div>
                  <h3 className="text-lg font-bold text-[#0B1F3A]">{t.officialUnitName}</h3>
                  <div className="text-xs text-slate-600">
                    {pickLang(lang, {
                      si: 'නිල පළාත් ආදායම් ප්‍රේෂණ රිසිට්පත',
                      ta: 'உத்தியோகபூர்வ மாகாண வருமான அனுப்புகைப் பற்றுச்சீட்டு',
                      en: 'OFFICIAL PROVINCIAL REVENUE REMITTANCE RECEIPT',
                    })}
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px] uppercase text-slate-500">
                  {pickLang(lang, { si: 'රිසිට්පත් අංකය', ta: 'பற்றுச்சீட்டு இல.', en: 'Receipt No' })}
                </div>
                <div className="text-sm font-mono-num font-bold text-emerald-800 bg-emerald-50 border border-emerald-300 px-2.5 py-1 rounded">
                  {printReceiptTarget.headOfficeReceiptNumber}
                </div>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4 text-xs bg-slate-50 p-4 rounded border border-slate-200">
              <div>
                <div className="text-slate-500">
                  {pickLang(lang, { si: 'ආයතනය', ta: 'நிறுவனம்', en: 'Remitting Institution' })}
                </div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {printReceiptTarget.institutionCode} —{' '}
                  {pickLang(lang, {
                    si: printReceiptTarget.institutionNameSi,
                    ta: printReceiptTarget.institutionNameTa,
                    en: printReceiptTarget.institutionNameEn,
                  })}
                </div>
              </div>
              <div>
                <div className="text-slate-500">
                  {pickLang(lang, { si: 'කාල සීමාව', ta: 'காலம்', en: 'Reporting Period' })}
                </div>
                <div className="font-semibold text-slate-900 mt-0.5 font-mono-num">
                  FY {printReceiptTarget.yearCode} · {getMonthName(printReceiptTarget.month, lang)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">
                  {pickLang(lang, { si: 'ආදායම් ශීර්ෂය', ta: 'வருமானத் தலைப்பு', en: 'Revenue Head' })}
                </div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  <span className="font-mono-num">{printReceiptTarget.revenueCode}</span> ·{' '}
                  {pickLang(lang, {
                    si: printReceiptTarget.revenueHeadSi,
                    ta: printReceiptTarget.revenueHeadTa,
                    en: printReceiptTarget.revenueHeadEn,
                  })}
                </div>
              </div>
              <div>
                <div className="text-slate-500">
                  {pickLang(lang, {
                    si: 'බැංකු / භාණ්ඩාගාර යොමුව',
                    ta: 'வங்கி / திறைசேரி குறிப்பு',
                    en: 'Bank / Treasury Deposit Ref',
                  })}
                </div>
                <div className="font-semibold text-slate-900 mt-0.5 font-mono-num">
                  {printReceiptTarget.treasuryReceiptNumber || '-'} ·{' '}
                  {printReceiptTarget.bankReference || '-'} ({printReceiptTarget.remittanceDate})
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="p-3 border border-slate-200 rounded">
                <div className="text-[11px] text-slate-500">
                  {pickLang(lang, { si: 'රැස් කළ මුදල', ta: 'வசூல்', en: 'Collected' })}
                </div>
                <div className="font-mono-num font-bold text-sm text-slate-800 mt-1">
                  {formatLkr(printReceiptTarget.collectedAmount)}
                </div>
              </div>
              <div className="p-3 border border-emerald-300 bg-emerald-50 rounded">
                <div className="text-[11px] text-emerald-700 font-medium">
                  {pickLang(lang, {
                    si: 'භාරගත් / ප්‍රේෂිත මුදල',
                    ta: 'பெறப்பட்ட தொகை',
                    en: 'Received / Remitted',
                  })}
                </div>
                <div className="font-mono-num font-bold text-sm text-emerald-800 mt-1">
                  {formatLkr(printReceiptTarget.remittedAmount)}
                </div>
              </div>
              <div className="p-3 border border-slate-200 rounded">
                <div className="text-[11px] text-slate-500">
                  {pickLang(lang, { si: 'ඉතිරි හිඟ ශේෂය', ta: 'நிலுவை', en: 'Pending Balance' })}
                </div>
                <div className="font-mono-num font-bold text-sm text-amber-700 mt-1">
                  {formatLkr(printReceiptTarget.pendingBalance)}
                </div>
              </div>
            </div>

            <div className="text-xs text-slate-600 border-t border-slate-200 pt-3 flex flex-wrap justify-between gap-2">
              <div>
                <span className="font-semibold text-slate-800">
                  {pickLang(lang, { si: 'නිකුත් කළ නිලධාරී:', ta: 'வழங்கிய அதிகாரி:', en: 'Issued By:' })}
                </span>{' '}
                {printReceiptTarget.receiptIssuedByName || t.officialUnitName}
              </div>
              <div className="font-mono-num">
                {printReceiptTarget.receiptIssuedAt
                  ? new Date(printReceiptTarget.receiptIssuedAt).toLocaleString()
                  : ''}
              </div>
            </div>
            {printReceiptTarget.receiptRemarks && (
              <div className="text-xs text-slate-700 bg-amber-50/60 border border-amber-200 rounded p-2.5">
                {printReceiptTarget.receiptRemarks}
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 print:hidden pt-2 border-t border-slate-200">
              {printReceiptTarget.receiptDocumentId && (
                <button
                  type="button"
                  onClick={() =>
                    handleDownloadDocument(
                      printReceiptTarget.receiptDocumentId!,
                      printReceiptTarget.receiptDocumentFilename ||
                        `receipt_${printReceiptTarget.headOfficeReceiptNumber}.pdf`,
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {pickLang(lang, {
                      si: 'අමුණා ඇති රිසිට් ගොනුව',
                      ta: 'இணைத்த பற்றுச்சீட்டு',
                      en: 'Download Attached Copy',
                    })}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{t.portal.printReport}</span>
              </button>
              <button
                type="button"
                onClick={() => setPrintReceiptTarget(null)}
                className="px-4 py-2 text-xs border border-slate-300 rounded cursor-pointer"
              >
                {t.portal.cancel}
              </button>
            </div>
          </div>
        </div>
      )}

      {reviewTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-semibold text-[#0B1F3A]">
              {pickLang(lang, {
                si: 'ආදායම් ප්‍රේෂණ සමාලෝචනය',
                ta: 'வருமான அனுப்புகை மீளாய்வு',
                en: 'Review Revenue Remittance',
              })}
            </h3>
            <div className="text-xs text-slate-600 bg-slate-50 p-3 rounded border border-slate-200 font-mono-num">
              {reviewTarget.institutionCode} · {reviewTarget.revenueCode} · Remitted:{' '}
              {formatLkr(reviewTarget.remittedAmount)}
            </div>
            <textarea
              rows={3}
              value={reviewComments}
              onChange={(e) => setReviewComments(e.target.value)}
              placeholder={pickLang(lang, {
                si: 'සමාලෝචන සටහන්...',
                ta: 'மீளாய்வு கருத்துக்கள்...',
                en: 'Review comments...',
              })}
              className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="px-3 py-2 text-xs border border-slate-300 rounded"
              >
                {t.portal.cancel}
              </button>
              <button
                type="button"
                onClick={() => handleReview('returned_for_correction')}
                className="px-3 py-2 text-xs font-semibold bg-orange-600 text-white rounded"
              >
                {t.portal.returnCorrection}
              </button>
              <button
                type="button"
                onClick={() => handleReview('approved')}
                className="px-3 py-2 text-xs font-semibold bg-emerald-700 text-white rounded"
              >
                {t.portal.approve}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

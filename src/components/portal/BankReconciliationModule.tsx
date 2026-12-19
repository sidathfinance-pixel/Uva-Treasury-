import React, { useCallback, useEffect, useState } from 'react';
import { Download, FileUp, Grid3X3, ListChecks, Plus } from 'lucide-react';
import * as XLSX from 'xlsx';
import { authFetch } from '../../lib/firebase.ts';
import { computeReconciledBalance, formatLkr, isValidZipDocumentMeta } from '../../lib/financial.ts';
import { getMonthName, pickLang, translations, type Lang } from '../../i18n/translations.ts';
import type { AuthUser, FinancialYear, InstitutionRecord } from '../../types/upfms.ts';
import { StatusIndicator } from '../StatusBadge.tsx';

function formatSubmittedDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

interface BankRecRecord {
  id: number;
  institutionId: number;
  institutionCode: string;
  institutionNameEn: string;
  institutionNameSi: string;
  institutionNameTa?: string;
  district: string;
  financialYearId: number;
  yearCode: string;
  month: number;
  bankAccountId: number;
  bankName: string;
  accountNumber: string;
  cashBookBalance: string;
  bankStatementBalance: string;
  unpresentedCheques: string;
  unrealizedDeposits: string;
  reconciledBalance: string;
  remarks: string;
  documentId: number | null;
  documentFilename: string | null;
  status: string;
  version: number;
  submittedAt: string;
  reviewComments: string;
}

interface MatrixRow {
  institutionId: number;
  institutionCode: string;
  nameEn: string;
  nameSi: string;
  nameTa?: string;
  district: string;
  required?: boolean;
  months: Record<number, string>;
}

interface BankRecProps {
  lang: Lang;
  user: AuthUser;
  years: FinancialYear[];
  selectedYearId: number | null;
  selectedMonth: number;
}

export const BankReconciliationModule: React.FC<BankRecProps> = ({
  lang,
  user,
  years,
  selectedYearId,
  selectedMonth,
}) => {
  const t = translations[lang];
  const [viewMode, setViewMode] = useState<'list' | 'matrix'>('list');
  const [records, setRecords] = useState<BankRecRecord[]>([]);
  const [matrix, setMatrix] = useState<MatrixRow[]>([]);
  const [matrixSummary, setMatrixSummary] = useState<{
    requiredInstitutionsCount: number;
    overallCompliancePercent: number | null;
  }>({ requiredInstitutionsCount: 0, overallCompliancePercent: null });
  const [institutions, setInstitutions] = useState<InstitutionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [districtFilter, setDistrictFilter] = useState('all');

  const [showSubmitForm, setShowSubmitForm] = useState(false);
  const [resubmitTarget, setResubmitTarget] = useState<BankRecRecord | null>(null);
  const [reviewTarget, setReviewTarget] = useState<BankRecRecord | null>(null);
  const [reviewComments, setReviewComments] = useState('');
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [form, setForm] = useState({
    institutionId: user.institutionId ? String(user.institutionId) : '',
    financialYearId: selectedYearId ? String(selectedYearId) : '',
    month: String(selectedMonth || 11),
    bankAccountId: '',
    cashBookBalance: '0.00',
    bankStatementBalance: '0.00',
    unpresentedCheques: '0.00',
    unrealizedDeposits: '0.00',
    remarks: '',
    documentId: null as number | null,
    documentFilename: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (selectedYearId) params.set('financialYearId', String(selectedYearId));
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (districtFilter !== 'all') params.set('district', districtFilter);

      const [recRes, matRes, instRes] = await Promise.all([
        authFetch(`/api/bank-reconciliations?${params.toString()}`),
        authFetch(
          `/api/bank-reconciliations/matrix${
            selectedYearId ? `?financialYearId=${selectedYearId}` : ''
          }`,
        ),
        authFetch('/api/institutions'),
      ]);

      if (recRes.ok) {
        const rJson = await recRes.json();
        setRecords(rJson.reconciliations || []);
      }
      if (matRes.ok) {
        const mJson = await matRes.json();
        setMatrix(mJson.matrix || []);
        setMatrixSummary({
          requiredInstitutionsCount: mJson.requiredInstitutionsCount ?? 0,
          overallCompliancePercent:
            mJson.overallCompliancePercent === undefined ? null : mJson.overallCompliancePercent,
        });
      }
      if (instRes.ok) {
        const iJson = await instRes.json();
        const instList: InstitutionRecord[] = iJson.institutions || [];
        setInstitutions(instList);
        if (!form.institutionId && instList.length > 0) {
          const defaultInst =
            instList.find((i) => i.id === user.institutionId) || instList[0];
          setForm((f) => ({
            ...f,
            institutionId: String(defaultInst.id),
            bankAccountId: defaultInst.bankAccounts?.[0]?.id
              ? String(defaultInst.bankAccounts[0].id)
              : '',
          }));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load bank reconciliations');
    } finally {
      setLoading(false);
    }
  }, [selectedYearId, statusFilter, districtFilter, user.institutionId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (selectedYearId) {
      setForm((f) => ({ ...f, financialYearId: String(selectedYearId) }));
    }
  }, [selectedYearId]);

  const activeInstObj = institutions.find((i) => String(i.id) === form.institutionId);
  const availableBankAccounts = activeInstObj?.bankAccounts || [];

  let computedReconciled = '0.00';
  try {
    computedReconciled = computeReconciledBalance({
      bankStatementBalance: form.bankStatementBalance || '0',
      unpresentedCheques: form.unpresentedCheques || '0',
      unrealizedDeposits: form.unrealizedDeposits || '0',
    });
  } catch {
    computedReconciled = '0.00';
  }

  const hasValidZip = Boolean(
    form.documentId && isValidZipDocumentMeta({ originalFilename: form.documentFilename }),
  );

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setError(
        pickLang(lang, {
          si: 'බැංකු සැසඳුම ඉදිරිපත් කිරීම සඳහා .zip ගොනුවක් පමණක් තෝරා උඩුගත කළ යුතුය.',
          ta: 'வங்கி இணக்கக் கூற்றைச் சமர்ப்பிக்க .zip கோப்பை மட்டுமே பதிவேற்ற வேண்டும்.',
          en: 'Only a .zip archive file is allowed for bank reconciliation submissions.',
        }),
      );
      e.target.value = '';
      return;
    }
    setUploading(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('moduleType', 'bank_reconciliation');
      if (form.institutionId) fd.append('institutionId', form.institutionId);

      const res = await authFetch('/api/documents/upload', {
        method: 'POST',
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Upload failed');
      setForm((f) => ({
        ...f,
        documentId: json.document.id,
        documentFilename: json.document.originalFilename,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Document upload failed');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  async function handleSubmitReconciliation(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    if (!hasValidZip) {
      setError(
        pickLang(lang, {
          si: 'ZIP ගොනුව (.zip) උඩුගත කිරීමෙන් තොරව බැංකු සැසඳුම ඉදිරිපත් කළ නොහැක.',
          ta: 'ZIP கோப்பை (.zip) பதிவேற்றாமல் வங்கி இணக்கத்தைச் சமர்ப்பிக்க முடியாது.',
          en: 'You must upload a supporting .zip archive before submitting the bank reconciliation.',
        }),
      );
      return;
    }
    try {
      const endpoint = resubmitTarget
        ? `/api/bank-reconciliations/${resubmitTarget.id}/resubmit`
        : '/api/bank-reconciliations';
      const method = resubmitTarget ? 'PUT' : 'POST';

      const res = await authFetch(endpoint, {
        method,
        body: JSON.stringify({
          institutionId: Number(form.institutionId),
          financialYearId: Number(form.financialYearId || years[0]?.id),
          month: Number(form.month),
          bankAccountId: Number(form.bankAccountId),
          cashBookBalance: form.cashBookBalance,
          bankStatementBalance: form.bankStatementBalance,
          unpresentedCheques: form.unpresentedCheques,
          unrealizedDeposits: form.unrealizedDeposits,
          remarks: form.remarks,
          documentId: form.documentId,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Submission failed');
      setShowSubmitForm(false);
      setResubmitTarget(null);
      setForm((f) => ({
        ...f,
        remarks: '',
        documentId: null,
        documentFilename: '',
      }));
      setMessage(
        pickLang(lang, {
          si: 'බැංකු සැසඳුම් ප්‍රකාශනය සාර්ථකව ඉදිරිපත් කරන ලදී.',
          ta: 'வங்கி இணக்கக் கூற்று வெற்றிகரமாக சமர்ப்பிக்கப்பட்டது.',
          en: 'Bank reconciliation submitted successfully.',
        }),
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission error');
    }
  }

  async function handleReviewDecision(status: 'under_review' | 'approved' | 'returned_for_correction') {
    if (!reviewTarget) return;
    setError('');
    try {
      const res = await authFetch(`/api/bank-reconciliations/${reviewTarget.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ status, reviewComments }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Review failed');
      setReviewTarget(null);
      setReviewComments('');
      setMessage(
        pickLang(lang, {
          si: 'සමාලෝචන තීරණය සටහන් කරන ලදී.',
          ta: 'மீளாய்வு முடிவு பதிவு செய்யப்பட்டது.',
          en: 'Review decision recorded.',
        }),
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Review error');
    }
  }

  async function handleDownloadAttachment(docId: number, filename: string) {
    const res = await authFetch(`/api/documents/${docId}/download`);
    if (!res.ok) {
      setError('Unable to download private document.');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportFilteredExcel() {
    const rows = records.map((r) => ({
      Code: r.institutionCode,
      Institution: pickLang(lang, {
        si: r.institutionNameSi,
        ta: r.institutionNameTa,
        en: r.institutionNameEn,
      }),
      Year: r.yearCode,
      Month: getMonthName(r.month, lang),
      Bank: `${r.bankName} (${r.accountNumber})`,
      'Cash Book (LKR)': r.cashBookBalance,
      'Bank Statement (LKR)': r.bankStatementBalance,
      'Reconciled (LKR)': r.reconciledBalance,
      Status: r.status,
      Version: r.version,
      'Submitted Date & Time': formatSubmittedDateTime(r.submittedAt),
    }));
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, 'Bank_Reconciliations');
    XLSX.writeFile(wb, 'UPFMS_Bank_Reconciliations.xlsx');
  }

  const canReview = user.primaryRole === 'super_admin' || user.primaryRole === 'financial_officer';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#0B1F3A]">{t.portal.bankRec}</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {pickLang(lang, {
              si: 'මාසික බැංකු සැසඳුම් ඉදිරිපත් කිරීම, අනුකූලතා වගුව සහ සමාලෝචන කළමනාකරණය',
              ta: 'மாதாந்த வங்கி இணக்க சமர்ப்பிப்புகள், இணக்க அட்டவணை மற்றும் அதிகாரி மீளாய்வு',
              en: 'Monthly bank reconciliation submissions, 12-month compliance matrix, and officer review',
            })}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex bg-slate-100 p-1 rounded border border-slate-200">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded ${
                viewMode === 'list' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
              }`}
            >
              <ListChecks className="w-3.5 h-3.5" />
              <span>
                {pickLang(lang, { si: 'වාර්තා ලැයිස්තුව', ta: 'சமர்ப்பிப்புகள்', en: 'Submissions' })}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('matrix')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded ${
                viewMode === 'matrix' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
              }`}
            >
              <Grid3X3 className="w-3.5 h-3.5" />
              <span>
                {pickLang(lang, {
                  si: 'මාසික අනුකූලතා වගුව',
                  ta: 'மாதாந்த இணக்க அட்டவணை',
                  en: 'Compliance Matrix',
                })}
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={exportFilteredExcel}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t.portal.exportExcel}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setResubmitTarget(null);
              setError('');
              setForm((f) => ({
                ...f,
                remarks: '',
                documentId: null,
                documentFilename: '',
              }));
              setShowSubmitForm((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>
              {pickLang(lang, {
                si: 'නව සැසඳුමක් ඉදිරිපත් කරන්න',
                ta: 'வங்கி இணக்கத்தைச் சமர்ப்பி',
                en: 'Submit Reconciliation',
              })}
            </span>
          </button>
        </div>
      </div>

      {message && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800">
          {message}
        </div>
      )}
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">
          {error}
        </div>
      )}

      {/* Submission / Resubmission Form */}
      {showSubmitForm && (
        <form
          onSubmit={handleSubmitReconciliation}
          className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
        >
          <h2 className="text-base font-semibold text-[#0B1F3A]">
            {resubmitTarget
              ? pickLang(lang, {
                  si: `නිවැරදි කළ බැංකු සැසඳුම නැවත ඉදිරිපත් කිරීම (v${resubmitTarget.version + 1})`,
                  ta: `திருத்தப்பட்ட வங்கி இணக்கத்தை மீண்டும் சமர்ப்பிக்கவும் (v${resubmitTarget.version + 1})`,
                  en: `Resubmit Corrected Reconciliation (v${resubmitTarget.version + 1})`,
                })
              : pickLang(lang, {
                  si: 'මාසික බැංකු සැසඳුම් ප්‍රකාශනය ඉදිරිපත් කිරීම',
                  ta: 'மாதாந்த வங்கி இணக்கக் கூற்றைச் சமர்ப்பித்தல்',
                  en: 'Submit Monthly Bank Reconciliation Statement',
                })}
          </h2>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
            {user.primaryRole !== 'institution_user' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {pickLang(lang, { si: 'ආයතනය', ta: 'நிறுவனம்', en: 'Institution' })} *
                </label>
                <select
                  disabled={Boolean(resubmitTarget)}
                  value={form.institutionId}
                  onChange={(e) => {
                    const inst = institutions.find((i) => String(i.id) === e.target.value);
                    setForm({
                      ...form,
                      institutionId: e.target.value,
                      bankAccountId: inst?.bankAccounts?.[0]?.id
                        ? String(inst.bankAccounts[0].id)
                        : '',
                    });
                  }}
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
                {t.portal.financialYear} *
              </label>
              <select
                disabled={Boolean(resubmitTarget)}
                value={form.financialYearId}
                onChange={(e) => setForm({ ...form, financialYearId: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                {years.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.yearCode}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t.portal.reportingMonth} *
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
                {pickLang(lang, { si: 'බැංකු ගිණුම', ta: 'வங்கிக் கணக்கு', en: 'Bank Account' })} *
              </label>
              <select
                required
                disabled={Boolean(resubmitTarget)}
                value={form.bankAccountId}
                onChange={(e) => setForm({ ...form, bankAccountId: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                <option value="">
                  {pickLang(lang, { si: '-- තෝරන්න --', ta: '-- தெரிவு செய்க --', en: '-- Select --' })}
                </option>
                {availableBankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bankName} · {b.accountNumber}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'මුදල් පොතේ ශේෂය (LKR)',
                  ta: 'காசுப் புத்தக இருப்பு (LKR)',
                  en: 'Cash Book Balance (LKR)',
                })}
              </label>
              <input
                required
                type="number"
                step="0.01"
                value={form.cashBookBalance}
                onChange={(e) => setForm({ ...form, cashBookBalance: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'බැංකු ප්‍රකාශන ශේෂය (LKR)',
                  ta: 'வங்கிக் கூற்று இருப்பு (LKR)',
                  en: 'Bank Statement Balance (LKR)',
                })}
              </label>
              <input
                required
                type="number"
                step="0.01"
                value={form.bankStatementBalance}
                onChange={(e) => setForm({ ...form, bankStatementBalance: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'අඩු: ඉදිරිපත් නොකළ චෙක්පත්',
                  ta: 'கழிக்க: சமர்ப்பிக்கப்படாத காசோலைகள்',
                  en: 'Less: Unpresented Cheques',
                })}
              </label>
              <input
                required
                type="number"
                step="0.01"
                value={form.unpresentedCheques}
                onChange={(e) => setForm({ ...form, unpresentedCheques: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'එකතු: නොලැබුණු තැන්පතු',
                  ta: 'கூட்டுக: தீர்வையாகாத வைப்புகள்',
                  en: 'Add: Unrealized Deposits',
                })}
              </label>
              <input
                required
                type="number"
                step="0.01"
                value={form.unrealizedDeposits}
                onChange={(e) => setForm({ ...form, unrealizedDeposits: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 p-4 bg-slate-50 border border-slate-200 rounded">
            <div className="text-sm">
              <span className="text-slate-600">
                {pickLang(lang, {
                  si: 'ගණනය කළ සැසඳුම් ශේෂය:',
                  ta: 'கணக்கிடப்பட்ட இணக்க இருப்பு:',
                  en: 'Computed Reconciled Balance:',
                })}{' '}
              </span>
              <span className="font-mono-num font-bold text-[#0B1F3A]">
                {formatLkr(computedReconciled)}
              </span>
            </div>
            <div className="flex flex-col items-end gap-1">
              <label
                className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded cursor-pointer border ${
                  hasValidZip
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900 hover:bg-emerald-100'
                    : 'bg-white border-amber-400 text-[#0B1F3A] hover:bg-amber-50'
                }`}
              >
                <FileUp className="w-4 h-4" />
                <span>
                  {uploading
                    ? pickLang(lang, { si: 'ZIP උඩුගත වෙමින්...', ta: 'ZIP பதிவேற்றுகிறது...', en: 'Uploading ZIP...' })
                    : hasValidZip
                    ? `${form.documentFilename} ✓`
                    : pickLang(lang, {
                        si: 'බැංකු සැසඳුම් ZIP ගොනුව උඩුගත කරන්න (.zip) *',
                        ta: 'வங்கி இணக்க ZIP கோப்பை பதிவேற்றவும் (.zip) *',
                        en: 'Upload Supporting ZIP (.zip) *',
                      })}
                </span>
                <input
                  type="file"
                  accept=".zip,application/zip,application/x-zip-compressed"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
              {!hasValidZip && (
                <span className="text-[11px] font-medium text-amber-700">
                  {pickLang(lang, {
                    si: 'ඉදිරියට යෑමට .zip ගොනුව උඩුගත කිරීම අනිවාර්ය වේ.',
                    ta: 'தொடர .zip கோப்பைப் பதிவேற்றுவது கட்டாயமாகும்.',
                    en: 'Uploading a .zip archive is mandatory before submitting.',
                  })}
                </span>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {pickLang(lang, { si: 'සටහන්', ta: 'குறிப்புகள்', en: 'Remarks' })}
            </label>
            <input
              value={form.remarks}
              onChange={(e) => setForm({ ...form, remarks: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowSubmitForm(false);
                setResubmitTarget(null);
              }}
              className="px-4 py-2 text-xs font-medium border border-slate-300 rounded cursor-pointer"
            >
              {t.portal.cancel}
            </button>
            <button
              type="submit"
              disabled={uploading || !hasValidZip}
              className="px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {resubmitTarget ? t.portal.resubmit : t.portal.submit}
            </button>
          </div>
        </form>
      )}

      {/* List View vs Compliance Matrix */}
      {viewMode === 'list' ? (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded bg-white"
            >
              <option value="all">{t.portal.allStatuses}</option>
              <option value="submitted">{t.statuses.submitted}</option>
              <option value="under_review">{t.statuses.under_review}</option>
              <option value="approved">{t.statuses.approved}</option>
              <option value="returned_for_correction">{t.statuses.returned_for_correction}</option>
              <option value="resubmitted">{t.statuses.resubmitted}</option>
            </select>
            {user.primaryRole !== 'institution_user' && (
              <select
                value={districtFilter}
                onChange={(e) => setDistrictFilter(e.target.value)}
                className="px-3 py-2 text-sm border border-slate-300 rounded bg-white"
              >
                <option value="all">{t.portal.allDistricts}</option>
                <option value="Badulla">Badulla</option>
                <option value="Monaragala">Monaragala</option>
              </select>
            )}
          </div>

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
                      {pickLang(lang, { si: 'මාසය', ta: 'மாதம்', en: 'Month' })}
                    </th>
                    <th className="py-3 px-4">
                      {pickLang(lang, {
                        si: 'ඉදිරිපත් කළ දිනය හා වේලාව',
                        ta: 'சமர்ப்பித்த திகதி & நேரம்',
                        en: 'Submitted Date & Time',
                      })}
                    </th>
                    <th className="py-3 px-4">
                      {pickLang(lang, { si: 'බැංකු ගිණුම', ta: 'கணக்கு', en: 'Account' })}
                    </th>
                    <th className="py-3 px-4 text-right">
                      {pickLang(lang, { si: 'මුදල් පොත', ta: 'காசுப் புத்தகம்', en: 'Cash Book' })}
                    </th>
                    <th className="py-3 px-4 text-right">
                      {pickLang(lang, { si: 'සැසඳුම් ශේෂය', ta: 'இணக்கப்பட்ட இருப்பு', en: 'Reconciled' })}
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
                        <div className="text-xs text-slate-500 font-mono-num">
                          {r.institutionCode} · v{r.version}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        {r.yearCode} · {getMonthName(r.month, lang)}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono-num text-slate-700 whitespace-nowrap">
                        {formatSubmittedDateTime(r.submittedAt)}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono-num text-slate-700">
                        {r.bankName} · {r.accountNumber}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num text-xs">
                        {formatLkr(r.cashBookBalance, false)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num text-xs font-semibold text-[#0B1F3A]">
                        {formatLkr(r.reconciledBalance, false)}
                      </td>
                      <td className="py-3 px-4">
                        <StatusIndicator status={r.status} lang={lang} />
                        {r.reviewComments && (
                          <div className="text-xs text-slate-500 mt-0.5 max-w-[220px] truncate">
                            {r.reviewComments}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                        {r.documentId && (
                          <button
                            type="button"
                            onClick={() =>
                              handleDownloadAttachment(
                                r.documentId!,
                                r.documentFilename || `bank_rec_${r.id}.zip`,
                              )
                            }
                            className="px-2.5 py-1 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                          >
                            {pickLang(lang, { si: 'ගොනුව', ta: 'கோப்பு', en: 'File' })}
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
                                bankAccountId: String(r.bankAccountId),
                                cashBookBalance: r.cashBookBalance,
                                bankStatementBalance: r.bankStatementBalance,
                                unpresentedCheques: r.unpresentedCheques,
                                unrealizedDeposits: r.unrealizedDeposits,
                                remarks: r.remarks,
                                documentId: r.documentId,
                                documentFilename: r.documentFilename || '',
                              });
                              setShowSubmitForm(true);
                            }}
                            className="px-2.5 py-1 text-xs font-semibold bg-amber-600 text-white rounded hover:bg-amber-700 cursor-pointer"
                          >
                            {t.portal.resubmit}
                          </button>
                        )}
                        {canReview && (
                          <button
                            type="button"
                            onClick={() => {
                              setReviewTarget(r);
                              setReviewComments(r.reviewComments || '');
                            }}
                            className="px-2.5 py-1 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer"
                          >
                            {pickLang(lang, { si: 'සමාලෝචනය', ta: 'மீளாய்வு', en: 'Review' })}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : (
        /* Month-by-Month Compliance Matrix */
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-600">
              {pickLang(lang, {
                si: 'අදාළ ආයතන (බැංකු සැසඳුම් අවශ්‍ය):',
                ta: 'சமர்ப்பிக்க வேண்டிய நிறுவனங்கள்:',
                en: 'Required Institutions:',
              })}{' '}
              <strong className="font-mono-num text-[#0B1F3A]">
                {matrixSummary.requiredInstitutionsCount}
              </strong>
            </span>
            <span className="text-slate-600">
              {pickLang(lang, {
                si: 'සමස්ත අනුකූලතා ප්‍රතිශතය:',
                ta: 'மொத்த இணக்க சதவீதம்:',
                en: 'Overall Compliance:',
              })}{' '}
              <strong className="font-mono-num text-emerald-700">
                {matrixSummary.requiredInstitutionsCount === 0 ||
                matrixSummary.overallCompliancePercent === null
                  ? 'N/A'
                  : `${matrixSummary.overallCompliancePercent}%`}
              </strong>
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-3 sticky left-0 bg-slate-50">
                    {pickLang(lang, { si: 'ආයතනය', ta: 'நிறுவனம்', en: 'Institution' })}
                  </th>
                  {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                    <th key={m} className="py-3 px-2 text-center font-mono-num">
                      M{m}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {matrix.map((row) => (
                  <tr key={row.institutionId} className={row.required === false ? 'bg-slate-50/60' : ''}>
                    <td className="py-2.5 px-3 sticky left-0 bg-white font-medium text-slate-900 min-w-[210px]">
                      <div className="flex items-center gap-2">
                        <span>{pickLang(lang, { si: row.nameSi, ta: row.nameTa, en: row.nameEn })}</span>
                        {row.required === false && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-normal bg-slate-100 text-slate-500">
                            {pickLang(lang, { si: 'නිදහස්', ta: 'விலக்கு', en: 'Exempt' })}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono-num">
                        {row.institutionCode}
                      </div>
                    </td>
                    {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => {
                      const st = row.months[m] || (row.required === false ? 'not_required' : 'not_submitted');
                      const cellClass =
                        st === 'approved'
                          ? 'bg-emerald-50 text-emerald-800'
                          : st === 'submitted' || st === 'resubmitted'
                          ? 'bg-sky-50 text-sky-800'
                          : st === 'under_review'
                          ? 'bg-amber-50 text-amber-800'
                          : st === 'returned_for_correction'
                          ? 'bg-orange-50 text-orange-800'
                          : st === 'not_required'
                          ? 'bg-slate-100 text-slate-400'
                          : 'bg-slate-50 text-slate-400';
                      const shortLabel =
                        st === 'approved'
                          ? 'APP'
                          : st === 'submitted'
                          ? 'SUB'
                          : st === 'resubmitted'
                          ? 'RES'
                          : st === 'under_review'
                          ? 'REV'
                          : st === 'returned_for_correction'
                          ? 'RET'
                          : st === 'not_required'
                          ? 'N/A'
                          : '—';
                      return (
                        <td key={m} className="py-2 px-1 text-center">
                          <span
                            title={st}
                            className={`inline-block w-10 py-1 rounded font-mono-num font-semibold text-[11px] ${cellClass}`}
                          >
                            {shortLabel}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Officer Review Modal */}
      {reviewTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-6 space-y-4">
            <h3 className="text-base font-semibold text-[#0B1F3A]">
              {pickLang(lang, {
                si: 'බැංකු සැසඳුම් සමාලෝචනය',
                ta: 'வங்கி இணக்க மீளாய்வு',
                en: 'Review Bank Reconciliation',
              })}
            </h3>
            <div className="text-xs text-slate-600 space-y-1 bg-slate-50 p-3 rounded border border-slate-200">
              <div className="font-semibold text-slate-900">
                {reviewTarget.institutionCode} ·{' '}
                {pickLang(lang, {
                  si: reviewTarget.institutionNameSi,
                  ta: reviewTarget.institutionNameTa,
                  en: reviewTarget.institutionNameEn,
                })}
              </div>
              <div className="font-mono-num">
                {reviewTarget.yearCode} · {getMonthName(reviewTarget.month, lang)} ·{' '}
                {pickLang(lang, { si: 'සැසඳුම් ශේෂය', ta: 'இணக்கப்பட்ட இருப்பு', en: 'Reconciled' })}:{' '}
                {formatLkr(reviewTarget.reconciledBalance)}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'සමාලෝචන සටහන් / නිවැරදි කිරීම් උපදෙස්',
                  ta: 'மீளாய்வு கருத்துக்கள் / திருத்த அறிவுறுத்தல்கள்',
                  en: 'Review Comments',
                })}
              </label>
              <textarea
                rows={3}
                value={reviewComments}
                onChange={(e) => setReviewComments(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="px-3 py-2 text-xs font-medium border border-slate-300 rounded"
              >
                {t.portal.cancel}
              </button>
              <button
                type="button"
                onClick={() => handleReviewDecision('under_review')}
                className="px-3 py-2 text-xs font-medium bg-amber-100 text-amber-900 rounded hover:bg-amber-200"
              >
                {t.portal.underReview}
              </button>
              <button
                type="button"
                onClick={() => handleReviewDecision('returned_for_correction')}
                className="px-3 py-2 text-xs font-semibold bg-orange-600 text-white rounded hover:bg-orange-700"
              >
                {t.portal.returnCorrection}
              </button>
              <button
                type="button"
                onClick={() => handleReviewDecision('approved')}
                className="px-3 py-2 text-xs font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800"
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

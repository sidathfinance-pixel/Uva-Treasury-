import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Download,
  FileUp,
  Plus,
  Send,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';
import { addMoney, formatLkr, fromCents, toCents } from '../../lib/financial.ts';
import { getMonthName, pickLang, translations, type Lang } from '../../i18n/translations.ts';
import type { AuthUser, FinancialYear, InstitutionRecord } from '../../types/upfms.ts';
import { StatusIndicator } from '../StatusBadge.tsx';

interface AdvanceBRecord {
  id: number;
  institutionId: number;
  institutionCode: string;
  institutionNameEn: string;
  institutionNameSi: string;
  institutionNameTa?: string;
  financialYearId: number;
  yearCode: string;
  month: number;
  advanceAccountCode: string;
  accountTitleEn: string;
  accountTitleSi: string;
  accountTitleTa: string;
  authorizedDebitLimit: string;
  openingBalance: string;
  monthlyDebits: string;
  monthlyCredits: string;
  closingBalance: string;
  activeBorrowersCount: number;
  overdueRecoveriesAmount: string;
  reconciledWithTreasury: boolean;
  remarks: string;
  documentId: number | null;
  documentFilename: string | null;
  status: string;
  reviewComments: string;
}

interface MissingInstitution {
  id: number;
  institutionCode: string;
  nameEn: string;
  nameSi: string;
  nameTa?: string;
  district: string;
}

interface AdvanceBAccountProps {
  lang: Lang;
  user: AuthUser;
  years: FinancialYear[];
  selectedYearId: number | null;
  selectedMonth: number;
}

export const AdvanceBAccountModule: React.FC<AdvanceBAccountProps> = ({
  lang,
  user,
  years,
  selectedYearId,
  selectedMonth,
}) => {
  const t = translations[lang];
  const [records, setRecords] = useState<AdvanceBRecord[]>([]);
  const [missingInstitutions, setMissingInstitutions] = useState<MissingInstitution[]>([]);
  const [compliance, setCompliance] = useState<{
    requiredCount: number;
    submittedRequiredCount: number;
    compliancePercent: number | null;
  }>({ requiredCount: 0, submittedRequiredCount: 0, compliancePercent: null });
  const [institutions, setInstitutions] = useState<InstitutionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [resubmitTarget, setResubmitTarget] = useState<AdvanceBRecord | null>(null);
  const [reviewTarget, setReviewTarget] = useState<AdvanceBRecord | null>(null);
  const [reviewComments, setReviewComments] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [customRequestNote, setCustomRequestNote] = useState('');
  const [requestingKey, setRequestingKey] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [form, setForm] = useState({
    institutionId: user.institutionId ? String(user.institutionId) : '',
    financialYearId: selectedYearId ? String(selectedYearId) : '',
    month: String(selectedMonth || 11),
    advanceAccountCode: 'ADV-B-30101',
    accountTitleEn: "Public Officers' Advance Account 'B'",
    accountTitleSi: "රාජ්‍ය නිලධාරීන්ගේ අත්තිකාරම් 'බී' ගිණුම",
    accountTitleTa: "அரச உத்தியோகத்தர் முற்பணம் 'B' கணக்கு",
    authorizedDebitLimit: '15000000.00',
    openingBalance: '0.00',
    monthlyDebits: '0.00',
    monthlyCredits: '0.00',
    activeBorrowersCount: '0',
    overdueRecoveriesAmount: '0.00',
    reconciledWithTreasury: true,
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

      const [aRes, iRes] = await Promise.all([
        authFetch(`/api/advance-b-accounts?${params.toString()}`),
        authFetch('/api/institutions'),
      ]);
      if (aRes.ok) {
        const json = await aRes.json();
        setRecords(json.advanceBAccounts || []);
        setMissingInstitutions(json.missingAdvanceBInstitutions || []);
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
      setError(err instanceof Error ? err.message : 'Failed to load Advance B account records');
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

  let computedClosing = '0.00';
  let exceedsDebitLimit = false;
  try {
    const closingCents =
      toCents(form.openingBalance || '0') +
      toCents(form.monthlyDebits || '0') -
      toCents(form.monthlyCredits || '0');
    computedClosing = fromCents(closingCents);
    exceedsDebitLimit = closingCents > toCents(form.authorizedDebitLimit || '0');
  } catch {
    computedClosing = '0.00';
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('moduleType', 'advance_b_account');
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
      a.download = filename || `advance_b_${docId}`;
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
        ? `/api/advance-b-accounts/${resubmitTarget.id}/resubmit`
        : '/api/advance-b-accounts';
      const res = await authFetch(url, {
        method: resubmitTarget ? 'PUT' : 'POST',
        body: JSON.stringify({
          institutionId: Number(form.institutionId),
          financialYearId: Number(form.financialYearId || years[0]?.id),
          month: Number(form.month),
          advanceAccountCode: form.advanceAccountCode,
          accountTitleEn: form.accountTitleEn,
          accountTitleSi: form.accountTitleSi,
          accountTitleTa: form.accountTitleTa,
          authorizedDebitLimit: form.authorizedDebitLimit,
          openingBalance: form.openingBalance,
          monthlyDebits: form.monthlyDebits,
          monthlyCredits: form.monthlyCredits,
          activeBorrowersCount: Number(form.activeBorrowersCount || 0),
          overdueRecoveriesAmount: form.overdueRecoveriesAmount,
          reconciledWithTreasury: form.reconciledWithTreasury,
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
          si: "අත්තිකාරම් 'බී' ගිණුම් තොරතුරු සාර්ථකව ඉදිරිපත් කරන ලදී.",
          ta: "முற்பணம் 'B' கணக்கு விபரங்கள் வெற்றிகரமாகச் சமர்ப்பிக்கப்பட்டன.",
          en: "Advance 'B' account return submitted successfully.",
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
      const res = await authFetch(`/api/advance-b-accounts/${reviewTarget.id}/review`, {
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

  async function handleRequestInformation(institutionId: number | null, remindAllPending = false) {
    const key = remindAllPending ? 'all' : String(institutionId);
    setRequestingKey(key);
    setError('');
    setMessage('');
    try {
      const res = await authFetch('/api/advance-b-accounts/remind', {
        method: 'POST',
        body: JSON.stringify({
          institutionId,
          month: selectedMonth || 11,
          remindAllPending,
          customMessage: customRequestNote.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Request dispatch failed');
      setMessage(
        pickLang(lang, {
          si: `ආයතන ${json.recipientsCount ?? 1} කින් අත්තිකාරම් 'බී' ගිණුම් තොරතුරු කැඳවීමේ දැනුම්දීම යවන ලදී.`,
          ta: `${json.recipientsCount ?? 1} நிறுவனங்களிடம் முற்பணம் 'B' கணக்கு விபரக் கோரிக்கை அனுப்பப்பட்டது.`,
          en: `Dispatched Advance 'B' information collection request to ${json.recipientsCount ?? 1} institution(s).`,
        }),
      );
      setCustomRequestNote('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to request information');
    } finally {
      setRequestingKey(null);
    }
  }

  const canManage = user.primaryRole === 'super_admin' || user.primaryRole === 'financial_officer';
  const totalClosingBalance = addMoney(...records.map((r) => r.closingBalance));
  const totalOverdueRecoveries = addMoney(...records.map((r) => r.overdueRecoveriesAmount));
  const limitExceededCount = records.filter(
    (r) => toCents(r.closingBalance) > toCents(r.authorizedDebitLimit),
  ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#0B1F3A]">{t.portal.advanceB}</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {pickLang(lang, {
              si: "රාජ්‍ය නිලධාරීන්ගේ අත්තිකාරම් 'බී' ගිණුම් තොරතුරු ගෙන්වා ගැනීම, හර සීමා පාලනය සහ අයකර ගැනීම් අධීක්ෂණය",
              ta: "அரச உத்தியோகத்தர் முற்பணம் 'B' கணக்கு விபரங்களைப் பெறுதல், வரவு வரம்பு மற்றும் மீள்பெறுதல் கண்காணிப்பு",
              en: "Collect monthly Public Officers' Advance Account 'B' returns, monitor authorized debit limits, and track overdue recoveries",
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
              si: "අත්තිකාරම් 'බී' තොරතුරු ඉදිරිපත් කරන්න",
              ta: "முற்பணம் 'B' விபரத்தைச் சமர்ப்பி",
              en: "Submit Advance 'B' Return",
            })}
          </span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">
            {pickLang(lang, {
              si: "මුළු අත්තිකාරම් 'බී' අවසන් ශේෂය",
              ta: "மொத்த முற்பணம் 'B' இறுதி இருப்பு",
              en: "Total Advance 'B' Closing Balance",
            })}
          </div>
          <div className="mt-1 text-lg font-bold font-mono-num text-[#0B1F3A]">
            {formatLkr(totalClosingBalance)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">
            {pickLang(lang, {
              si: 'හිඟ ණය අයකර ගැනීම්',
              ta: 'நிலுவையிலுள்ள கடன் மீள்பெறுதல்கள்',
              en: 'Overdue Loan Recoveries',
            })}
          </div>
          <div className="mt-1 text-lg font-bold font-mono-num text-amber-700">
            {formatLkr(totalOverdueRecoveries)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">
            {pickLang(lang, {
              si: 'අනුමත හර සීමාව ඉක්මවූ ගිණුම්',
              ta: 'அங்கீகரிக்கப்பட்ட வரம்பை மீறிய கணக்குகள்',
              en: 'Accounts Exceeding Debit Limit',
            })}
          </div>
          <div
            className={`mt-1 text-lg font-bold font-mono-num ${
              limitExceededCount > 0 ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            {limitExceededCount}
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
                  si: "අත්තිකාරම් 'බී' ගිණුම් කේතය",
                  ta: "முற்பணம் 'B' கணக்குக் குறியீடு",
                  en: "Advance 'B' Account Code",
                })}
              </label>
              <input
                required
                disabled={Boolean(resubmitTarget)}
                value={form.advanceAccountCode}
                onChange={(e) => setForm({ ...form, advanceAccountCode: e.target.value })}
                placeholder="ADV-B-30101"
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'අනුමත උපරිම හර සීමාව (LKR)',
                  ta: 'அங்கீகரிக்கப்பட்ட வரவு வரம்பு (LKR)',
                  en: 'Authorized Debit Limit (LKR)',
                })}
              </label>
              <input
                required
                type="number"
                step="0.01"
                value={form.authorizedDebitLimit}
                onChange={(e) => setForm({ ...form, authorizedDebitLimit: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'ආරම්භක හර ශේෂය (LKR)',
                  ta: 'ஆரம்ப இருப்பு (LKR)',
                  en: 'Opening Balance (LKR)',
                })}
              </label>
              <input
                required
                type="number"
                step="0.01"
                value={form.openingBalance}
                onChange={(e) => setForm({ ...form, openingBalance: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'මාසික හර (නව අත්තිකාරම් ගෙවීම් LKR)',
                  ta: 'மாதாந்த வரவு (வழங்கிய முற்பணம் LKR)',
                  en: 'Monthly Debits / Advances Paid (LKR)',
                })}
              </label>
              <input
                required
                type="number"
                step="0.01"
                value={form.monthlyDebits}
                onChange={(e) => setForm({ ...form, monthlyDebits: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'මාසික බැර (අයකර ගැනීම් LKR)',
                  ta: 'மாதாந்த செலவு (மீள்பெறுதல் LKR)',
                  en: 'Monthly Credits / Recoveries (LKR)',
                })}
              </label>
              <input
                required
                type="number"
                step="0.01"
                value={form.monthlyCredits}
                onChange={(e) => setForm({ ...form, monthlyCredits: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'සක්‍රීය ණයගැති නිලධාරීන් සංඛ්‍යාව',
                  ta: 'செயலில் உள்ள கடன்பட்ட உத்தியோகத்தர்கள்',
                  en: 'Active Borrowers Count',
                })}
              </label>
              <input
                type="number"
                min="0"
                value={form.activeBorrowersCount}
                onChange={(e) => setForm({ ...form, activeBorrowersCount: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'හිඟ අයකර ගැනීම් මුදල (LKR)',
                  ta: 'நிலுவை மீள்பெறுதல் தொகை (LKR)',
                  en: 'Overdue Recoveries (LKR)',
                })}
              </label>
              <input
                type="number"
                step="0.01"
                value={form.overdueRecoveriesAmount}
                onChange={(e) => setForm({ ...form, overdueRecoveriesAmount: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-50 border border-slate-200 rounded p-3 text-xs">
            <div>
              <span className="text-slate-600">
                {pickLang(lang, {
                  si: 'ගණනය කළ අවසන් ශේෂය: ',
                  ta: 'கணக்கிடப்பட்ட இறுதி இருப்பு: ',
                  en: 'Computed Closing Balance: ',
                })}
              </span>
              <span
                className={`font-mono-num font-bold ${
                  exceedsDebitLimit ? 'text-rose-700' : 'text-[#0B1F3A]'
                }`}
              >
                {formatLkr(computedClosing)}
              </span>
              {exceedsDebitLimit && (
                <span className="ml-2 inline-flex items-center gap-1 text-rose-700 font-semibold">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  {pickLang(lang, {
                    si: 'හර සීමාව ඉක්මවා ඇත!',
                    ta: 'வரவு வரம்பை மீறியுள்ளது!',
                    en: 'Exceeds Authorized Limit!',
                  })}
                </span>
              )}
            </div>

            <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.reconciledWithTreasury}
                onChange={(e) => setForm({ ...form, reconciledWithTreasury: e.target.checked })}
              />
              <span>
                {pickLang(lang, {
                  si: 'පළාත් භාණ්ඩාගාර ලෙජරය සමඟ සැසඳා ඇත',
                  ta: 'மாகாண திறைசேரி கணக்கோடு இணக்கப்படுத்தப்பட்டது',
                  en: 'Reconciled with Treasury Advance Ledger',
                })}
              </span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <input
              placeholder={pickLang(lang, {
                si: 'සටහන් / සීමා ඉක්මවීම් පැහැදිලි කිරීම්',
                ta: 'குறிப்புகள் / விளக்கம்',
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
            si: `අත්තිකාරම් 'බී' වාර්තා ${records.length}`,
            ta: `${records.length} முற்பணம் 'B' பதிவுகள்`,
            en: `${records.length} Advance 'B' Records`,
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

      {/* Advance B Table */}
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
                  {pickLang(lang, { si: 'ගිණුම් කේතය', ta: 'கணக்குக் குறியீடு', en: 'Account Code' })}
                </th>
                <th className="py-3 px-4 text-right">
                  {pickLang(lang, { si: 'හර සීමාව', ta: 'வரம்பு', en: 'Debit Limit' })}
                </th>
                <th className="py-3 px-4 text-right">
                  {pickLang(lang, { si: 'මාසික හර / බැර', ta: 'வரவு / செலவு', en: 'Debits / Credits' })}
                </th>
                <th className="py-3 px-4 text-right">
                  {pickLang(lang, { si: 'අවසන් ශේෂය', ta: 'இறுதி இருப்பு', en: 'Closing Bal.' })}
                </th>
                <th className="py-3 px-4 text-right">
                  {pickLang(lang, { si: 'හිඟ අයකරගැනීම්', ta: 'நிலுவை மீட்பு', en: 'Overdue' })}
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
              {records.map((r) => {
                const overLimit = toCents(r.closingBalance) > toCents(r.authorizedDebitLimit);
                return (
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
                        {r.institutionCode} · {getMonthName(r.month, lang)}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div className="font-mono-num font-semibold text-[#0B1F3A]">
                        {r.advanceAccountCode}
                      </div>
                      <div className="text-slate-500">
                        {r.activeBorrowersCount}{' '}
                        {pickLang(lang, { si: 'නිලධාරීන්', ta: 'உத்தியோகத்தர்கள்', en: 'borrowers' })}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-xs text-slate-700">
                      {formatLkr(r.authorizedDebitLimit, false)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-xs">
                      <div className="text-slate-700">+{formatLkr(r.monthlyDebits, false)}</div>
                      <div className="text-emerald-700">-{formatLkr(r.monthlyCredits, false)}</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-xs">
                      <div className={`font-semibold ${overLimit ? 'text-rose-700' : 'text-[#0B1F3A]'}`}>
                        {formatLkr(r.closingBalance, false)}
                      </div>
                      {overLimit && (
                        <div className="text-[11px] font-medium text-rose-600">
                          {pickLang(lang, {
                            si: 'සීමාව ඉක්මවා ඇත',
                            ta: 'வரம்பு மீறியது',
                            en: 'Over Limit',
                          })}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-xs font-semibold text-amber-700">
                      {formatLkr(r.overdueRecoveriesAmount, false)}
                    </td>
                    <td className="py-3 px-4">
                      <StatusIndicator status={r.status} lang={lang} />
                    </td>
                    <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                      {r.documentId && (
                        <button
                          type="button"
                          onClick={() =>
                            handleDownloadDocument(r.documentId!, r.documentFilename || 'advance_b.pdf')
                          }
                          className="inline-flex items-center p-1.5 border border-slate-300 rounded text-slate-600 hover:bg-slate-100"
                          title={t.portal.downloadDoc}
                        >
                          <Download className="w-3.5 h-3.5" />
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
                              advanceAccountCode: r.advanceAccountCode,
                              accountTitleEn: r.accountTitleEn,
                              accountTitleSi: r.accountTitleSi,
                              accountTitleTa: r.accountTitleTa,
                              authorizedDebitLimit: r.authorizedDebitLimit,
                              openingBalance: r.openingBalance,
                              monthlyDebits: r.monthlyDebits,
                              monthlyCredits: r.monthlyCredits,
                              activeBorrowersCount: String(r.activeBorrowersCount),
                              overdueRecoveriesAmount: r.overdueRecoveriesAmount,
                              reconciledWithTreasury: r.reconciledWithTreasury,
                              remarks: r.remarks,
                              documentId: r.documentId,
                              documentFilename: r.documentFilename || '',
                            });
                            setShowForm(true);
                          }}
                          className="px-2.5 py-1 text-xs font-semibold bg-amber-600 text-white rounded"
                        >
                          {t.portal.resubmit}
                        </button>
                      )}
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => {
                            setReviewTarget(r);
                            setReviewComments(r.reviewComments || '');
                          }}
                          className="px-2.5 py-1 text-xs font-semibold bg-[#0B1F3A] text-white rounded"
                        >
                          {pickLang(lang, { si: 'සමාලෝචනය', ta: 'மீளாய்வு', en: 'Review' })}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Officer / Admin Request Advance 'B' Account Info Panel */}
      {canManage && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-[#0B1F3A] flex items-center gap-2">
                <BellRing className="w-4 h-4 text-[#B47B09]" />
                <span>
                  {pickLang(lang, {
                    si: `අත්තිකාරම් 'බී' ගිණුම් තොරතුරු ගෙන්වා ගැනීම (${getMonthName(selectedMonth || 11, 'si')})`,
                    ta: `முற்பணம் 'B' கணக்கு விபரங்களைக் கோருதல் (${getMonthName(selectedMonth || 11, 'ta')})`,
                    en: `Request Advance 'B' Account Information (${getMonthName(selectedMonth || 11, 'en')})`,
                  })}
                </span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {pickLang(lang, {
                  si: `අත්තිකාරම් 'බී' අවශ්‍ය ආයතන අතුරින් ඉදිරිපත් නොකළ ගණන: ${missingInstitutions.length} / ${compliance.requiredCount}`,
                  ta: `தேவையான நிறுவனங்களில் சமர்ப்பிக்காதவை: ${missingInstitutions.length} / ${compliance.requiredCount}`,
                  en: `Pending among required institutions: ${missingInstitutions.length} / ${compliance.requiredCount}`,
                })}
              </p>
            </div>

            {missingInstitutions.length > 0 && (
              <button
                type="button"
                disabled={requestingKey === 'all'}
                onClick={() => handleRequestInformation(null, true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#C69214] text-slate-950 rounded hover:bg-[#B47B09] cursor-pointer disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {pickLang(lang, {
                    si: 'සියලුම හිඟ ආයතනවලින් තොරතුරු කැඳවන්න',
                    ta: 'அனைத்து நிலுவை நிறுவனங்களிடமும் விபரம் கோரு',
                    en: 'Request From All Pending Institutions',
                  })}
                </span>
              </button>
            )}
          </div>

          <input
            type="text"
            value={customRequestNote}
            onChange={(e) => setCustomRequestNote(e.target.value)}
            placeholder={pickLang(lang, {
              si: "විකල්ප උපදෙස් (උදා: අත්තිකාරම් 'බී' ලෙජරය සහ හිඟ ණය ලැයිස්තුව අමුණා එවන්න)...",
              ta: "விருப்பமான கோரிக்கைக் குறிப்பு...",
              en: "Optional request instruction (leave blank for standard trilingual notice)...",
            })}
            className="w-full px-3 py-2 text-xs border border-slate-300 rounded"
          />

          {missingInstitutions.length === 0 ? (
            <div className="text-xs text-emerald-700 font-medium">
              {pickLang(lang, {
                si: "අත්තිකාරම් 'බී' වාර්තා අවශ්‍ය සියලුම ආයතන මෙම මාසයේ තොරතුරු ඉදිරිපත් කර ඇත.",
                ta: "சமர்ப்பிக்க வேண்டிய அனைத்து நிறுவனங்களும் இம்மாத முற்பணம் 'B' கணக்கு விபரங்களைச் சமர்ப்பித்துள்ளன.",
                en: "All required active institutions have submitted Advance 'B' account returns for this month.",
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
                      {pickLang(lang, { si: 'තොරතුරු කැඳවීම', ta: 'விபரக் கோரிக்கை', en: 'Request' })}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {missingInstitutions.map((inst) => (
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
                          disabled={requestingKey === String(inst.id)}
                          onClick={() => handleRequestInformation(inst.id, false)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-300 rounded text-[#0B1F3A] hover:bg-slate-50 cursor-pointer"
                        >
                          <BellRing className="w-3 h-3 text-[#B47B09]" />
                          <span>
                            {pickLang(lang, {
                              si: 'තොරතුරු කැඳවන්න',
                              ta: 'விபரம் கோரு',
                              en: 'Request Info',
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

      {reviewTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-semibold text-[#0B1F3A]">
              {pickLang(lang, {
                si: "අත්තිකාරම් 'බී' ගිණුම් සමාලෝචනය",
                ta: "முற்பணம் 'B' கணக்கு மீளாய்வு",
                en: "Review Advance 'B' Account Return",
              })}
            </h3>
            <div className="text-xs text-slate-600 bg-slate-50 p-3 rounded border border-slate-200 font-mono-num">
              {reviewTarget.institutionCode} · {reviewTarget.advanceAccountCode} · Closing:{' '}
              {formatLkr(reviewTarget.closingBalance)}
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

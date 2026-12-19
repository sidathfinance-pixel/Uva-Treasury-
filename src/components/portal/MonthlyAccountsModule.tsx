import React, { useCallback, useEffect, useState } from 'react';
import { Clock, Download, FileEdit, FileUp, Plus, ShieldCheck } from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';
import { formatLkr, isValidZipDocumentMeta, subtractMoney } from '../../lib/financial.ts';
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

interface MonthlyAcctRecord {
  id: number;
  institutionId: number;
  institutionCode: string;
  institutionNameEn: string;
  institutionNameSi: string;
  institutionNameTa?: string;
  financialYearId: number;
  yearCode: string;
  month: number;
  accountSummaryType: string;
  totalReceipts: string;
  totalExpenditure: string;
  closingBalance: string;
  remarks: string;
  documentId: number | null;
  documentFilename: string | null;
  status: string;
  version: number;
  revisionRequestStatus: string;
  revisionRequestReason: string;
  revisionRequestedAt: string | null;
  revisionDecisionComments: string;
  revisionDecisionAt: string | null;
  submittedAt: string;
  reviewedAt: string | null;
  reviewComments: string;
}

interface MonthlyAccountsProps {
  lang: Lang;
  user: AuthUser;
  years: FinancialYear[];
  selectedYearId: number | null;
  selectedMonth: number;
}

export const MonthlyAccountsModule: React.FC<MonthlyAccountsProps> = ({
  lang,
  user,
  years,
  selectedYearId,
  selectedMonth,
}) => {
  const t = translations[lang];
  const [accounts, setAccounts] = useState<MonthlyAcctRecord[]>([]);
  const [institutions, setInstitutions] = useState<InstitutionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [resubmitTarget, setResubmitTarget] = useState<MonthlyAcctRecord | null>(null);
  const [reviewTarget, setReviewTarget] = useState<MonthlyAcctRecord | null>(null);
  const [reviewComments, setReviewComments] = useState('');
  const [revisionReqTarget, setRevisionReqTarget] = useState<MonthlyAcctRecord | null>(null);
  const [revisionReason, setRevisionReason] = useState('');
  const [revisionDecideTarget, setRevisionDecideTarget] = useState<MonthlyAcctRecord | null>(null);
  const [revisionDecisionComments, setRevisionDecisionComments] = useState('');
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [form, setForm] = useState({
    institutionId: user.institutionId ? String(user.institutionId) : '',
    financialYearId: selectedYearId ? String(selectedYearId) : '',
    month: String(selectedMonth || 11),
    accountSummaryType: 'consolidated',
    totalReceipts: '0.00',
    totalExpenditure: '0.00',
    remarks: '',
    documentId: null as number | null,
    documentFilename: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [aRes, iRes] = await Promise.all([
        authFetch(
          `/api/monthly-accounts${selectedYearId ? `?financialYearId=${selectedYearId}` : ''}`,
        ),
        authFetch('/api/institutions'),
      ]);
      if (aRes.ok) {
        const json = await aRes.json();
        setAccounts(json.monthlyAccounts || []);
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
      setError(err instanceof Error ? err.message : 'Failed to load monthly accounts');
    } finally {
      setLoading(false);
    }
  }, [selectedYearId, user.institutionId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (selectedYearId) setForm((f) => ({ ...f, financialYearId: String(selectedYearId) }));
  }, [selectedYearId]);

  let computedBalance = '0.00';
  try {
    computedBalance = subtractMoney(form.totalReceipts || '0', form.totalExpenditure || '0');
  } catch {
    computedBalance = '0.00';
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
          si: 'මාසික ගිණුම් සාරාංශය ඉදිරිපත් කිරීම සඳහා .zip ගොනුවක් පමණක් තෝරා උඩුගත කළ යුතුය.',
          ta: 'மாதாந்த கணக்குச் சுருக்கத்தைச் சமர்ப்பிக்க .zip கோப்பை மட்டுமே பதிவேற்ற வேண்டும்.',
          en: 'Only a .zip archive file is allowed for monthly account summaries.',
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
      fd.append('moduleType', 'monthly_account');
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
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  async function handleDownloadDocument(docId: number, filename: string) {
    setError('');
    try {
      const res = await authFetch(`/api/documents/${docId}/download`);
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download file');
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    if (!hasValidZip) {
      setError(
        pickLang(lang, {
          si: 'ZIP ගොනුව (.zip) උඩුගත කිරීමෙන් තොරව මාසික ගිණුම් සාරාංශය ඉදිරිපත් කළ නොහැක.',
          ta: 'ZIP கோப்பை (.zip) பதிவேற்றாமல் மாதாந்த கணக்குச் சுருக்கத்தைச் சமர்ப்பிக்க முடியாது.',
          en: 'You must upload a supporting .zip archive before submitting the monthly account summary.',
        }),
      );
      return;
    }
    try {
      const url = resubmitTarget
        ? `/api/monthly-accounts/${resubmitTarget.id}/resubmit`
        : '/api/monthly-accounts';
      const res = await authFetch(url, {
        method: resubmitTarget ? 'PUT' : 'POST',
        body: JSON.stringify({
          institutionId: Number(form.institutionId),
          financialYearId: Number(form.financialYearId || years[0]?.id),
          month: Number(form.month),
          accountSummaryType: form.accountSummaryType,
          totalReceipts: form.totalReceipts,
          totalExpenditure: form.totalExpenditure,
          closingBalance: computedBalance,
          remarks: form.remarks,
          documentId: form.documentId,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Submission failed');
      setShowForm(false);
      setResubmitTarget(null);
      setForm((f) => ({
        ...f,
        remarks: '',
        documentId: null,
        documentFilename: '',
      }));
      setMessage(
        pickLang(lang, {
          si: resubmitTarget
            ? 'සංශෝධිත මාසික ගිණුම් සාරාංශය සාර්ථකව ඉදිරිපත් කරන ලදී.'
            : 'මාසික ගිණුම් සාරාංශය ඉදිරිපත් කරන ලදී.',
          ta: resubmitTarget
            ? 'திருத்தப்பட்ட மாதாந்த கணக்குச் சுருக்கம் சமர்ப்பிக்கப்பட்டது.'
            : 'மாதாந்த கணக்குச் சுருக்கம் சமர்ப்பிக்கப்பட்டது.',
          en: resubmitTarget
            ? 'Revised monthly account summary submitted.'
            : 'Monthly account summary submitted.',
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
      const res = await authFetch(`/api/monthly-accounts/${reviewTarget.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ status, reviewComments }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Review update failed');
      setReviewTarget(null);
      setReviewComments('');
      setMessage(
        pickLang(lang, {
          si: 'සමාලෝචන තීරණය සටහන් කරන ලදී.',
          ta: 'மீளாய்வு முடிவு பதிவு செய்யப்பட்டது.',
          en: 'Monthly account review decision recorded.',
        }),
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Review failed');
    }
  }

  async function handleSubmitRevisionRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!revisionReqTarget) return;
    setError('');
    setMessage('');
    try {
      const res = await authFetch(`/api/monthly-accounts/${revisionReqTarget.id}/request-revision`, {
        method: 'POST',
        body: JSON.stringify({ reason: revisionReason }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to submit revision request');
      setRevisionReqTarget(null);
      setRevisionReason('');
      setMessage(
        pickLang(lang, {
          si: 'නිවැරදි කළ මාසික ගිණුම් සාරාංශයක් ඉදිරිපත් කිරීම සඳහා ප්‍රධාන කාර්යාලයේ අනුමැතිය ඉල්ලා දැනුම් දෙන ලදී.',
          ta: 'திருத்தப்பட்ட மாதாந்த கணக்குச் சுருக்கத்தை சமர்ப்பிக்க தலைமை அலுவலக அனுமதி கோரப்பட்டது.',
          en: 'Head Office has been notified of your request to submit a corrected Monthly Account Summary.',
        }),
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send revision request');
    }
  }

  async function handleDecideRevision(decision: 'approved' | 'rejected') {
    if (!revisionDecideTarget) return;
    setError('');
    setMessage('');
    try {
      const res = await authFetch(
        `/api/monthly-accounts/${revisionDecideTarget.id}/decide-revision`,
        {
          method: 'POST',
          body: JSON.stringify({ decision, comments: revisionDecisionComments }),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to record revision decision');
      setRevisionDecideTarget(null);
      setRevisionDecisionComments('');
      setMessage(
        pickLang(lang, {
          si:
            decision === 'approved'
              ? 'සංශෝධිත මාසික ගිණුම් සාරාංශය ඉදිරිපත් කිරීමට අදාළ ආයතනයට අවසර ලබා දෙන ලදී.'
              : 'සංශෝධන ඉල්ලීම ප්‍රතික්ෂේප කරන ලදී.',
          ta:
            decision === 'approved'
              ? 'திருத்தப்பட்ட கணக்குச் சுருக்கத்தை சமர்ப்பிக்க நிறுவனத்திற்கு அனுமதி அளிக்கப்பட்டது.'
              : 'திருத்தக் கோரிக்கை நிராகரிக்கப்பட்டது.',
          en:
            decision === 'approved'
              ? 'Revision permission granted. Institution can now submit the corrected summary.'
              : 'Revision request rejected.',
        }),
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Decision error');
    }
  }

  const canReview = user.primaryRole === 'super_admin' || user.primaryRole === 'financial_officer';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#0B1F3A]">{t.portal.monthlyAccounts}</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {pickLang(lang, {
              si: 'මාසික ආදායම්, වියදම් සහ ශේෂ සාරාංශ ඉදිරිපත් කිරීම, දිනය/වේලාව සටහන් කිරීම හා අනුමැතියෙන් පසු සංශෝධන අවසර පාලනය',
              ta: 'மாதாந்த வரவு, செலவு, சமர்ப்பிப்பு நேரம் மற்றும் அங்கீகாரத்திற்குப் பின் திருத்த அனுமதி கட்டுப்பாடு',
              en: 'Monthly receipt, expenditure & balance reporting with timestamps and Head Office post-approval revision workflow',
            })}
          </p>
        </div>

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
            setShowForm((v) => !v);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>
            {pickLang(lang, {
              si: 'නව ගිණුම් සාරාංශයක්',
              ta: 'கணக்குச் சுருக்கத்தைச் சமர்ப்பி',
              en: 'Submit Account Summary',
            })}
          </span>
        </button>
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

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
        >
          {resubmitTarget && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded text-xs text-amber-900">
              {resubmitTarget.revisionRequestStatus === 'approved'
                ? pickLang(lang, {
                    si: `ප්‍රධාන කාර්යාලයේ අනුමැතිය මත සංශෝධිත මාසික ගිණුම් සාරාංශය (v${(resubmitTarget.version || 1) + 1}) ඉදිරිපත් කිරීම`,
                    ta: `தலைமை அலுவலக அனுமதியுடன் திருத்தப்பட்ட மாதாந்த கணக்குச் சுருக்கத்தை (v${(resubmitTarget.version || 1) + 1}) சமர்ப்பித்தல்`,
                    en: `Submitting Head Office Approved Revised Monthly Account Summary (v${(resubmitTarget.version || 1) + 1})`,
                  })
                : pickLang(lang, {
                    si: `නිවැරදි කර නැවත ඉදිරිපත් කිරීම (v${(resubmitTarget.version || 1) + 1})`,
                    ta: `திருத்தி மீண்டும் சமர்ப்பித்தல் (v${(resubmitTarget.version || 1) + 1})`,
                    en: `Resubmitting Returned Monthly Account Summary (v${(resubmitTarget.version || 1) + 1})`,
                  })}
            </div>
          )}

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
                {pickLang(lang, { si: 'සාරාංශ වර්ගය', ta: 'சுருக்க வகை', en: 'Summary Type' })}
              </label>
              <select
                disabled={Boolean(resubmitTarget)}
                value={form.accountSummaryType}
                onChange={(e) => setForm({ ...form, accountSummaryType: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                <option value="consolidated">
                  {pickLang(lang, {
                    si: 'ඒකාබද්ධ ගිණුම',
                    ta: 'ஒருங்கிணைந்த கணக்கு',
                    en: 'Consolidated Account',
                  })}
                </option>
                <option value="recurrent">
                  {pickLang(lang, { si: 'පුනරාවර්තන ගිණුම', ta: 'மீண்டுவரும் கணக்கு', en: 'Recurrent Account' })}
                </option>
                <option value="capital">
                  {pickLang(lang, { si: 'ප්‍රාග්ධන ගිණුම', ta: 'மூலதனக் கணக்கு', en: 'Capital Account' })}
                </option>
                <option value="deposit">
                  {pickLang(lang, { si: 'තැන්පතු ගිණුම', ta: 'வைப்புக் கணக்கு', en: 'Deposit Account' })}
                </option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'මුළු ලැබීම් (LKR)',
                  ta: 'மொத்த வரவுகள் (LKR)',
                  en: 'Total Receipts (LKR)',
                })}
              </label>
              <input
                required
                type="number"
                step="0.01"
                value={form.totalReceipts}
                onChange={(e) => setForm({ ...form, totalReceipts: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'මුළු වියදම් (LKR)',
                  ta: 'மொத்த செலவினங்கள் (LKR)',
                  en: 'Total Expenditure (LKR)',
                })}
              </label>
              <input
                required
                type="number"
                step="0.01"
                value={form.totalExpenditure}
                onChange={(e) => setForm({ ...form, totalExpenditure: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
            </div>
            <div className="flex flex-col justify-end">
              <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded text-xs">
                <span className="text-slate-500">
                  {pickLang(lang, { si: 'ශේෂය: ', ta: 'இருப்பு: ', en: 'Balance: ' })}
                </span>
                <span className="font-mono-num font-bold text-[#0B1F3A]">
                  {formatLkr(computedBalance)}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-start justify-between gap-4">
            <input
              placeholder={pickLang(lang, {
                si: 'සටහන් / පැහැදිලි කිරීම්',
                ta: 'குறிப்புகள் / விளக்கம்',
                en: 'Remarks / Explanation',
              })}
              value={form.remarks}
              onChange={(e) => setForm({ ...form, remarks: e.target.value })}
              className="flex-1 min-w-[220px] px-3 py-2 border border-slate-300 rounded text-sm"
            />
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
                        si: 'ගිණුම් සාරාංශ ZIP ගොනුව උඩුගත කරන්න (.zip) *',
                        ta: 'கணக்குச் சுருக்க ZIP கோப்பை பதிவேற்றவும் (.zip) *',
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

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                setResubmitTarget(null);
              }}
              className="px-4 py-2 text-xs border border-slate-300 rounded cursor-pointer"
            >
              {t.portal.cancel}
            </button>
            <button
              type="submit"
              disabled={uploading || !hasValidZip}
              className="px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {resubmitTarget
                ? resubmitTarget.revisionRequestStatus === 'approved'
                  ? pickLang(lang, {
                      si: 'සංශෝධිත සාරාංශය ඉදිරිපත් කරන්න',
                      ta: 'திருத்தப்பட்ட சுருக்கத்தை சமர்ப்பி',
                      en: 'Submit Revised Summary',
                    })
                  : t.portal.resubmit
                : t.portal.submit}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        {loading ? (
          <div className="p-6 text-sm text-slate-500">{t.portal.loading}</div>
        ) : accounts.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">{t.portal.noRecords}</div>
        ) : (
          <table className="w-full text-left border-collapse text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'ආයතනය', ta: 'நிறுவனம்', en: 'Institution' })}
                </th>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'මාසය / වර්ගය', ta: 'காலம் / வகை', en: 'Period / Type' })}
                </th>
                <th className="py-3 px-4">
                  {pickLang(lang, {
                    si: 'ඉදිරිපත් කළ දිනය හා වේලාව',
                    ta: 'சமர்ப்பித்த திகதி & நேரம்',
                    en: 'Submitted Date & Time',
                  })}
                </th>
                <th className="py-3 px-4 text-right">
                  {pickLang(lang, { si: 'ලැබීම්', ta: 'வரவுகள்', en: 'Receipts' })}
                </th>
                <th className="py-3 px-4 text-right">
                  {pickLang(lang, { si: 'වියදම්', ta: 'செலவினம்', en: 'Expenditure' })}
                </th>
                <th className="py-3 px-4 text-right">
                  {pickLang(lang, { si: 'ශේෂය', ta: 'இருப்பு', en: 'Balance' })}
                </th>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'තත්ත්වය හා සංශෝධන', ta: 'நிலை & திருத்தம்', en: 'Status & Revisions' })}
                </th>
                <th className="py-3 px-4 text-right">
                  {pickLang(lang, { si: 'ක්‍රියා', ta: 'செயல்கள்', en: 'Actions' })}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {accounts.map((a) => {
                const canInstitutionResubmit =
                  a.status === 'returned_for_correction' || a.revisionRequestStatus === 'approved';
                const canRequestPostApprovalRevision =
                  a.status === 'approved' &&
                  a.revisionRequestStatus !== 'requested' &&
                  a.revisionRequestStatus !== 'approved';

                return (
                  <tr key={a.id} className="hover:bg-slate-50 align-top">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">
                        {pickLang(lang, {
                          si: a.institutionNameSi,
                          ta: a.institutionNameTa,
                          en: a.institutionNameEn,
                        })}
                      </div>
                      <div className="text-xs text-slate-500 font-mono-num">
                        {a.institutionCode} · v{a.version || 1}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs capitalize whitespace-nowrap">
                      {a.yearCode} · {getMonthName(a.month, lang)} · {a.accountSummaryType}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono-num text-slate-700 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                        <span>{formatSubmittedDateTime(a.submittedAt)}</span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-xs">
                      {formatLkr(a.totalReceipts, false)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-xs">
                      {formatLkr(a.totalExpenditure, false)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-xs font-semibold text-[#0B1F3A]">
                      {formatLkr(a.closingBalance, false)}
                    </td>
                    <td className="py-3 px-4 space-y-1.5">
                      <StatusIndicator status={a.status} lang={lang} />
                      {a.revisionRequestStatus === 'requested' && (
                        <div className="text-[11px] bg-amber-50 border border-amber-200 text-amber-900 rounded px-2 py-1 max-w-[240px]">
                          <div className="font-semibold">
                            {pickLang(lang, {
                              si: 'සංශෝධන අවසරය අපේක්ෂිතයි',
                              ta: 'திருத்த அனுமதி நிலுவை',
                              en: 'Revision Approval Pending',
                            })}
                          </div>
                          {a.revisionRequestReason && (
                            <div className="truncate opacity-85">{a.revisionRequestReason}</div>
                          )}
                        </div>
                      )}
                      {a.revisionRequestStatus === 'approved' && (
                        <div className="text-[11px] bg-emerald-50 border border-emerald-200 text-emerald-900 rounded px-2 py-1 max-w-[240px]">
                          <div className="font-semibold">
                            {pickLang(lang, {
                              si: 'සංශෝධන අනුමැතිය ලැබී ඇත',
                              ta: 'திருத்த அனுமதி அளிக்கப்பட்டது',
                              en: 'Head Office Approved Revision',
                            })}
                          </div>
                          {a.revisionDecisionComments && (
                            <div className="truncate opacity-85">{a.revisionDecisionComments}</div>
                          )}
                        </div>
                      )}
                      {a.revisionRequestStatus === 'rejected' && (
                        <div className="text-[11px] bg-rose-50 border border-rose-200 text-rose-900 rounded px-2 py-1 max-w-[240px]">
                          <div className="font-semibold">
                            {pickLang(lang, {
                              si: 'සංශෝධන ඉල්ලීම ප්‍රතික්ෂේපිතයි',
                              ta: 'திருத்தக் கோரிக்கை நிராகரிக்கப்பட்டது',
                              en: 'Revision Request Rejected',
                            })}
                          </div>
                          {a.revisionDecisionComments && (
                            <div className="truncate opacity-85">{a.revisionDecisionComments}</div>
                          )}
                        </div>
                      )}
                      {a.revisionRequestStatus === 'completed' && (
                        <div className="text-[11px] text-sky-700 font-medium">
                          {pickLang(lang, {
                            si: 'සංශෝධිත සාරාංශය ඉදිරිපත් කරන ලදී',
                            ta: 'திருத்தப்பட்ட சுருக்கம் சமர்ப்பிக்கப்பட்டது',
                            en: 'Revised summary submitted',
                          })}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {a.documentId && (
                          <button
                            type="button"
                            onClick={() =>
                              handleDownloadDocument(
                                a.documentId!,
                                a.documentFilename || `monthly_account_${a.id}.zip`,
                              )
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-slate-300 rounded text-slate-700 hover:bg-slate-100 cursor-pointer"
                            title={t.portal.downloadDoc}
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>{pickLang(lang, { si: 'ගොනුව', ta: 'கோப்பு', en: 'File' })}</span>
                          </button>
                        )}
                        {canInstitutionResubmit && (
                          <button
                            type="button"
                            onClick={() => {
                              setResubmitTarget(a);
                              setForm({
                                institutionId: String(a.institutionId),
                                financialYearId: String(a.financialYearId),
                                month: String(a.month),
                                accountSummaryType: a.accountSummaryType,
                                totalReceipts: a.totalReceipts,
                                totalExpenditure: a.totalExpenditure,
                                remarks: a.remarks,
                                documentId: a.documentId,
                                documentFilename: a.documentFilename || '',
                              });
                              setShowForm(true);
                            }}
                            className="px-2.5 py-1 text-xs font-semibold bg-amber-600 text-white rounded hover:bg-amber-700 cursor-pointer"
                          >
                            {a.revisionRequestStatus === 'approved'
                              ? pickLang(lang, {
                                  si: 'සංශෝධිත සාරාංශය ඉදිරිපත් කරන්න',
                                  ta: 'திருத்தப்பட்ட சுருக்கத்தை சமர்ப்பி',
                                  en: 'Submit Revised',
                                })
                              : t.portal.resubmit}
                          </button>
                        )}
                        {canRequestPostApprovalRevision && (
                          <button
                            type="button"
                            onClick={() => {
                              setRevisionReqTarget(a);
                              setRevisionReason('');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold border border-amber-500 text-amber-800 bg-amber-50 rounded hover:bg-amber-100 cursor-pointer"
                          >
                            <FileEdit className="w-3.5 h-3.5" />
                            <span>
                              {pickLang(lang, {
                                si: 'සංශෝධන අවසර ඉල්ලන්න',
                                ta: 'திருத்த அனுமதி கோரு',
                                en: 'Request Revision',
                              })}
                            </span>
                          </button>
                        )}
                        {canReview && a.revisionRequestStatus === 'requested' && (
                          <button
                            type="button"
                            onClick={() => {
                              setRevisionDecideTarget(a);
                              setRevisionDecisionComments('');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800 cursor-pointer"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>
                              {pickLang(lang, {
                                si: 'සංශෝධන තීරණය',
                                ta: 'திருத்த முடிவு',
                                en: 'Approve Revision',
                              })}
                            </span>
                          </button>
                        )}
                        {canReview && (
                          <button
                            type="button"
                            onClick={() => {
                              setReviewTarget(a);
                              setReviewComments(a.reviewComments || '');
                            }}
                            className="px-2.5 py-1 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer"
                          >
                            {pickLang(lang, { si: 'සමාලෝචනය', ta: 'மீளாய்வு', en: 'Review' })}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Head Office Review Modal */}
      {reviewTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-semibold text-[#0B1F3A]">
              {pickLang(lang, {
                si: 'මාසික ගිණුම් සමාලෝචනය',
                ta: 'மாதாந்த கணக்கு மீளாய்வு',
                en: 'Review Monthly Account',
              })}
            </h3>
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
                className="px-3 py-2 text-xs border border-slate-300 rounded cursor-pointer"
              >
                {t.portal.cancel}
              </button>
              <button
                type="button"
                onClick={() => handleReview('returned_for_correction')}
                className="px-3 py-2 text-xs font-semibold bg-orange-600 text-white rounded cursor-pointer"
              >
                {t.portal.returnCorrection}
              </button>
              <button
                type="button"
                onClick={() => handleReview('approved')}
                className="px-3 py-2 text-xs font-semibold bg-emerald-700 text-white rounded cursor-pointer"
              >
                {t.portal.approve}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Institution Post-Approval Revision Request Modal */}
      {revisionReqTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitRevisionRequest}
            className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-base font-semibold text-[#0B1F3A]">
              {pickLang(lang, {
                si: 'අනුමත මාසික ගිණුම් සාරාංශය සංශෝධනය කිරීමට අවසර ඉල්ලීම',
                ta: 'அங்கீகரிக்கப்பட்ட மாதாந்த கணக்குச் சுருக்கத்தைத் திருத்த அனுமதி கோரல்',
                en: 'Request Head Office Approval for Monthly Account Revision',
              })}
            </h3>
            <p className="text-xs text-slate-600">
              {revisionReqTarget.institutionCode} · {revisionReqTarget.yearCode} ·{' '}
              {getMonthName(revisionReqTarget.month, lang)} · {revisionReqTarget.accountSummaryType}
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'නිවැරදි කළ සාරාංශයක් ඉදිරිපත් කිරීමට හේතුව (අනිවාර්යයි)',
                  ta: 'திருத்தப்பட்ட சுருக்கத்தை சமர்ப்பிப்பதற்கான காரணம்',
                  en: 'Reason for requesting revised Monthly Account Summary',
                })}
              </label>
              <textarea
                required
                minLength={5}
                rows={3}
                value={revisionReason}
                onChange={(e) => setRevisionReason(e.target.value)}
                placeholder={pickLang(lang, {
                  si: 'උදා: බැංකු ගාස්තු හෝ අමතර ගෙවීම් සටහනක් නිවැරදි කිරීමට අවශ්‍ය වීම...',
                  ta: 'உ-ம்: வங்கி கட்டணம் அல்லது செலவினத் திருத்தம்...',
                  en: 'Explain the accounting correction needed...',
                })}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRevisionReqTarget(null)}
                className="px-3 py-2 text-xs border border-slate-300 rounded cursor-pointer"
              >
                {t.portal.cancel}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer"
              >
                {pickLang(lang, {
                  si: 'ප්‍රධාන කාර්යාලයට දැනුම් දෙන්න',
                  ta: 'தலைமை அலுவலகத்திற்கு அறிவி',
                  en: 'Notify Head Office',
                })}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Head Office Revision Approval / Rejection Modal */}
      {revisionDecideTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-semibold text-[#0B1F3A]">
              {pickLang(lang, {
                si: 'සංශෝධිත මාසික ගිණුම් සාරාංශ අනුමැතිය (ප්‍රධාන කාර්යාලය)',
                ta: 'மாதாந்த கணக்குத் திருத்த அனுமதி (தலைமை அலுவலகம்)',
                en: 'Head Office Decision on Monthly Account Revision Request',
              })}
            </h3>
            <div className="p-3 bg-amber-50 border border-amber-200 rounded text-xs space-y-1">
              <div className="font-semibold text-amber-950">
                {revisionDecideTarget.institutionCode} ·{' '}
                {pickLang(lang, {
                  si: revisionDecideTarget.institutionNameSi,
                  ta: revisionDecideTarget.institutionNameTa,
                  en: revisionDecideTarget.institutionNameEn,
                })}
              </div>
              <div className="text-amber-900">
                <strong>
                  {pickLang(lang, { si: 'හේතුව:', ta: 'காரணம்:', en: 'Reason:' })}
                </strong>{' '}
                {revisionDecideTarget.revisionRequestReason}
              </div>
            </div>
            <textarea
              rows={3}
              value={revisionDecisionComments}
              onChange={(e) => setRevisionDecisionComments(e.target.value)}
              placeholder={pickLang(lang, {
                si: 'ප්‍රධාන කාර්යාල සටහන් / උපදෙස්...',
                ta: 'தலைமை அலுவலகக் கருத்துக்கள்...',
                en: 'Head Office comments / instructions...',
              })}
              className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRevisionDecideTarget(null)}
                className="px-3 py-2 text-xs border border-slate-300 rounded cursor-pointer"
              >
                {t.portal.cancel}
              </button>
              <button
                type="button"
                onClick={() => handleDecideRevision('rejected')}
                className="px-3 py-2 text-xs font-semibold bg-rose-600 text-white rounded hover:bg-rose-700 cursor-pointer"
              >
                {pickLang(lang, { si: 'ප්‍රතික්ෂේප කරන්න', ta: 'நிராகரி', en: 'Reject Request' })}
              </button>
              <button
                type="button"
                onClick={() => handleDecideRevision('approved')}
                className="px-3 py-2 text-xs font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800 cursor-pointer"
              >
                {pickLang(lang, {
                  si: 'සංශෝධනයට අවසර දෙන්න',
                  ta: 'திருத்தத்திற்கு அனுமதி',
                  en: 'Approve Revision',
                })}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

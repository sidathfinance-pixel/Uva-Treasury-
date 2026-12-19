import React, { useCallback, useEffect, useState } from 'react';
import { Banknote, CheckCircle2, Plus, Trash2 } from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';
import { formatLkr, fromCents, toCents } from '../../lib/financial.ts';
import { getMonthName, pickLang, translations, type Lang } from '../../i18n/translations.ts';
import type { AuthUser, FinancialYear, InstitutionRecord } from '../../types/upfms.ts';
import { StatusIndicator } from '../StatusBadge.tsx';

interface CashItem {
  id: number;
  voteNumber: string;
  expenditureCode: string;
  expenditureDescriptionEn: string;
  expenditureDescriptionSi: string;
  expenditureDescriptionTa?: string;
  requestedAmount: string;
  approvedAmount: string;
  releasedAmount: string;
  reason: string;
  itemStatus: string;
}

interface CashRelease {
  id: number;
  releasedAmount: string;
  releaseDate: string;
  referenceNumber: string;
  remarks: string;
  officerName: string;
  officerEmail: string;
}

interface CashReqRecord {
  id: number;
  institutionId: number;
  institutionCode: string;
  institutionNameEn: string;
  institutionNameSi: string;
  institutionNameTa?: string;
  financialYearId: number;
  yearCode: string;
  month: number;
  totalRequested: string;
  totalApproved: string;
  totalReleased: string;
  status: string;
  remarks: string;
  reviewComments: string;
  submittedAt: string;
  items: CashItem[];
  releases: CashRelease[];
}

interface CashManagementProps {
  lang: Lang;
  user: AuthUser;
  years: FinancialYear[];
  selectedYearId: number | null;
  selectedMonth: number;
}

export const CashManagementModule: React.FC<CashManagementProps> = ({
  lang,
  user,
  years,
  selectedYearId,
  selectedMonth,
}) => {
  const t = translations[lang];
  const [requests, setRequests] = useState<CashReqRecord[]>([]);
  const [institutions, setInstitutions] = useState<InstitutionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNewForm, setShowNewForm] = useState(false);
  const [reviewTarget, setReviewTarget] = useState<CashReqRecord | null>(null);
  const [releaseTarget, setReleaseTarget] = useState<CashReqRecord | null>(null);

  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // New submission state
  const [instId, setInstId] = useState(user.institutionId ? String(user.institutionId) : '');
  const [fyId, setFyId] = useState(selectedYearId ? String(selectedYearId) : '');
  const [month, setMonth] = useState(String(selectedMonth || 11));
  const [remarks, setRemarks] = useState('');
  const [items, setItems] = useState([
    {
      voteNumber: '400-01-01',
      expenditureCode: '1001',
      expenditureDescriptionEn: 'Personal Emoluments & Allowances',
      expenditureDescriptionSi: 'පෞද්ගලික පඩිනඩි සහ දීමනා',
      expenditureDescriptionTa: 'ஆளணி வேதனம் மற்றும் படிகள்',
      requestedAmount: '',
      reason: '',
    },
  ]);

  // Review state
  const [itemApprovals, setItemApprovals] = useState<Record<number, string>>({});
  const [reviewComments, setReviewComments] = useState('');

  // Release state
  const [releaseAmount, setReleaseAmount] = useState('');
  const [releaseDate, setReleaseDate] = useState(new Date().toISOString().slice(0, 10));
  const [referenceNumber, setReferenceNumber] = useState('');
  const [releaseRemarks, setReleaseRemarks] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (selectedYearId) params.set('financialYearId', String(selectedYearId));
      const [crRes, instRes] = await Promise.all([
        authFetch(`/api/cash-requirements?${params.toString()}`),
        authFetch('/api/institutions'),
      ]);
      if (crRes.ok) {
        const json = await crRes.json();
        setRequests(json.cashRequirements || []);
      }
      if (instRes.ok) {
        const iJson = await instRes.json();
        const list: InstitutionRecord[] = iJson.institutions || [];
        setInstitutions(list);
        if (!instId && list.length > 0) {
          setInstId(String(user.institutionId || list[0].id));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load cash requirements');
    } finally {
      setLoading(false);
    }
  }, [selectedYearId, instId, user.institutionId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (selectedYearId) setFyId(String(selectedYearId));
  }, [selectedYearId]);

  async function handleSubmitRequest(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const res = await authFetch('/api/cash-requirements', {
        method: 'POST',
        body: JSON.stringify({
          institutionId: Number(instId),
          financialYearId: Number(fyId || years[0]?.id),
          month: Number(month),
          remarks,
          items,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Submission failed');
      setShowNewForm(false);
      setMessage(
        pickLang(lang, {
          si: 'මාසික මුදල් අවශ්‍යතා ඉල්ලීම සාර්ථකව ඉදිරිපත් කරන ලදී.',
          ta: 'மாதாந்த பணத் தேவை சமர்ப்பிக்கப்பட்டது. அங்கீகரிக்கப்பட்ட மற்றும் விடுவிக்கப்பட்ட தொகைகள் தனித்தனியே அனுமதிக்கப்படும் வரை 0.00 ஆக இருக்கும்.',
          en: 'Cash requirement submitted. Approved and Released amounts remain 0.00 until separately authorized.',
        }),
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit cash requirement');
    }
  }

  async function handleReview(status: 'approved' | 'partially_approved' | 'rejected' | 'returned_for_correction') {
    if (!reviewTarget) return;
    setError('');
    try {
      const itemsPayload = reviewTarget.items.map((it) => ({
        id: it.id,
        approvedAmount: itemApprovals[it.id] ?? it.requestedAmount,
      }));

      const res = await authFetch(`/api/cash-requirements/${reviewTarget.id}/review`, {
        method: 'POST',
        body: JSON.stringify({
          status,
          reviewComments,
          items: itemsPayload,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Review failed');
      setReviewTarget(null);
      setMessage(
        pickLang(lang, {
          si: 'අනුමැතිය සටහන් කරන ලදී. මුදල් නිදහස් කිරීම වෙනම සිදු කළ යුතුය.',
          ta: 'அனுமதி பதிவு செய்யப்பட்டது. நிதி விடுவிப்பு தனித்தனியே பதிவு செய்யப்பட வேண்டும்.',
          en: 'Approval recorded. Actual fund release must be recorded separately once disbursed.',
        }),
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Review error');
    }
  }

  async function handleRecordRelease(e: React.FormEvent) {
    e.preventDefault();
    if (!releaseTarget) return;
    setError('');
    try {
      const res = await authFetch(`/api/cash-requirements/${releaseTarget.id}/release`, {
        method: 'POST',
        body: JSON.stringify({
          releasedAmount: releaseAmount,
          releaseDate,
          referenceNumber,
          remarks: releaseRemarks,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Release failed');
      setReleaseTarget(null);
      setReleaseAmount('');
      setReferenceNumber('');
      setReleaseRemarks('');
      setMessage(
        pickLang(lang, {
          si: 'මුදල් නිදහස් කිරීමේ ගනුදෙනුව සටහන් කරන ලදී.',
          ta: 'நிதி விடுவிப்பு பரிவர்த்தனை வெற்றிகரமாகப் பதிவு செய்யப்பட்டது.',
          en: 'Fund release transaction recorded successfully.',
        }),
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Release error');
    }
  }

  const canReviewOrRelease =
    user.primaryRole === 'super_admin' || user.primaryRole === 'financial_officer';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#0B1F3A]">{t.portal.cashReq}</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {pickLang(lang, {
              si: 'ඉල්ලූ මුදල, අනුමත මුදල සහ නිදහස් කළ මුදල සෑම විටම වෙන් වෙන්ව ගබඩා කෙරේ',
              ta: 'கோரப்பட்ட, அனுமதிக்கப்பட்ட மற்றும் விடுவிக்கப்பட்ட தொகைகள் தனித்தனியே சேமிக்கப்பட்டு கணக்காய்வு செய்யப்படுகின்றன',
              en: 'Requested, Approved, and Actual Released amounts are stored and audited separately',
            })}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowNewForm((v) => !v)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>
            {pickLang(lang, {
              si: 'මුදල් අවශ්‍යතා ඉල්ලීමක්',
              ta: 'பணத் தேவையைச் சமர்ப்பி',
              en: 'Submit Cash Requirement',
            })}
          </span>
        </button>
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

      {showNewForm && (
        <form
          onSubmit={handleSubmitRequest}
          className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
        >
          <h2 className="text-base font-semibold text-[#0B1F3A]">
            {pickLang(lang, {
              si: 'මාසික මුදල් අවශ්‍යතා පෝරමය',
              ta: 'மாதாந்த பணத் தேவை சமர்ப்பிப்பு',
              en: 'Monthly Cash Requirement Submission',
            })}
          </h2>
          <div className="grid sm:grid-cols-3 gap-4 text-sm">
            {user.primaryRole !== 'institution_user' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {pickLang(lang, { si: 'ආයතනය', ta: 'நிறுவனம்', en: 'Institution' })}
                </label>
                <select
                  value={instId}
                  onChange={(e) => setInstId(e.target.value)}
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
                {t.portal.financialYear}
              </label>
              <select
                value={fyId}
                onChange={(e) => setFyId(e.target.value)}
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
                {t.portal.reportingMonth}
              </label>
              <select
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                  <option key={m} value={m}>
                    {getMonthName(m, lang)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-700 uppercase">
                {pickLang(lang, {
                  si: 'වැය ශීර්ෂ අයිතම',
                  ta: 'வாக்குப்பண ரீதியான செலவின உருப்படிகள்',
                  en: 'Vote-Wise Expenditure Line Items',
                })}
              </h3>
              <button
                type="button"
                onClick={() =>
                  setItems([
                    ...items,
                    {
                      voteNumber: '400-02-01',
                      expenditureCode: '1405',
                      expenditureDescriptionEn: 'Supplies & Services',
                      expenditureDescriptionSi: 'සැපයුම් සහ සේවා',
                      expenditureDescriptionTa: 'பொருட்கள் மற்றும் சேவைகள்',
                      requestedAmount: '',
                      reason: '',
                    },
                  ])
                }
                className="text-xs font-semibold text-[#0B1F3A] hover:underline cursor-pointer"
              >
                {pickLang(lang, {
                  si: '+ වැය ශීර්ෂයක් එක් කරන්න',
                  ta: '+ வாக்குப்பண உருப்படியைச் சேர்',
                  en: '+ Add Vote Item',
                })}
              </button>
            </div>

            {items.map((it, idx) => (
              <div
                key={idx}
                className="grid sm:grid-cols-6 gap-2 items-end p-3 bg-slate-50 border border-slate-200 rounded text-xs"
              >
                <div>
                  <label className="block text-slate-600 mb-1">
                    {pickLang(lang, { si: 'වැය ශීර්ෂය', ta: 'வாக்குப்பண இல.', en: 'Vote No.' })}
                  </label>
                  <input
                    required
                    value={it.voteNumber}
                    onChange={(e) => {
                      const next = [...items];
                      next[idx].voteNumber = e.target.value;
                      setItems(next);
                    }}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">
                    {pickLang(lang, { si: 'වියදම් කේතය', ta: 'செலவு குறியீடு', en: 'Exp. Code' })}
                  </label>
                  <input
                    required
                    value={it.expenditureCode}
                    onChange={(e) => {
                      const next = [...items];
                      next[idx].expenditureCode = e.target.value;
                      setItems(next);
                    }}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white font-mono-num"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-slate-600 mb-1">
                    {pickLang(lang, { si: 'විස්තරය', ta: 'விபரம்', en: 'Description' })}
                  </label>
                  <input
                    required
                    value={it.expenditureDescriptionEn}
                    onChange={(e) => {
                      const next = [...items];
                      next[idx].expenditureDescriptionEn = e.target.value;
                      setItems(next);
                    }}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">
                    {pickLang(lang, {
                      si: 'ඉල්ලූ මුදල (LKR)',
                      ta: 'கோரப்பட்ட தொகை (LKR)',
                      en: 'Requested (LKR)',
                    })}
                  </label>
                  <input
                    required
                    type="number"
                    step="0.01"
                    min="1"
                    value={it.requestedAmount}
                    onChange={(e) => {
                      const next = [...items];
                      next[idx].requestedAmount = e.target.value;
                      setItems(next);
                    }}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white font-mono-num"
                  />
                </div>
                <div className="flex items-center gap-1">
                  <input
                    placeholder={pickLang(lang, { si: 'හේතුව', ta: 'காரணம்', en: 'Reason' })}
                    value={it.reason}
                    onChange={(e) => {
                      const next = [...items];
                      next[idx].reason = e.target.value;
                      setItems(next);
                    }}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                  />
                  {items.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setItems(items.filter((_, i) => i !== idx))}
                      className="p-1.5 text-rose-600 hover:bg-rose-50 rounded"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {pickLang(lang, { si: 'සටහන්', ta: 'குறிப்புகள்', en: 'Remarks' })}
            </label>
            <input
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNewForm(false)}
              className="px-4 py-2 text-xs font-medium border border-slate-300 rounded"
            >
              {t.portal.cancel}
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded"
            >
              {t.portal.submit}
            </button>
          </div>
        </form>
      )}

      {/* Cash Requirements Table */}
      <div className="space-y-4">
        {loading ? (
          <div className="bg-white border border-slate-200 rounded-lg p-6 text-sm text-slate-500">
            {t.portal.loading}
          </div>
        ) : requests.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg p-6 text-sm text-slate-500">
            {t.portal.noRecords}
          </div>
        ) : (
          requests.map((cr) => {
            const pendingReleaseCents = toCents(cr.totalApproved) - toCents(cr.totalReleased);
            return (
              <div key={cr.id} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                  <div>
                    <div className="text-xs text-slate-500 font-mono-num">
                      {cr.institutionCode} · {cr.yearCode} · {getMonthName(cr.month, lang)}
                    </div>
                    <h3 className="text-base font-semibold text-[#0B1F3A] mt-0.5">
                      {pickLang(lang, {
                        si: cr.institutionNameSi,
                        ta: cr.institutionNameTa,
                        en: cr.institutionNameEn,
                      })}
                    </h3>
                    <div className="mt-1">
                      <StatusIndicator status={cr.status} lang={lang} />
                    </div>
                  </div>

                  {/* Three strictly separate monetary columns */}
                  <div className="grid grid-cols-3 gap-6 text-right">
                    <div>
                      <div className="text-[11px] text-slate-500">
                        {pickLang(lang, { si: 'ඉල්ලූ මුදල', ta: 'கோரப்பட்டது', en: 'Requested' })}
                      </div>
                      <div className="text-sm font-bold font-mono-num text-slate-900">
                        {formatLkr(cr.totalRequested)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">
                        {pickLang(lang, { si: 'අනුමත මුදල', ta: 'அனுமதிக்கப்பட்டது', en: 'Approved' })}
                      </div>
                      <div className="text-sm font-bold font-mono-num text-sky-700">
                        {formatLkr(cr.totalApproved)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">
                        {pickLang(lang, { si: 'නිදහස් කළ මුදල', ta: 'விடுவிக்கப்பட்டது', en: 'Released' })}
                      </div>
                      <div className="text-sm font-bold font-mono-num text-emerald-700">
                        {formatLkr(cr.totalReleased)}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Line Items */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="py-2 px-3">
                          {pickLang(lang, {
                            si: 'වැය ශීර්ෂය / කේතය',
                            ta: 'வாக்குப்பணம் / குறியீடு',
                            en: 'Vote / Code',
                          })}
                        </th>
                        <th className="py-2 px-3">
                          {pickLang(lang, { si: 'විස්තරය', ta: 'விபரம்', en: 'Description' })}
                        </th>
                        <th className="py-2 px-3 text-right">
                          {pickLang(lang, { si: 'ඉල්ලූ මුදල', ta: 'கோரப்பட்டது', en: 'Requested' })}
                        </th>
                        <th className="py-2 px-3 text-right">
                          {pickLang(lang, { si: 'අනුමත මුදල', ta: 'அனுமதிக்கப்பட்டது', en: 'Approved' })}
                        </th>
                        <th className="py-2 px-3 text-right">
                          {pickLang(lang, { si: 'නිදහස් කළ මුදල', ta: 'விடுவிக்கப்பட்டது', en: 'Released' })}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {cr.items.map((it) => (
                        <tr key={it.id}>
                          <td className="py-2 px-3 font-mono-num font-medium">
                            {it.voteNumber} / {it.expenditureCode}
                          </td>
                          <td className="py-2 px-3">
                            {pickLang(lang, {
                              si: it.expenditureDescriptionSi,
                              ta: it.expenditureDescriptionTa,
                              en: it.expenditureDescriptionEn,
                            })}
                          </td>
                          <td className="py-2 px-3 text-right font-mono-num">
                            {formatLkr(it.requestedAmount, false)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono-num text-sky-700">
                            {formatLkr(it.approvedAmount, false)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono-num text-emerald-700">
                            {formatLkr(it.releasedAmount, false)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Release Transaction History */}
                {cr.releases.length > 0 && (
                  <div className="bg-slate-50 border border-slate-200 rounded p-3 text-xs">
                    <div className="font-semibold text-[#0B1F3A] mb-2">
                      {pickLang(lang, {
                        si: 'මුදල් නිදහස් කිරීමේ ඉතිහාසය',
                        ta: 'நிதி விடுவிப்பு பரிவர்த்தனைகள்',
                        en: 'Cash Release Transactions',
                      })}
                    </div>
                    <div className="space-y-1">
                      {cr.releases.map((rel) => (
                        <div key={rel.id} className="flex flex-wrap justify-between gap-2 text-slate-700">
                          <span className="font-mono-num">
                            {rel.releaseDate} · Ref: <strong>{rel.referenceNumber}</strong> ·{' '}
                            {rel.officerName || rel.officerEmail}
                          </span>
                          <span className="font-mono-num font-semibold text-emerald-700">
                            {formatLkr(rel.releasedAmount)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {canReviewOrRelease && (
                  <div className="flex flex-wrap justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setReviewTarget(cr);
                        setReviewComments(cr.reviewComments || '');
                        const map: Record<number, string> = {};
                        cr.items.forEach((it) => {
                          map[it.id] =
                            toCents(it.approvedAmount) > 0 ? it.approvedAmount : it.requestedAmount;
                        });
                        setItemApprovals(map);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer"
                    >
                      {pickLang(lang, {
                        si: 'සමාලෝචනය / අනුමත කරන්න',
                        ta: 'மீளாய்வு & அனுமதி',
                        en: 'Review & Approve',
                      })}
                    </button>

                    {['approved', 'partially_approved'].includes(cr.status) &&
                      pendingReleaseCents > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setReleaseTarget(cr);
                            setReleaseAmount(fromCents(pendingReleaseCents));
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800 cursor-pointer"
                        >
                          <Banknote className="w-3.5 h-3.5" />
                          <span>
                            {pickLang(lang, {
                              si: 'මුදල් නිදහස් කිරීම සටහන් කරන්න',
                              ta: 'நிதி விடுவிப்பைப் பதிவு செய்',
                              en: 'Record Fund Release',
                            })}
                          </span>
                        </button>
                      )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Review Modal */}
      {reviewTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-xl w-full p-6 space-y-4">
            <h3 className="text-base font-semibold text-[#0B1F3A]">
              {pickLang(lang, {
                si: 'මුදල් අවශ්‍යතා අනුමැතිය',
                ta: 'பணத் தேவை மீளாய்வு & அனுமதி',
                en: 'Review & Approve Cash Requirement',
              })}
            </h3>
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {reviewTarget.items.map((it) => (
                <div
                  key={it.id}
                  className="flex items-center justify-between gap-4 p-2.5 bg-slate-50 rounded border border-slate-200 text-xs"
                >
                  <div>
                    <div className="font-semibold font-mono-num">{it.voteNumber}</div>
                    <div className="text-slate-600">
                      {pickLang(lang, {
                        si: it.expenditureDescriptionSi,
                        ta: it.expenditureDescriptionTa,
                        en: it.expenditureDescriptionEn,
                      })}
                    </div>
                    <div className="text-slate-500 font-mono-num">
                      {pickLang(lang, { si: 'ඉල්ලූ මුදල', ta: 'கோரப்பட்டது', en: 'Requested' })}:{' '}
                      {formatLkr(it.requestedAmount)}
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-0.5">
                      {pickLang(lang, {
                        si: 'අනුමත (LKR)',
                        ta: 'அனுமதிக்கப்பட்டது (LKR)',
                        en: 'Approved (LKR)',
                      })}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={itemApprovals[it.id] ?? it.requestedAmount}
                      onChange={(e) =>
                        setItemApprovals({ ...itemApprovals, [it.id]: e.target.value })
                      }
                      className="w-36 px-2.5 py-1.5 border border-slate-300 rounded font-mono-num bg-white"
                    />
                  </div>
                </div>
              ))}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, { si: 'සමාලෝචන සටහන්', ta: 'மீளாய்வு கருத்துக்கள்', en: 'Review Comments' })}
              </label>
              <textarea
                rows={2}
                value={reviewComments}
                onChange={(e) => setReviewComments(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="px-3 py-2 text-xs font-medium border border-slate-300 rounded"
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
                onClick={() => handleReview('partially_approved')}
                className="px-3 py-2 text-xs font-semibold bg-amber-600 text-white rounded"
              >
                {pickLang(lang, {
                  si: 'අර්ධ වශයෙන් අනුමත',
                  ta: 'பகுதியளவு அனுமதி',
                  en: 'Partially Approve',
                })}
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

      {/* Record Fund Release Modal */}
      {releaseTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleRecordRelease}
            className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-base font-semibold text-[#0B1F3A]">
              {pickLang(lang, {
                si: 'මුදල් නිදහස් කිරීම සටහන් කරන්න',
                ta: 'உண்மையான நிதி விடுவிப்பைப் பதிவு செய்',
                en: 'Record Actual Cash Release',
              })}
            </h3>
            <div className="text-xs text-slate-600 bg-slate-50 p-3 rounded border border-slate-200 space-y-1 font-mono-num">
              <div>
                {pickLang(lang, { si: 'අනුමත මුළු මුදල', ta: 'மொத்த அனுமதி', en: 'Approved Total' })}:{' '}
                {formatLkr(releaseTarget.totalApproved)}
              </div>
              <div>
                {pickLang(lang, { si: 'දැනටමත් නිදහස් කළ', ta: 'ஏற்கனவே விடுவிக்கப்பட்டது', en: 'Already Released' })}:{' '}
                {formatLkr(releaseTarget.totalReleased)}
              </div>
              <div className="font-semibold text-emerald-700">
                {pickLang(lang, {
                  si: 'නිදහස් කළ හැකි ඉතිරි මුදල',
                  ta: 'விடுவிக்கக்கூடிய மீதி',
                  en: 'Remaining Releasable',
                })}
                :{' '}
                {formatLkr(
                  fromCents(
                    toCents(releaseTarget.totalApproved) - toCents(releaseTarget.totalReleased),
                  ),
                )}
              </div>
            </div>
            <div className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {pickLang(lang, {
                    si: 'සැබෑ නිදහස් කළ මුදල (LKR)',
                    ta: 'உண்மையாக விடுவிக்கப்பட்ட தொகை (LKR)',
                    en: 'Actual Released Amount (LKR)',
                  })}{' '}
                  *
                </label>
                <input
                  required
                  type="number"
                  step="0.01"
                  value={releaseAmount}
                  onChange={(e) => setReleaseAmount(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {pickLang(lang, { si: 'නිදහස් කළ දිනය', ta: 'விடுவிப்பு திகதி', en: 'Release Date' })} *
                </label>
                <input
                  required
                  type="date"
                  value={releaseDate}
                  onChange={(e) => setReleaseDate(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {pickLang(lang, {
                    si: 'භාණ්ඩාගාර යොමු / වවුචර අංකය',
                    ta: 'திறைசேரி குறிப்பு / வவுச்சர் இல.',
                    en: 'Treasury Reference / Voucher No.',
                  })}{' '}
                  *
                </label>
                <input
                  required
                  value={referenceNumber}
                  onChange={(e) => setReferenceNumber(e.target.value)}
                  placeholder="TR-REL-2026-0041"
                  className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {pickLang(lang, { si: 'සටහන්', ta: 'குறிப்புகள்', en: 'Remarks' })}
                </label>
                <input
                  value={releaseRemarks}
                  onChange={(e) => setReleaseRemarks(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReleaseTarget(null)}
                className="px-4 py-2 text-xs font-medium border border-slate-300 rounded"
              >
                {t.portal.cancel}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800"
              >
                {t.portal.save}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

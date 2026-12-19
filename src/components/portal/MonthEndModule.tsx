import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CalendarRange,
  CheckCircle2,
  Download,
  FileArchive,
  Lock,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';
import { formatLkr } from '../../lib/financial.ts';
import { getMonthName, pickLang, translations, type Lang } from '../../i18n/translations.ts';
import type { AuthUser, FinancialYear } from '../../types/upfms.ts';

interface PreviewCounts {
  bankReconciliations: number;
  cashRequirements: number;
  cashReleases: number;
  monthlyAccounts: number;
  revenueRemittances: number;
  advanceBAccounts: number;
}

interface VoteCarryForwardSummary {
  voteCount: number;
  totalRevisedLkr: string;
  totalExpenditureYtdLkr: string;
  totalRemainingLkr: string;
}

interface MonthEndBackupItem {
  id: number;
  financialYearId: number;
  yearCode: string;
  month: number;
  closingType?: string;
  backupFilename: string;
  fileSize: number;
  recordCounts: Record<string, number>;
  totalsSummary: Record<string, string | number>;
  resetPerformed: boolean;
  nextActiveMonth: number;
  remarks: string;
  closedAt: string;
  closedByEmail: string | null;
  closedByName: string | null;
}

interface MonthEndModuleProps {
  lang: Lang;
  user: AuthUser;
  years: FinancialYear[];
  selectedYearId: number | null;
  selectedMonth: number;
  onMonthEndCompleted?: (nextActiveMonth: number) => void;
  onYearEndCompleted?: (nextYearId: number) => void;
}

function formatDateTime(iso?: string | null): string {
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

function formatFileSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function suggestNextYearCode(code?: string): string {
  if (!code) return String(new Date().getFullYear() + 1);
  if (/^\d{4}$/.test(code.trim())) return String(Number(code.trim()) + 1);
  return `${code.trim()}-NEXT`;
}

export const MonthEndModule: React.FC<MonthEndModuleProps> = ({
  lang,
  user,
  years,
  selectedYearId,
  selectedMonth,
  onMonthEndCompleted,
  onYearEndCompleted,
}) => {
  const t = translations[lang];
  const [targetYearId, setTargetYearId] = useState<number>(selectedYearId || years[0]?.id || 0);
  const [targetMonth, setTargetMonth] = useState<number>(selectedMonth || 11);
  const [activeReportingMonth, setActiveReportingMonth] = useState<number>(selectedMonth || 11);
  const [activeYearIsClosed, setActiveYearIsClosed] = useState<boolean>(false);
  const [previewCounts, setPreviewCounts] = useState<PreviewCounts>({
    bankReconciliations: 0,
    cashRequirements: 0,
    cashReleases: 0,
    monthlyAccounts: 0,
    revenueRemittances: 0,
    advanceBAccounts: 0,
  });
  const [voteCarryForward, setVoteCarryForward] = useState<VoteCarryForwardSummary>({
    voteCount: 0,
    totalRevisedLkr: '0.00',
    totalExpenditureYtdLkr: '0.00',
    totalRemainingLkr: '0.00',
  });
  const [backups, setBackups] = useState<MonthEndBackupItem[]>([]);
  const [remarks, setRemarks] = useState('');
  const [confirmChecked, setConfirmChecked] = useState(false);

  // Year-End State
  const [nextYearCode, setNextYearCode] = useState<string>(() =>
    suggestNextYearCode(years.find((y) => y.id === (selectedYearId || years[0]?.id))?.yearCode),
  );
  const [yearEndRemarks, setYearEndRemarks] = useState('');
  const [yearEndConfirm, setYearEndConfirm] = useState(false);
  const [yearEndProcessing, setYearEndProcessing] = useState(false);

  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (selectedYearId) setTargetYearId(selectedYearId);
  }, [selectedYearId]);

  useEffect(() => {
    if (selectedMonth) setTargetMonth(selectedMonth);
  }, [selectedMonth]);

  const selectedFy = years.find((y) => y.id === targetYearId) || years[0] || null;

  useEffect(() => {
    if (selectedFy?.yearCode) {
      setNextYearCode(suggestNextYearCode(selectedFy.yearCode));
    }
  }, [selectedFy?.yearCode]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (targetYearId) params.set('financialYearId', String(targetYearId));
      if (targetMonth) params.set('month', String(targetMonth));
      const res = await authFetch(`/api/month-end/overview?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load Month-End overview');
      setActiveReportingMonth(json.activeReportingMonth || 11);
      setActiveYearIsClosed(Boolean(json.activeYearIsClosed));
      setPreviewCounts(
        json.previewCounts || {
          bankReconciliations: 0,
          cashRequirements: 0,
          cashReleases: 0,
          monthlyAccounts: 0,
          revenueRemittances: 0,
          advanceBAccounts: 0,
        },
      );
      setVoteCarryForward(
        json.voteCarryForward || {
          voteCount: 0,
          totalRevisedLkr: '0.00',
          totalExpenditureYtdLkr: '0.00',
          totalRemainingLkr: '0.00',
        },
      );
      setBackups(json.backups || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Month-End status');
    } finally {
      setLoading(false);
    }
  }, [targetYearId, targetMonth]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  async function handleDownloadZip(backupId: number, filename: string) {
    setError('');
    try {
      const res = await authFetch(`/api/month-end/backups/${backupId}/download`);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to download backup ZIP');
      }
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
      setError(err instanceof Error ? err.message : 'ZIP download failed');
    }
  }

  async function handleExecuteMonthEnd(resetData: boolean) {
    if (resetData && !confirmChecked) {
      setError(
        pickLang(lang, {
          si: 'මන්ත්එන්ඩ් බැකප් සහ මාසික තොරතුරු රීසෙට් කිරීම තහවුරු කිරීමට සලකුණු කොටුව තෝරන්න.',
          ta: 'மாத இறுதி காப்பு மற்றும் மீட்டமைப்பை உறுதிப்படுத்த தேர்வுப்பெட்டியைத் தேர்ந்தெடுக்கவும்.',
          en: 'Please tick the confirmation checkbox before executing Month-End Close & Reset.',
        }),
      );
      return;
    }

    setProcessing(true);
    setError('');
    setMessage('');
    try {
      const res = await authFetch('/api/month-end/close', {
        method: 'POST',
        body: JSON.stringify({
          financialYearId: targetYearId || years[0]?.id,
          month: targetMonth,
          resetData,
          remarks,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Month-End processing failed');

      const created: MonthEndBackupItem | undefined = json.backup;
      const nextMonth: number = json.nextActiveMonth || targetMonth;
      setConfirmChecked(false);
      setRemarks('');

      setMessage(
        resetData
          ? pickLang(lang, {
              si: `${getMonthName(targetMonth, 'si')} මාසය සඳහා ZIP බැකප් ගොනුව සුරැකි අතර මාසික තොරතුරු සාර්ථකව රීසෙට් කරන ලදී. වැය ශීර්ෂවල මේ දක්වා වියදම (${formatLkr(voteCarryForward.totalExpenditureYtdLkr)}) ${getMonthName(nextMonth, 'si')} මාසය වෙත ඉදිරියට ගෙන ගොස් ඇත.`,
              ta: `${getMonthName(targetMonth, 'ta')} மாதத்திற்கான ZIP காப்பு சேமிக்கப்பட்டு தரவுகள் மீட்டமைக்கப்பட்டன. வாக்குச் செலவினங்கள் (${formatLkr(voteCarryForward.totalExpenditureYtdLkr)}) ${getMonthName(nextMonth, 'ta')} மாதத்திற்கு முன்னெடுக்கப்பட்டன.`,
              en: `Month-End ZIP backup saved and ${getMonthName(targetMonth, 'en')} monthly data reset. Cumulative vote expenditure (${formatLkr(voteCarryForward.totalExpenditureYtdLkr)}) carried forward into ${getMonthName(nextMonth, 'en')}.`,
            })
          : pickLang(lang, {
              si: 'මාසික තොරතුරු රීසෙට් නොකර ZIP බැකප් පිටපතක් සාර්ථකව සුරකින ලදී.',
              ta: 'தரவை மீட்டமைக்காமல் ZIP காப்புப் பிரதி வெற்றிகரமாக சேமிக்கப்பட்டது.',
              en: 'ZIP backup snapshot saved without resetting monthly data.',
            }),
      );

      if (resetData && onMonthEndCompleted) {
        onMonthEndCompleted(nextMonth);
        setTargetMonth(nextMonth);
      }

      await loadOverview();
      if (created?.id) {
        void handleDownloadZip(created.id, created.backupFilename);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Month-End failed');
    } finally {
      setProcessing(false);
    }
  }

  async function handleExecuteYearEnd() {
    if (!yearEndConfirm) {
      setError(
        pickLang(lang, {
          si: 'ඉයර්එන්ඩ් (Year-End) ක්‍රියාවලිය තහවුරු කිරීමට සලකුණු කොටුව තෝරන්න.',
          ta: 'வருட இறுதிச் செயற்பாட்டை உறுதிப்படுத்த தேர்வுப்பெட்டியைத் தேர்ந்தெடுக்கவும்.',
          en: 'Please tick the confirmation checkbox before executing Year-End Closing.',
        }),
      );
      return;
    }

    setYearEndProcessing(true);
    setError('');
    setMessage('');
    try {
      const res = await authFetch('/api/month-end/year-end-close', {
        method: 'POST',
        body: JSON.stringify({
          financialYearId: targetYearId || years[0]?.id,
          nextYearCode: nextYearCode.trim(),
          remarks: yearEndRemarks.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Year-End closing failed');

      const created: MonthEndBackupItem | undefined = json.backup;
      const nextFy = json.nextFinancialYear as FinancialYear | undefined;

      setYearEndConfirm(false);
      setYearEndRemarks('');

      setMessage(
        pickLang(lang, {
          si: `${selectedFy?.yearCode || ''} මූල්‍ය වර්ෂය අවසන් (Year-End) කර සම්පූර්ණ වාර්ෂික ZIP බැකප් ගොනුව සුරකින ලදී. නව ${nextFy?.yearCode || nextYearCode} මූල්‍ය වර්ෂය ජනවාරි (M1) සිට ආරම්භ කරන ලදී.`,
          ta: `${selectedFy?.yearCode || ''} நிதியாண்டு முடிக்கப்பட்டு முழுமையான ZIP காப்பு சேமிக்கப்பட்டது. புதிய ${nextFy?.yearCode || nextYearCode} நிதியாண்டு ஜனவரி (M1) முதல் திறக்கப்பட்டது.`,
          en: `FY ${selectedFy?.yearCode || ''} closed and archived into a full-year ZIP backup. New Financial Year ${nextFy?.yearCode || nextYearCode} is now active at Month 1 (January).`,
        }),
      );

      if (nextFy?.id) {
        setTargetYearId(nextFy.id);
        setTargetMonth(1);
        if (onYearEndCompleted) onYearEndCompleted(nextFy.id);
      }

      await loadOverview();
      if (created?.id) {
        void handleDownloadZip(created.id, created.backupFilename);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Year-End closing failed');
    } finally {
      setYearEndProcessing(false);
    }
  }

  const totalMonthRecords =
    previewCounts.bankReconciliations +
    previewCounts.cashRequirements +
    previewCounts.cashReleases +
    previewCounts.monthlyAccounts +
    previewCounts.revenueRemittances +
    previewCounts.advanceBAccounts;

  const isSuperAdmin = user.primaryRole === 'super_admin';
  const yearClosed = Boolean(selectedFy?.isClosed || activeYearIsClosed);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#0B1F3A] flex items-center gap-2">
            <Archive className="w-5 h-5 text-[#B47B09]" />
            <span>{t.portal.monthEnd}</span>
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {pickLang(lang, {
              si: 'මාසික මන්ත්එන්ඩ් (වැය ශීර්ෂ වියදම් ඉදිරියට ගෙන යමින්) සහ වාර්ෂික ඉයර්එන්ඩ් ZIP බැකප් සුරැකීම සහ නව මූල්‍ය වර්ෂය ආරම්භ කිරීම',
              ta: 'வாக்குச் செலவினங்களை முன்னெடுத்துச் செல்லும் மாத இறுதி (Month-End) மற்றும் வருட இறுதி (Year-End) ZIP காப்புப் பிரதி & புதிய நிதியாண்டு ஆரம்பம்',
              en: 'Run Month-End closing (carrying cumulative Vote YTD expenditure forward) and Year-End closing with downloadable full ZIP backups and next-year rollover',
            })}
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs bg-white border border-slate-200 rounded px-3 py-2">
          <span className="text-slate-500">
            {pickLang(lang, { si: 'වත්මන් සක්‍රීය මාසය:', ta: 'தற்போதைய செயலில் உள்ள மாதம்:', en: 'Active Reporting Month:' })}
          </span>
          <span className="font-semibold text-[#0B1F3A] font-mono-num">
            {getMonthName(activeReportingMonth, lang)} (M{activeReportingMonth})
          </span>
        </div>
      </div>

      {message && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">
          {error}
        </div>
      )}

      {/* Month Selection & Live Counts */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex flex-wrap items-center gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                {t.portal.financialYear}
              </label>
              <select
                value={targetYearId}
                onChange={(e) => setTargetYearId(Number(e.target.value))}
                className="px-3 py-2 text-sm border border-slate-300 rounded bg-white font-mono-num"
              >
                {years.map((y) => (
                  <option key={y.id} value={y.id}>
                    FY {y.yearCode} {y.isClosed ? '(Closed)' : y.isActive ? '(Active)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                {pickLang(lang, { si: 'අවසන් කරන මාසය', ta: 'முடிக்கப்படும் மாதம்', en: 'Month to Close & Archive' })}
              </label>
              <select
                value={targetMonth}
                onChange={(e) => setTargetMonth(Number(e.target.value))}
                className="px-3 py-2 text-sm border border-slate-300 rounded bg-white"
              >
                {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                  <option key={m} value={m}>
                    {getMonthName(m, lang)} (M{m})
                  </option>
                ))}
              </select>
            </div>
            {yearClosed && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-100 border border-slate-300 text-xs font-semibold text-slate-700">
                <Lock className="w-3.5 h-3.5" />
                <span>
                  {pickLang(lang, {
                    si: 'මෙම මූල්‍ය වර්ෂය වසා ඇත (Archived)',
                    ta: 'இந்நிதியாண்டு மூடப்பட்டது',
                    en: 'Financial Year Closed (Read-Only)',
                  })}
                </span>
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{pickLang(lang, { si: 'යාවත්කාලීන කරන්න', ta: 'புதுப்பி', en: 'Refresh Preview' })}</span>
          </button>
        </div>

        {/* Vote YTD Carry-Forward Guarantee Card */}
        <div className="p-4 bg-sky-50/80 border border-sky-200 rounded-lg space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#0B1F3A]">
              <TrendingUp className="w-4 h-4 text-sky-700" />
              <span>
                {pickLang(lang, {
                  si: 'වැය ශීර්ෂ (Votes) මේ දක්වා වියදම ඉදිරියට ගෙන යාම (YTD Carry-Forward)',
                  ta: 'வாக்குப்பணங்களின் இதுவரையிலான செலவின முன்னெடுப்பு (YTD Carry-Forward)',
                  en: 'Vote Allocations & Cumulative YTD Expenditure Carry-Forward',
                })}
              </span>
            </div>
            <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded bg-white border border-sky-200 text-sky-800">
              {pickLang(lang, {
                si: 'මන්ත්එන්ඩ් කිරීමේදී රීසෙට් නොවේ · ඊළඟ මාසයට ඉදිරියට යයි',
                ta: 'மாத இறுதியில் மீட்டமைக்கப்படாது · அடுத்த மாதத்திற்குத் தொடரும்',
                en: 'Preserved on Month-End · Carries Forward to Next Month',
              })}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-2.5 bg-white border border-sky-100 rounded">
              <div className="text-slate-500">{pickLang(lang, { si: 'සක්‍රීය වැය ශීර්ෂ', ta: 'வாக்குப்பணங்கள்', en: 'Active Votes' })}</div>
              <div className="mt-1 text-base font-bold font-mono-num text-[#0B1F3A]">{voteCarryForward.voteCount}</div>
            </div>
            <div className="p-2.5 bg-white border border-sky-100 rounded">
              <div className="text-slate-500">{pickLang(lang, { si: 'මුළු සංශෝධිත ප්‍රතිපාදන', ta: 'மொத்த திருத்த ஒதுக்கீடு', en: 'Total Revised Allocation' })}</div>
              <div className="mt-1 text-base font-bold font-mono-num text-[#0B1F3A]">{formatLkr(voteCarryForward.totalRevisedLkr, false)}</div>
            </div>
            <div className="p-2.5 bg-white border border-sky-100 rounded">
              <div className="text-slate-500">{pickLang(lang, { si: 'මේ දක්වා වියදම (ඉදිරියට)', ta: 'இதுவரை செலவினம் (முன்னெடுப்பு)', en: 'YTD Expenditure (Carried Fwd)' })}</div>
              <div className="mt-1 text-base font-bold font-mono-num text-amber-800">{formatLkr(voteCarryForward.totalExpenditureYtdLkr, false)}</div>
            </div>
            <div className="p-2.5 bg-white border border-sky-100 rounded">
              <div className="text-slate-500">{pickLang(lang, { si: 'ඉතිරි ප්‍රතිපාදන ශේෂය', ta: 'மீதி ஒதுக்கீடு', en: 'Remaining Balance' })}</div>
              <div className="mt-1 text-base font-bold font-mono-num text-emerald-700">{formatLkr(voteCarryForward.totalRemainingLkr, false)}</div>
            </div>
          </div>
        </div>

        {/* Queued Monthly Records Breakdown */}
        <div>
          <h2 className="text-sm font-semibold text-[#0B1F3A] mb-3">
            {pickLang(lang, {
              si: `${getMonthName(targetMonth, 'si')} මාසයේ බැකප් කිරීමට හා රීසෙට් කිරීමට ඇති වාර්තා (${totalMonthRecords})`,
              ta: `${getMonthName(targetMonth, 'ta')} மாத காப்பு & மீட்டமைப்பு பதிவுகள் (${totalMonthRecords})`,
              en: `Records Queued in ${getMonthName(targetMonth, 'en')} Archive (${totalMonthRecords} total)`,
            })}
          </h2>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              {
                label: t.portal.bankRec,
                count: previewCounts.bankReconciliations,
              },
              {
                label: t.portal.cashReq,
                count: previewCounts.cashRequirements,
              },
              {
                label: pickLang(lang, { si: 'මුදල් නිදහස් කිරීම්', ta: 'நிதி விடுவிப்புகள்', en: 'Cash Releases' }),
                count: previewCounts.cashReleases,
              },
              {
                label: t.portal.monthlyAccounts,
                count: previewCounts.monthlyAccounts,
              },
              {
                label: t.portal.revenueRemittances,
                count: previewCounts.revenueRemittances,
              },
              {
                label: t.portal.advanceB,
                count: previewCounts.advanceBAccounts,
              },
            ].map((item) => (
              <div key={item.label} className="p-3 bg-slate-50 border border-slate-200 rounded">
                <div className="text-[11px] text-slate-500 line-clamp-2 min-h-[28px]">{item.label}</div>
                <div className="mt-1 text-xl font-bold font-mono-num text-[#0B1F3A]">
                  {item.count}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Preserved vs Reset Explanation & Controls */}
        {isSuperAdmin ? (
          <div className="border border-amber-200 bg-amber-50/70 rounded-lg p-5 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-950 space-y-1.5 leading-relaxed">
                <div className="font-semibold text-sm">
                  {pickLang(lang, {
                    si: 'මන්ත්එන්ඩ් (Month-End) ක්‍රියාවලියෙන් සිදුවන දේ:',
                    ta: 'மாத இறுதிச் செயற்பாட்டின் போது நிகழ்பவை:',
                    en: 'What Month-End Closing & Reset Performs:',
                  })}
                </div>
                <p>
                  {pickLang(lang, {
                    si: '1) ඉහත සියලු මාසික වාර්තා, වැය ශීර්ෂ YTD වාර්තාව සහ අමුණා ඇති ලේඛන එක් ආරක්ෂිත ZIP බැකප් ගොනුවකට ඇතුළත් කර සේව් කරයි. 2) එම මාසයේ මාසික දත්ත පමණක් ඊළඟ මාසය සඳහා රීසෙට් කරයි. 3) වැය ශීර්ෂවල (Votes) මේ දක්වා වියදම රීසෙට් නොවන අතර එය ඊළඟ මාසය වෙත ස්වයංක්‍රීයව ඉදිරියට ගෙන යනු ලැබේ.',
                    ta: '1) மாதாந்தப் பதிவுகள், வாக்குச் செலவின YTD அறிக்கை மற்றும் இணைப்புகள் ZIP கோப்பில் சேமிக்கப்படும். 2) அம்மாதப் பதிவுகள் மட்டும் மீட்டமைக்கப்படும். 3) வாக்கு ஒதுக்கீடுகளின் இதுவரை செலவினம் மீட்டமைக்கப்படாமல் அடுத்த மாதத்திற்குத் தொடர்ந்து கொண்டு செல்லப்படும்.',
                    en: '1) Packages monthly CSV schedules, Vote YTD carry-forward sheet, lossless JSON snapshots, and attachments into a downloadable ZIP archive. 2) Resets only the closed month transactional entries and advances the active reporting month. 3) Cumulative Vote YTD expenditure is preserved and carried forward into the new month.',
                  })}
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {pickLang(lang, {
                  si: 'මන්ත්එන්ඩ් සටහන් (අභිමත පරිදි)',
                  ta: 'மாத இறுதி குறிப்புகள் (விருப்பத்திற்குரியது)',
                  en: 'Month-End Closing Remarks (Optional)',
                })}
              </label>
              <input
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                disabled={yearClosed}
                placeholder={pickLang(lang, {
                  si: 'උදා: නොවැම්බර් මාසික ගිණුම් අවසන් කර දෙසැම්බර් සඳහා විවෘත කිරීම',
                  ta: 'உ-ம்: நவம்பர் கணக்குகள் முடிக்கப்பட்டு டிசம்பர் திறக்கப்பட்டது',
                  en: 'e.g. November statutory closing verified and archived',
                })}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded disabled:bg-slate-100"
              />
            </div>

            <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={confirmChecked}
                disabled={yearClosed}
                onChange={(e) => setConfirmChecked(e.target.checked)}
                className="mt-0.5 rounded border-slate-400"
              />
              <span>
                {pickLang(lang, {
                  si: `${getMonthName(targetMonth, 'si')} මාසයේ තොරතුරු ZIP බැකප් එකක් ලෙස සුරැකීමෙන් අනතුරුව මාසික වාර්තා රීසෙට් කිරීමට (වැය ශීර්ෂ YTD වියදම ඉදිරියට ගෙන යමින්) මම තහවුරු කරමි.`,
                  ta: `${getMonthName(targetMonth, 'ta')} மாதத் தரவுகளை ZIP கோப்பாகக் காப்புப் பிரதி எடுத்த பின்னர் அம்மாதத் தரவுகளை மீட்டமைக்க உறுதிப்படுத்துகிறேன்.`,
                  en: `I confirm archiving ${getMonthName(targetMonth, 'en')} data into a ZIP backup and resetting that closed month's transactional submissions (carrying Vote YTD expenditure forward).`,
                })}
              </span>
            </label>

            <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
              <button
                type="button"
                disabled={processing || yearClosed}
                onClick={() => void handleExecuteMonthEnd(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold border border-[#0B1F3A] text-[#0B1F3A] bg-white rounded hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                <FileArchive className="w-4 h-4" />
                <span>
                  {pickLang(lang, {
                    si: 'බැකප් ZIP පමණක් සුරකින්න (රීසෙට් නොකර)',
                    ta: 'ZIP காப்பு மட்டும் சேமி (மீட்டமைப்பின்றி)',
                    en: 'Save ZIP Backup Snapshot Only',
                  })}
                </span>
              </button>
              <button
                type="button"
                disabled={processing || yearClosed}
                onClick={() => void handleExecuteMonthEnd(true)}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer disabled:opacity-50"
              >
                <ShieldCheck className="w-4 h-4 text-amber-300" />
                <span>
                  {processing
                    ? pickLang(lang, { si: 'සැකසෙමින් පවතී...', ta: 'செயலாக்குகிறது...', en: 'Processing Month-End...' })
                    : pickLang(lang, {
                        si: 'මන්ත්එන්ඩ් කර බැකප් ZIP සුරැක රීසෙට් කරන්න',
                        ta: 'மாத இறுதி செய்து ZIP காப்பு & மீட்டமை',
                        en: 'Run Month-End: Save ZIP Backup & Reset Month',
                      })}
                </span>
              </button>
            </div>
          </div>
        ) : (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded text-xs text-slate-600">
            {pickLang(lang, {
              si: 'මාසික දත්ත රීසෙට් කිරීම සිදු කළ හැක්කේ ප්‍රධාන පරිපාලක (Super Admin) හට පමණි. සුරකින ලද ZIP බැකප් ගොනු පහතින් බාගත කළ හැක.',
              ta: 'மாத இறுதி மீட்டமைப்பை முதன்மை நிர்வாகி மட்டுமே இயக்க முடியும். கீழே உள்ள காப்பு ZIP கோப்புகளை நீங்கள் பதிவிறக்கலாம்.',
              en: 'Only Super Administrators can trigger Month-End or Year-End Close & Reset. Financial Officers can inspect and download saved ZIP backups below.',
            })}
          </div>
        )}
      </div>

      {/* YEAR-END CLOSING SECTION */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-base font-semibold text-[#0B1F3A] flex items-center gap-2">
              <CalendarRange className="w-5 h-5 text-purple-700" />
              <span>
                {pickLang(lang, {
                  si: 'ඉයර්එන්ඩ් (Year-End) — මූල්‍ය වර්ෂය අවසන් කිරීම සහ නව වර්ෂය ආරම්භ කිරීම',
                  ta: 'வருட இறுதி (Year-End) — முழு நிதியாண்டு காப்பு & புதிய ஆண்டு ஆரம்பம்',
                  en: 'Year-End Closing — Full Annual Archive & Rollover to Next Financial Year',
                })}
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              {pickLang(lang, {
                si: 'සම්පූර්ණ වර්ෂයේ අයවැය, වැය ශීර්ෂ, FR 66, බැංකු සැසඳුම්, මාසික ගිණුම්, ආදායම් සහ අත්තිකාරම් බී තොරතුරු එක් වාර්ෂික ZIP ගොනුවකට සුරැක වර්තමාන වර්ෂය වසා දමා ඊළඟ මූල්‍ය වර්ෂය ජනවාරි (M1) සිට ආරම්භ කරයි.',
                ta: 'முழு நிதியாண்டின் வரவு செலவு, வாக்கு ஒதுக்கீடுகள், FR 66 மற்றும் அனைத்து மாதாந்த அறிக்கைகளையும் ZIP கோப்பில் சேமித்து, நடப்பு நிதியாண்டை மூடி புதிய நிதியாண்டை ஜனவரி (M1) முதல் திறக்கும்.',
                en: 'Archives the complete financial year across all 12 months (Budgets, Votes, FR 66 Transfers, Reconciliations, Monthly Accounts, Revenue & Advance B) into a permanent ZIP archive, closes this FY as read-only, and opens the next Financial Year at Month 1.',
              })}
            </p>
          </div>
          {selectedFy && (
            <span className="px-3 py-1 rounded text-xs font-semibold font-mono-num bg-purple-50 text-purple-900 border border-purple-200">
              FY {selectedFy.yearCode} {'->'} FY {nextYearCode || '—'}
            </span>
          )}
        </div>

        {isSuperAdmin ? (
          <div className="border border-purple-200 bg-purple-50/50 rounded-lg p-5 space-y-4">
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {pickLang(lang, {
                    si: 'ආරම්භ කරන නව මූල්‍ය වර්ෂය',
                    ta: 'திறக்கப்படும் புதிய நிதியாண்டு',
                    en: 'Next Financial Year Code to Open',
                  })}
                </label>
                <input
                  value={nextYearCode}
                  disabled={yearClosed}
                  onChange={(e) => setNextYearCode(e.target.value)}
                  placeholder="2027"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded font-mono-num disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {pickLang(lang, {
                    si: 'ඉයර්එන්ඩ් සටහන් (අභිමත පරිදි)',
                    ta: 'வருட இறுதி குறிப்புகள் (விருப்பத்திற்குரியது)',
                    en: 'Year-End Closing Remarks (Optional)',
                  })}
                </label>
                <input
                  value={yearEndRemarks}
                  disabled={yearClosed}
                  onChange={(e) => setYearEndRemarks(e.target.value)}
                  placeholder={pickLang(lang, {
                    si: 'උදා: 2026 අවසන් ගිණුම් වසා දමා 2027 ආරම්භ කිරීම',
                    ta: 'உ-ம்: 2026 இறுதி கணக்குகள் மூடப்பட்டு 2027 ஆரம்பிக்கப்பட்டது',
                    en: 'e.g. Statutory Year-End closing verified for audit',
                  })}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded disabled:bg-slate-100"
                />
              </div>
            </div>

            <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={yearEndConfirm}
                disabled={yearClosed}
                onChange={(e) => setYearEndConfirm(e.target.checked)}
                className="mt-0.5 rounded border-slate-400"
              />
              <span>
                {pickLang(lang, {
                  si: `FY ${selectedFy?.yearCode || ''} මූල්‍ය වර්ෂයේ සියලු දත්ත වාර්ෂික ZIP බැකප් එකක් ලෙස සුරැක, එම වර්ෂය වසා දමා (Read-Only), නව FY ${nextYearCode || ''} වර්ෂය ජනවාරි මාසයෙන් ආරම්භ කිරීමට මම තහවුරු කරමි.`,
                  ta: `FY ${selectedFy?.yearCode || ''} நிதியாண்டின் அனைத்துத் தரவுகளையும் ZIP கோப்பில் சேமித்து, அவ்வாண்டை மூடி, புதிய FY ${nextYearCode || ''} ஆண்டை ஜனவரி முதல் திறக்க உறுதிப்படுத்துகிறேன்.`,
                  en: `I confirm archiving all FY ${selectedFy?.yearCode || ''} data into a Year-End ZIP backup, closing FY ${selectedFy?.yearCode || ''} as read-only, and opening FY ${nextYearCode || ''} at Month 1 (January).`,
                })}
              </span>
            </label>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={yearEndProcessing || yearClosed}
                onClick={() => void handleExecuteYearEnd()}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold bg-purple-800 text-white rounded hover:bg-purple-900 cursor-pointer disabled:opacity-50"
              >
                <CalendarRange className="w-4 h-4 text-amber-200" />
                <span>
                  {yearEndProcessing
                    ? pickLang(lang, { si: 'ඉයර්එන්ඩ් සැකසෙමින් පවතී...', ta: 'வருட இறுதி செயலாக்கப்படுகிறது...', en: 'Executing Year-End Closing...' })
                    : pickLang(lang, {
                        si: 'ඉයර්එන්ඩ් (Year-End) කර වාර්ෂික ZIP බැකප් සුරකින්න',
                        ta: 'வருட இறுதி செய்து முழு ZIP காப்பை சேமி',
                        en: 'Run Year-End Close & Open Next Financial Year',
                      })}
                </span>
              </button>
            </div>
          </div>
        ) : (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded text-xs text-slate-600">
            {pickLang(lang, {
              si: 'ඉයර්එන්ඩ් (Year-End) ක්‍රියාවලිය සිදු කළ හැක්කේ ප්‍රධාන පරිපාලක (Super Admin) හට පමණි.',
              ta: 'வருட இறுதிச் செயற்பாட்டை முதன்மை நிர்வாகி மட்டுமே இயக்க முடியும்.',
              en: 'Only Super Administrators can execute Year-End Closing.',
            })}
          </div>
        )}
      </div>

      {/* Saved ZIP Backups History */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#0B1F3A]">
              {pickLang(lang, {
                si: 'සුරකින ලද මන්ත්එන්ඩ් සහ ඉයර්එන්ඩ් ZIP බැකප් ගොනු',
                ta: 'சேமிக்கப்பட்ட மாத இறுதி & வருட இறுதி ZIP காப்புக் கோப்புகள்',
                en: 'Saved Month-End & Year-End ZIP Backups',
              })}
            </h2>
            <p className="text-xs text-slate-500">
              {pickLang(lang, {
                si: 'ඕනෑම අවස්ථාවක .zip ගොනුවක් ලෙස බාගත කළ හැක.',
                ta: 'எப்போது வேண்டுமானாலும் .zip கோப்பாகப் பதிவிறக்கலாம்.',
                en: 'Downloadable anytime as a compressed .zip archive.',
              })}
            </p>
          </div>
          <span className="text-xs font-mono-num text-slate-500">{backups.length}</span>
        </div>

        {backups.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">
            {pickLang(lang, {
              si: 'තවමත් බැකප් ගොනු සුරැකී නොමැත.',
              ta: 'காப்புக் கோப்புகள் எதுவும் இன்னும் இல்லை.',
              en: 'No Month-End or Year-End ZIP backups have been created yet.',
            })}
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'දිනය හා වේලාව', ta: 'திகதி & நேரம்', en: 'Closed Date & Time' })}
                </th>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'වර්ෂය / මාසය', ta: 'ஆண்டு / மாதம்', en: 'FY / Cycle' })}
                </th>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'බැකප් ගොනුව', ta: 'காப்புக் கோப்பு', en: 'Backup Archive' })}
                </th>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'වාර්තා ගණන', ta: 'பதிவுகளின் எண்ணிக்கை', en: 'Records Packaged' })}
                </th>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'ක්‍රියා පටිපාටිය', ta: 'நிலை', en: 'Closing Type' })}
                </th>
                <th className="py-3 px-4 text-right">
                  {pickLang(lang, { si: 'බාගත කරන්න', ta: 'பதிவிறக்கு', en: 'Download ZIP' })}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {backups.map((b) => {
                const counts = b.recordCounts || {};
                const isYearEnd = b.closingType === 'year_end';
                const sumRecords =
                  (counts['annualBudgets'] || 0) +
                  (counts['voteAllocations'] || 0) +
                  (counts['fr66Transfers'] || 0) +
                  (counts['bankReconciliations'] || 0) +
                  (counts['cashRequirements'] || 0) +
                  (counts['monthlyAccounts'] || 0) +
                  (counts['revenueRemittances'] || 0) +
                  (counts['advanceBAccounts'] || 0);
                return (
                  <tr key={b.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono-num text-slate-700 whitespace-nowrap">
                      <div>{formatDateTime(b.closedAt)}</div>
                      {b.closedByEmail && (
                        <div className="text-[11px] text-slate-500">{b.closedByEmail}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap font-medium text-[#0B1F3A]">
                      {isYearEnd ? `FY ${b.yearCode} · Full Year` : `FY ${b.yearCode} · ${getMonthName(b.month, lang)}`}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-mono-num font-medium text-slate-800">
                        {b.backupFilename}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono-num">
                        {formatFileSize(b.fileSize)}
                        {b.remarks ? ` · ${b.remarks}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono-num text-slate-700">
                      <div>{sumRecords} records</div>
                      <div className="text-[11px] text-slate-500">
                        {isYearEnd
                          ? `ABud:${counts['annualBudgets'] || 0} · Votes:${counts['voteAllocations'] || 0} · BR:${counts['bankReconciliations'] || 0} · MA:${counts['monthlyAccounts'] || 0}`
                          : `BR:${counts['bankReconciliations'] || 0} · CR:${counts['cashRequirements'] || 0} · MA:${counts['monthlyAccounts'] || 0} · RR:${counts['revenueRemittances'] || 0} · AB:${counts['advanceBAccounts'] || 0}`}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {isYearEnd ? (
                        <span className="inline-block px-2 py-0.5 rounded bg-purple-50 border border-purple-200 text-purple-800 font-semibold">
                          {pickLang(lang, {
                            si: 'ඉයර්එන්ඩ් (Year-End)',
                            ta: 'வருட இறுதி (Year-End)',
                            en: 'Year-End Archive',
                          })}
                        </span>
                      ) : b.resetPerformed ? (
                        <span className="inline-block px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                          {pickLang(lang, {
                            si: `මන්ත්එන්ඩ් + රීසෙට් (M${b.nextActiveMonth})`,
                            ta: `மாத இறுதி + மீட்டமைப்பு (M${b.nextActiveMonth})`,
                            en: `Month-End Reset -> M${b.nextActiveMonth}`,
                          })}
                        </span>
                      ) : (
                        <span className="inline-block px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 font-medium">
                          {pickLang(lang, {
                            si: 'බැකප් පිටපතක් පමණි',
                            ta: 'காப்பு மட்டும்',
                            en: 'Backup Snapshot Only',
                          })}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => void handleDownloadZip(b.id, b.backupFilename)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>.ZIP</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};


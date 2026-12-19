import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BellRing,
  Building2,
  CheckCircle2,
  FileSpreadsheet,
  Landmark,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';
import { formatLkr } from '../../lib/financial.ts';
import { getMonthName, pickLang, translations, type Lang } from '../../i18n/translations.ts';
import type { AuthUser, FinancialYear } from '../../types/upfms.ts';

interface DashboardProps {
  lang: Lang;
  user: AuthUser;
  selectedYearId: number | null;
  selectedMonth: number;
  onNavigate: (module: string) => void;
}

interface SummaryPayload {
  years: FinancialYear[];
  activeYear: FinancialYear | null;
  reportingMonth: number;
  metrics: {
    totalInstitutions: number;
    bankReconciliation: {
      required?: number;
      submitted: number;
      approved: number;
      pendingReview: number;
      returned: number;
      notSubmitted: number;
      compliancePercent?: number | null;
    };
    monthlyAccounts: {
      required?: number;
      submitted: number;
      approved: number;
      pending: number;
      notSubmitted?: number;
      compliancePercent?: number | null;
    };
    annualBudgets: {
      required?: number;
      submitted: number;
      approved: number;
      pending: number;
      notSubmitted?: number;
      compliancePercent?: number | null;
      totalProposed: string;
      totalApproved: string;
    };
    cashRequirements: {
      required?: number;
      submitted?: number;
      notSubmitted?: number;
      compliancePercent?: number | null;
      monthSubmissions: number;
      totalRequested: string;
      totalApproved: string;
      totalReleased: string;
    };
    votes: {
      totalAllocation: string;
      totalExpenditure: string;
      remainingAllocation: string;
      utilizationPercent: number;
    };
    pendingReviewsCount: number;
    returnedCount: number;
    revenueRemittances?: {
      required?: number;
      submitted: number;
      approved: number;
      pendingReview: number;
      totalCollected: string;
      totalRemitted: string;
      totalPendingBalance: string;
      notSubmitted: number;
      compliancePercent?: number | null;
    };
    advanceBAccounts?: {
      required?: number;
      submitted: number;
      approved: number;
      totalClosingBalance: string;
      totalOverdueRecoveries: string;
      limitExceededCount: number;
      notSubmitted: number;
      compliancePercent?: number | null;
    };
  };
  overdueReconciliationInstitutions: Array<{
    id: number;
    institutionCode: string;
    nameEn: string;
    nameSi: string;
    nameTa?: string;
    district: string;
  }>;
  overdueRevenueInstitutions?: Array<{
    id: number;
    institutionCode: string;
    nameEn: string;
    nameSi: string;
    nameTa?: string;
    district: string;
  }>;
  missingAdvanceBInstitutions?: Array<{
    id: number;
    institutionCode: string;
    nameEn: string;
    nameSi: string;
    nameTa?: string;
    district: string;
  }>;
  monthlyComplianceTrend: Array<{
    month: number;
    approved: number;
    submitted: number;
    returned: number;
    notSubmitted: number;
  }>;
}

export const DashboardView: React.FC<DashboardProps> = ({
  lang,
  user,
  selectedYearId,
  selectedMonth,
  onNavigate,
}) => {
  const t = translations[lang];
  const [data, setData] = useState<SummaryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [remindingId, setRemindingId] = useState<number | null>(null);
  const [remindingAll, setRemindingAll] = useState(false);
  const [remindSuccess, setRemindSuccess] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError('');
      try {
        const params = new URLSearchParams();
        if (selectedYearId) params.set('financialYearId', String(selectedYearId));
        if (selectedMonth) params.set('month', String(selectedMonth));
        const res = await authFetch(`/api/dashboard/summary?${params.toString()}`);
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || 'Failed to load dashboard summary');
        }
        const json = await res.json();
        if (active) setData(json);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Error loading dashboard');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [selectedYearId, selectedMonth]);

  async function sendOverdueReminder(institutionId: number) {
    setRemindingId(institutionId);
    setRemindSuccess('');
    try {
      const res = await authFetch('/api/notifications/remind', {
        method: 'POST',
        body: JSON.stringify({
          institutionId,
          titleEn: `Bank Reconciliation Reminder (${getMonthName(selectedMonth, 'en')})`,
          titleSi: `බැංකු සැසඳුම් සිහිකැඳවීම (${getMonthName(selectedMonth, 'si')})`,
          titleTa: `வங்கி இணக்கக் கூற்று நினைவூட்டல் (${getMonthName(selectedMonth, 'ta')})`,
          messageEn: 'Your monthly bank reconciliation statement is overdue. Please upload via UPFMS.',
          messageSi: 'ඔබගේ මාසික බැංකු සැසඳුම් ප්‍රකාශනය ප්‍රමාද වී ඇත. කරුණාකර UPFMS හරහා ඉදිරිපත් කරන්න.',
          messageTa: 'உங்கள் மாதாந்த வங்கி இணக்கக் கூற்று தாமதமாகியுள்ளது. தயவுசெய்து UPFMS வழியாகப் பதிவேற்றவும்.',
          linkModule: 'bank-reconciliation',
        }),
      });
      if (res.ok) {
        setRemindSuccess(
          pickLang(lang, {
            si: 'සිහිකැඳවීම සාර්ථකව යවන ලදී.',
            ta: 'நினைவூட்டல் வெற்றிகரமாக அனுப்பப்பட்டது.',
            en: 'Reminder dispatched to institution.',
          }),
        );
      }
    } finally {
      setRemindingId(null);
    }
  }

  async function sendAllOverdueReminders() {
    setRemindingAll(true);
    setRemindSuccess('');
    try {
      const res = await authFetch('/api/notifications/remind', {
        method: 'POST',
        body: JSON.stringify({
          remindAllPending: true,
          month: selectedMonth,
          financialYearId: selectedYearId,
          titleEn: `Bank Reconciliation Reminder (${getMonthName(selectedMonth, 'en')})`,
          titleSi: `බැංකු සැසඳුම් සිහිකැඳවීම (${getMonthName(selectedMonth, 'si')})`,
          titleTa: `வங்கி இணக்கக் கூற்று நினைவூட்டல் (${getMonthName(selectedMonth, 'ta')})`,
          messageEn: 'Your monthly bank reconciliation statement is overdue. Please upload via UPFMS.',
          messageSi: 'ඔබගේ මාසික බැංකු සැසඳුම් ප්‍රකාශනය ප්‍රමාද වී ඇත. කරුණාකර UPFMS හරහා ඉදිරිපත් කරන්න.',
          messageTa: 'உங்கள் மாதாந்த வங்கி இணக்கக் கூற்று தாமதமாகியுள்ளது. தயவுசெய்து UPFMS வழியாகப் பதிவேற்றவும்.',
          linkModule: 'bank-reconciliation',
        }),
      });
      if (res.ok) {
        const json = await res.json();
        setRemindSuccess(
          pickLang(lang, {
            si: `අදාළ ආයතන ${json.recipientsCount ?? 0} කට සිහිකැඳවීම් යවන ලදී.`,
            ta: `${json.recipientsCount ?? 0} நிறுவனங்களுக்கு நினைவூட்டல்கள் அனுப்பப்பட்டன.`,
            en: `Reminders sent to ${json.recipientsCount ?? 0} required pending institution(s).`,
          }),
        );
      }
    } finally {
      setRemindingAll(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((k) => (
            <div key={k} className="h-28 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  if (error || !data || !data.metrics) {
    return (
      <div className="p-6 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-800">
        {error || t.portal.noRecords}
      </div>
    );
  }

  const m = data.metrics;
  const maxTrendTotal = Math.max(
    1,
    ...data.monthlyComplianceTrend.map(
      (x) => x.approved + x.submitted + x.returned + x.notSubmitted,
    ),
  );
  const bankReqTotal = m.bankReconciliation.required ?? m.totalInstitutions;
  const revReqTotal = m.revenueRemittances?.required ?? m.totalInstitutions;
  const advBReqTotal = m.advanceBAccounts?.required ?? m.totalInstitutions;

  const formatPct = (pct: number | null | undefined, req: number): string => {
    if (req <= 0 || pct === null || pct === undefined) return 'N/A';
    return `${pct}%`;
  };

  const moduleProgressRows = [
    {
      label: t.kpis.bankRecSubmitted,
      submitted: m.bankReconciliation.submitted,
      approved: m.bankReconciliation.approved,
      required: bankReqTotal,
      percent: m.bankReconciliation.compliancePercent,
    },
    {
      label: t.kpis.monthlyAcctSubmitted,
      submitted: m.monthlyAccounts.submitted,
      approved: m.monthlyAccounts.approved,
      required: m.monthlyAccounts.required ?? m.totalInstitutions,
      percent: m.monthlyAccounts.compliancePercent,
    },
    {
      label: t.kpis.annualBudgets,
      submitted: m.annualBudgets.submitted,
      approved: m.annualBudgets.approved,
      required: m.annualBudgets.required ?? m.totalInstitutions,
      percent: m.annualBudgets.compliancePercent,
    },
    {
      label: t.portal.cashReq,
      submitted: m.cashRequirements.submitted ?? m.cashRequirements.monthSubmissions,
      approved: null as number | null,
      required: m.cashRequirements.required ?? m.totalInstitutions,
      percent: m.cashRequirements.compliancePercent,
    },
    {
      label: t.portal.revenueRemittances,
      submitted: m.revenueRemittances?.submitted ?? 0,
      approved: m.revenueRemittances?.approved ?? 0,
      required: revReqTotal,
      percent: m.revenueRemittances?.compliancePercent,
    },
    {
      label: t.portal.advanceB,
      submitted: m.advanceBAccounts?.submitted ?? 0,
      approved: m.advanceBAccounts?.approved ?? 0,
      required: advBReqTotal,
      percent: m.advanceBAccounts?.compliancePercent,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Top Context Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold text-[#0B1F3A]">
            {user.primaryRole === 'institution_user'
              ? pickLang(lang, {
                  si: 'ආයතනික මූල්‍ය ප්‍රගති පුවරුව',
                  ta: 'நிறுவன நிதி முன்னேற்றப் பலகை',
                  en: 'Institutional Financial Dashboard',
                })
              : user.primaryRole === 'financial_officer'
              ? pickLang(lang, {
                  si: 'මූල්‍ය කළමනාකරණ නිලධාරී පුවරුව',
                  ta: 'நிதி முகாமைத்துவ அதிகாரி மீளாய்வுப் பலகை',
                  en: 'Financial Officer Review Dashboard',
                })
              : pickLang(lang, {
                  si: 'පළාත් මූල්‍ය පාලන ප්‍රධාන පුවරුව',
                  ta: 'மாகாண நிதி மேற்பார்வை முகப்புப் பலகை',
                  en: 'Provincial Financial Oversight Dashboard',
                })}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {data.activeYear
              ? pickLang(lang, {
                  si: data.activeYear.labelSi,
                  ta: data.activeYear.labelTa,
                  en: data.activeYear.labelEn,
                })
              : ''}{' '}
            · {getMonthName(data.reportingMonth, lang)} · LKR
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('bank-reconciliation')}
            className="px-3.5 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer whitespace-nowrap"
          >
            {t.portal.bankRec}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('revenue-remittances')}
            className="px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            {t.portal.revenueRemittances}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('advance-b-accounts')}
            className="px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            {t.portal.advanceB}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="px-3.5 py-2 text-xs font-semibold border border-slate-300 bg-white text-slate-800 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            {t.portal.reports}
          </button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{t.kpis.totalInstitutions}</span>
            <Building2 className="w-4 h-4 text-[#0B1F3A]" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono-num text-[#0B1F3A]">
            {m.totalInstitutions}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono-num">
            {t.kpis.bankRecSubmitted}: {m.bankReconciliation.submitted} / {bankReqTotal} (
            {formatPct(m.bankReconciliation.compliancePercent, bankReqTotal)})
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{t.kpis.pendingReviews}</span>
            <FileSpreadsheet className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono-num text-amber-700">
            {m.pendingReviewsCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {pickLang(lang, { si: 'ආපසු එවූ වාර්තා:', ta: 'திருப்பி அனுப்பப்பட்டவை:', en: 'Returned:' })}{' '}
            {m.returnedCount} · {t.kpis.overdueSubmissions}: {m.bankReconciliation.notSubmitted}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{t.kpis.releasedFunds}</span>
            <Wallet className="w-4 h-4 text-emerald-700" />
          </div>
          <div className="mt-2 text-xl font-bold font-mono-num text-[#0B1F3A]">
            {formatLkr(m.cashRequirements.totalReleased)}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono-num">
            {pickLang(lang, { si: 'අනුමත:', ta: 'அங்கீகரிக்கப்பட்டது:', en: 'Approved:' })}{' '}
            {formatLkr(m.cashRequirements.totalApproved)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{t.kpis.remainingAllocation}</span>
            <Landmark className="w-4 h-4 text-[#B47B09]" />
          </div>
          <div className="mt-2 text-xl font-bold font-mono-num text-[#0B1F3A]">
            {formatLkr(m.votes.remainingAllocation)}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono-num">
            {m.votes.utilizationPercent}%{' '}
            {pickLang(lang, { si: 'වියදම් කළ ප්‍රතිශතය', ta: 'பயன்படுத்தப்பட்டது', en: 'Utilized' })}
          </div>
        </div>
      </div>

      {/* Revenue Remittance & Advance 'B' Summary Strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs text-slate-500">{t.kpis.revenueRemitted}</div>
            <div className="mt-1 text-xl font-bold font-mono-num text-emerald-700">
              {formatLkr(m.revenueRemittances?.totalRemitted || '0.00')}
            </div>
            <div className="mt-1 text-xs text-slate-500 font-mono-num">
              {pickLang(lang, { si: 'ඉදිරිපත්:', ta: 'சமர்ப்பிப்பு:', en: 'Submitted:' })}{' '}
              {m.revenueRemittances?.submitted ?? 0}/{revReqTotal} (
              {formatPct(m.revenueRemittances?.compliancePercent, revReqTotal)}) ·{' '}
              {pickLang(lang, { si: 'හිඟ ප්‍රේෂණ:', ta: 'நிலுவை:', en: 'Pending Bal:' })}{' '}
              {formatLkr(m.revenueRemittances?.totalPendingBalance || '0.00')}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('revenue-remittances')}
            className="px-3 py-1.5 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer"
          >
            {pickLang(lang, { si: 'ප්‍රේෂණ සහ සිහිකැඳවීම්', ta: 'அனுப்புகை & நினைவூட்டல்', en: 'Manage & Remind' })}
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs text-slate-500">{t.kpis.advanceBClosing}</div>
            <div className="mt-1 text-xl font-bold font-mono-num text-[#0B1F3A]">
              {formatLkr(m.advanceBAccounts?.totalClosingBalance || '0.00')}
            </div>
            <div className="mt-1 text-xs text-slate-500 font-mono-num">
              {pickLang(lang, { si: 'වාර්තා:', ta: 'அறிக்கைகள்:', en: 'Returns:' })}{' '}
              {m.advanceBAccounts?.submitted ?? 0}/{advBReqTotal} (
              {formatPct(m.advanceBAccounts?.compliancePercent, advBReqTotal)}) ·{' '}
              {pickLang(lang, { si: 'හිඟ අයකරගැනීම්:', ta: 'நிலுவை மீட்பு:', en: 'Overdue:' })}{' '}
              {formatLkr(m.advanceBAccounts?.totalOverdueRecoveries || '0.00')}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('advance-b-accounts')}
            className="px-3 py-1.5 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer"
          >
            {pickLang(lang, { si: 'තොරතුරු ගෙන්වන්න', ta: 'விபரம் பெறு', en: 'Collect Returns' })}
          </button>
        </div>
      </div>

      {/* Financial Comparison Row */}
      <div className="grid lg:grid-cols-12 gap-6">
        {/* Monthly Bank Reconciliation Trend SVG Chart */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="text-base font-semibold text-[#0B1F3A]">
                {pickLang(lang, {
                  si: 'මාසික බැංකු සැසඳුම් අනුකූලතා ප්‍රගතිය',
                  ta: 'மாதாந்த வங்கி இணக்கக் கூற்று இணக்கப் போக்கு',
                  en: 'Monthly Bank Reconciliation Compliance Trend',
                })}
              </h2>
              <p className="text-xs text-slate-500">
                {pickLang(lang, {
                  si: 'අනුමත, ඉදිරිපත් කළ සහ ප්‍රමාද වූ ආයතන',
                  ta: '12 மாதங்களில் அங்கீகரிக்கப்பட்ட, சமர்ப்பித்த மற்றும் திருப்பப்பட்ட நிலை',
                  en: 'Approved, Submitted, Returned & Pending across 12 months',
                })}
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 bg-emerald-600 inline-block rounded-xs" />
                {t.statuses.approved}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 bg-sky-600 inline-block rounded-xs" />
                {t.statuses.submitted}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 bg-amber-500 inline-block rounded-xs" />
                {pickLang(lang, { si: 'ආපසු', ta: 'திருப்பப்பட்டது', en: 'Returned' })}
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <svg viewBox="0 0 600 210" className="w-full h-52" role="img" aria-label="Monthly reconciliation compliance chart">
              <line x1="30" y1="175" x2="585" y2="175" stroke="#CBD5E1" strokeWidth="1" />
              {data.monthlyComplianceTrend.map((pt, idx) => {
                const x = 42 + idx * 45;
                const barW = 24;
                const hScale = 145 / maxTrendTotal;
                const hApp = pt.approved * hScale;
                const hSub = pt.submitted * hScale;
                const hRet = pt.returned * hScale;
                return (
                  <g key={pt.month}>
                    <rect x={x} y={175 - hApp} width={barW} height={hApp} fill="#059669" rx="2" />
                    <rect x={x} y={175 - hApp - hSub} width={barW} height={hSub} fill="#0284C7" rx="2" />
                    <rect x={x} y={175 - hApp - hSub - hRet} width={barW} height={hRet} fill="#D97706" rx="2" />
                    <text
                      x={x + barW / 2}
                      y="192"
                      textAnchor="middle"
                      fontSize="10"
                      fill="#475569"
                    >
                      M{pt.month}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        {/* Fund Release & Vote Allocation Breakdown */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-6 flex flex-col justify-between space-y-5">
          <div>
            <h2 className="text-base font-semibold text-[#0B1F3A]">
              {pickLang(lang, {
                si: 'අරමුදල් හා වැය ශීර්ෂ සාරාංශය',
                ta: 'நிதி விடுவிப்பு & வாக்கு பயன்பாட்டு சுருக்கம்',
                en: 'Cash Release & Vote Utilization Summary',
              })}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {pickLang(lang, {
                si: 'ඉල්ලූ, අනුමත සහ නිදහස් කළ මුදල් වෙන වෙනම ගණනය කෙරේ',
                ta: 'கோரப்பட்ட, அங்கீகரிக்கப்பட்ட மற்றும் விடுவிக்கப்பட்ட தொகைகள் தனித்தனியாகக் கணக்கிடப்படுகின்றன',
                en: 'Requested, Approved, and Released figures tracked independently',
              })}
            </p>
          </div>

          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between py-2 border-b border-slate-100">
              <span className="text-slate-600">{t.kpis.requestedFunds}</span>
              <span className="font-mono-num font-semibold text-slate-900">
                {formatLkr(m.cashRequirements.totalRequested)}
              </span>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-slate-100">
              <span className="text-slate-600">{t.kpis.approvedFunds}</span>
              <span className="font-mono-num font-semibold text-sky-700">
                {formatLkr(m.cashRequirements.totalApproved)}
              </span>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-slate-100">
              <span className="text-slate-600">{t.kpis.releasedFunds}</span>
              <span className="font-mono-num font-semibold text-emerald-700">
                {formatLkr(m.cashRequirements.totalReleased)}
              </span>
            </div>
          </div>

          <div className="pt-2">
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="font-medium text-slate-700 flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5 text-[#B47B09]" />
                {t.kpis.totalExpenditure} / {t.kpis.voteAllocation}
              </span>
              <span className="font-mono-num font-semibold text-[#0B1F3A]">
                {m.votes.utilizationPercent}%
              </span>
            </div>
            <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#0B1F3A] rounded-full transition-all"
                style={{ width: `${Math.min(100, m.votes.utilizationPercent)}%` }}
              />
            </div>
            <div className="mt-2 flex items-center justify-between text-xs text-slate-500 font-mono-num">
              <span>{formatLkr(m.votes.totalExpenditure)}</span>
              <span>{formatLkr(m.votes.totalAllocation)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Module Status & Overdue Institutions */}
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-6">
          <h2 className="text-base font-semibold text-[#0B1F3A]">
            {pickLang(lang, {
              si: 'වාර්තාකරණ අනුකූලතා සාරාංශය',
              ta: 'பகுதி சமர்ப்பிப்பு நிலை சுருக்கம்',
              en: 'Module Submission Status',
            })}
          </h2>
          <div className="mt-4 space-y-3.5 text-sm">
            {moduleProgressRows.map((row) => {
              const pctText = formatPct(row.percent, row.required);
              const barPct =
                row.required > 0 && row.percent !== null && row.percent !== undefined
                  ? Math.min(100, row.percent)
                  : 0;
              return (
                <div key={row.label} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-700 font-medium">{row.label}</span>
                    <span className="font-mono-num font-semibold text-[#0B1F3A] whitespace-nowrap">
                      {row.required === 0 ? (
                        <span className="text-slate-400">
                          {pickLang(lang, { si: 'අවශ්‍ය නොවේ (N/A)', ta: 'தேவையில்லை (N/A)', en: 'N/A' })}
                        </span>
                      ) : (
                        <>
                          {row.submitted}/{row.required} ·{' '}
                          <span className="text-emerald-700">{pctText}</span>
                          {row.approved !== null && (
                            <span className="text-slate-400 font-normal">
                              {' '}
                              ({row.approved}{' '}
                              {pickLang(lang, { si: 'අනුමත', ta: 'அங்கீகரிப்பு', en: 'App.' })})
                            </span>
                          )}
                        </>
                      )}
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#0B1F3A] rounded-full transition-all"
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-[11px] text-slate-400">
            {pickLang(lang, {
              si: 'ප්‍රතිශතය ගණනය කර ඇත්තේ එක් එක් වාර්තාව ඉදිරිපත් කළ යුතු ආයතන පමණක් පදනම් කරගෙනය.',
              ta: 'ஒவ்வொரு அறிக்கையையும் சமர்ப்பிக்க வேண்டிய நிறுவனங்கள் மட்டுமே கணக்கில் கொள்ளப்பட்டுள்ளன.',
              en: 'Percentages are calculated using only institutions required to submit each report.',
            })}
          </p>
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#0B1F3A] flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600" />
                <span>
                  {pickLang(lang, {
                    si: `${getMonthName(data.reportingMonth, 'si')} බැංකු සැසඳුම් ඉදිරිපත් නොකළ ආයතන`,
                    ta: `${getMonthName(data.reportingMonth, 'ta')} வங்கி இணக்கக் கூற்று நிலுவை நிறுவனங்கள்`,
                    en: `Pending Bank Reconciliations (${getMonthName(data.reportingMonth, 'en')})`,
                  })}
                </span>
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {pickLang(lang, {
                  si: 'බැංකු සැසඳුම් ඉදිරිපත් කළ යුතු ආයතන පමණක් පෙන්වනු ලැබේ.',
                  ta: 'வங்கி இணக்கக் கூற்று சமர்ப்பிக்க வேண்டிய நிறுவனங்கள் மட்டுமே காட்டப்படுகின்றன.',
                  en: 'Includes only active institutions required to submit bank reconciliations.',
                })}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {remindSuccess && (
                <span className="text-xs text-emerald-700 font-medium flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {remindSuccess}
                </span>
              )}
              {user.primaryRole !== 'institution_user' &&
                data.overdueReconciliationInstitutions.length > 0 && (
                  <button
                    type="button"
                    disabled={remindingAll}
                    onClick={sendAllOverdueReminders}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#C69214] text-slate-950 rounded hover:bg-[#B47B09] cursor-pointer disabled:opacity-60"
                  >
                    <BellRing className="w-3.5 h-3.5" />
                    <span>
                      {pickLang(lang, {
                        si: 'සියලු දෙනාට සිහිකැඳවන්න',
                        ta: 'அனைவருக்கும் நினைவூட்டு',
                        en: 'Remind All Pending',
                      })}
                    </span>
                  </button>
                )}
            </div>
          </div>

          {data.overdueReconciliationInstitutions.length === 0 ? (
            <p className="mt-4 text-sm text-emerald-700">
              {pickLang(lang, {
                si: 'අදාළ සියලුම ආයතන මෙම මාසයේ බැංකු සැසඳුම් ඉදිරිපත් කර ඇත.',
                ta: 'சமர்ப்பிக்க வேண்டிய அனைத்து நிறுவனங்களும் இம்மாத வங்கி இணக்கக் கூற்றைச் சமர்ப்பித்துள்ளன.',
                en: 'All required active institutions have submitted reconciliations for this month.',
              })}
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto">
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
                    {user.primaryRole !== 'institution_user' && (
                      <th className="py-2.5 px-3 text-right">
                        {pickLang(lang, { si: 'ක්‍රියාව', ta: 'நடவடிக்கை', en: 'Action' })}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.overdueReconciliationInstitutions.map((inst) => (
                    <tr key={inst.id}>
                      <td className="py-2.5 px-3 font-mono-num font-semibold text-[#0B1F3A]">
                        {inst.institutionCode}
                      </td>
                      <td className="py-2.5 px-3 text-slate-800">
                        {pickLang(lang, { si: inst.nameSi, ta: inst.nameTa, en: inst.nameEn })}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{inst.district}</td>
                      {user.primaryRole !== 'institution_user' && (
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            disabled={remindingId === inst.id}
                            onClick={() => sendOverdueReminder(inst.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0B1F3A] border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                          >
                            <BellRing className="w-3 h-3 text-[#B47B09]" />
                            <span>
                              {pickLang(lang, { si: 'සිහිකැඳවන්න', ta: 'நினைவூட்டு', en: 'Remind' })}
                            </span>
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

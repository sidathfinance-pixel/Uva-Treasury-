import React, { useCallback, useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';
import { getMonthName, pickLang, translations, type Lang } from '../../i18n/translations.ts';
import type { AuthUser, FinancialYear, InstitutionRecord } from '../../types/upfms.ts';

interface ReportsModuleProps {
  lang: Lang;
  user: AuthUser;
  years: FinancialYear[];
  selectedYearId: number | null;
}

const REPORT_DEFINITIONS = [
  { id: 'bank_reconciliation_status', en: '1. Monthly Bank Reconciliation Status', si: '1. මාසික බැංකු සැසඳුම් තත්ත්වය', ta: '1. மாதாந்த வங்கி இணக்க நிலை' },
  { id: 'annual_bank_compliance', en: '2. Annual Bank Reconciliation Compliance', si: '2. වාර්ෂික බැංකු සැසඳුම් අනුකූලතාව', ta: '2. வருடாந்த வங்கி இணக்க இணங்குமை' },
  { id: 'outstanding_submissions', en: '3. Outstanding Institutional Submissions', si: '3. හිඟ ආයතනික ඉදිරිපත් කිරීම්', ta: '3. நிலுவையிலுள்ள நிறுவன சமர்ப்பிப்புகள்' },
  { id: 'monthly_cash_requirements', en: '4. Monthly Cash Requirements', si: '4. මාසික මුදල් අවශ්‍යතා', ta: '4. மாதாந்த பணத் தேவைகள்' },
  { id: 'monthly_cash_releases', en: '5. Monthly Cash Releases', si: '5. මාසික මුදල් නිදහස් කිරීම්', ta: '5. மாதாந்த பண விடுவிப்புகள்' },
  { id: 'requested_vs_released', en: '6. Requested vs Released Funds', si: '6. ඉල්ලූ සහ නිදහස් කළ මුදල් සංසන්දනය', ta: '6. கோரப்பட்டதும் விடுவிக்கப்பட்டதும்' },
  { id: 'annual_budget_submissions', en: '7. Annual Budget Submissions', si: '7. වාර්ෂික අයවැය ඉදිරිපත් කිරීම්', ta: '7. வருடாந்த வரவு செலவுத் திட்ட சமர்ப்பிப்புகள்' },
  { id: 'institution_annual_budget', en: '8. Institution-wise Annual Budget', si: '8. ආයතන අනුව වාර්ෂික අයවැය', ta: '8. நிறுவன வாரியான வருடாந்த வரவு செலவுத் திட்டம்' },
  { id: 'vote_wise_allocation', en: '9. Vote-wise Allocation', si: '9. වැය ශීර්ෂ අනුව ප්‍රතිපාදන', ta: '9. வாக்குப்பண வாரியான ஒதுக்கீடு' },
  { id: 'vote_wise_expenditure', en: '10. Vote-wise Expenditure', si: '10. වැය ශීර්ෂ අනුව වියදම්', ta: '10. வாக்குப்பண வாரியான செலவினம்' },
  { id: 'remaining_allocation', en: '11. Remaining Allocation Report', si: '11. ඉතිරි ප්‍රතිපාදන වාර්තාව', ta: '11. மீதி ஒதுக்கீட்டு அறிக்கை' },
  { id: 'monthly_account_summary', en: '12. Monthly Account Summary', si: '12. මාසික ගිණුම් සාරාංශ වාර්තාව', ta: '12. மாதாந்த கணக்குச் சுருக்க அறிக்கை' },
  { id: 'institution_financial_performance', en: '13. Institution-wise Financial Performance', si: '13. ආයතනික මූල්‍ය කාර්යසාධනය', ta: '13. நிறுவன வாரியான நிதிச் செயலாற்றுகை' },
  { id: 'consolidated_financial_report', en: '14. Consolidated Financial Management Report', si: '14. ඒකාබද්ධ මූල්‍ය කළමනාකරණ වාර්තාව', ta: '14. ஒருங்கிணைந்த நிதி முகாமைத்துவ அறிக்கை' },
  { id: 'revenue_remittance_status', en: '15. Monthly Revenue Remittance Status', si: '15. මාසික ආදායම් ප්‍රේෂණ තත්ත්ව වාර්තාව', ta: '15. மாதாந்த வருமான அனுப்புகை நிலை அறிக்கை' },
  { id: 'advance_b_account_summary', en: "16. Advance 'B' Account Summary & Limits", si: "16. අත්තිකාරම් 'බී' ගිණුම් සාරාංශ වාර්තාව", ta: "16. முற்பணம் 'B' கணக்குச் சுருக்க அறிக்கை" },
  { id: 'fr66_transfers_register', en: '17. FR 66 Virement Transfers Register', si: '17. FR 66 වැය ශීර්ෂ මාරු ලේඛනය', ta: '17. FR 66 நிதி மாற்றப் பதிவேடு' },
];

export const ReportsModule: React.FC<ReportsModuleProps> = ({
  lang,
  user,
  years,
  selectedYearId,
}) => {
  const t = translations[lang];
  const [reportType, setReportType] = useState(REPORT_DEFINITIONS[0].id);
  const [fyId, setFyId] = useState(selectedYearId ? String(selectedYearId) : '');
  const [month, setMonth] = useState('');
  const [instFilter, setInstFilter] = useState(user.institutionId ? String(user.institutionId) : '');
  const [institutions, setInstitutions] = useState<InstitutionRecord[]>([]);
  const [rows, setRows] = useState<Array<Record<string, string | number>>>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    authFetch('/api/institutions')
      .then((r) => (r.ok ? r.json() : { institutions: [] }))
      .then((j) => setInstitutions(j.institutions || []))
      .catch(() => {});
  }, []);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ reportType, format: 'json', lang });
      if (fyId) params.set('financialYearId', fyId);
      if (month) params.set('month', month);
      if (instFilter) params.set('institutionId', instFilter);

      const res = await authFetch(`/api/reports/generate?${params.toString()}`);
      if (res.ok) {
        const json = await res.json();
        setRows(json.rows || []);
      }
    } finally {
      setLoading(false);
    }
  }, [reportType, fyId, month, instFilter, lang]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  async function handleExportExcel() {
    const params = new URLSearchParams({ reportType, format: 'xlsx', lang });
    if (fyId) params.set('financialYearId', fyId);
    if (month) params.set('month', month);
    if (instFilter) params.set('institutionId', instFilter);

    const res = await authFetch(`/api/reports/generate?${params.toString()}`);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `UPFMS_${reportType}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
  const activeReportMeta = REPORT_DEFINITIONS.find((r) => r.id === reportType);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-xl font-semibold text-[#0B1F3A]">{t.portal.reports}</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {pickLang(lang, {
              si: 'ත්‍රිභාෂා නිල මූල්‍ය වාර්තා 17 — Excel සහ මුද්‍රණ / PDF අපනයනය',
              ta: '17 உத்தியோகபூர்வ மும்மொழி நிதி அறிக்கைகள் — Excel & அச்சு / PDF ஏற்றுமதி',
              en: '17 Official Trilingual Financial Reports — Excel & Print-Ready PDF Export',
            })}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t.portal.exportExcel}</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{t.portal.printReport}</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 grid sm:grid-cols-2 lg:grid-cols-4 gap-3 no-print">
        <select
          value={reportType}
          onChange={(e) => setReportType(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded bg-white lg:col-span-2"
        >
          {REPORT_DEFINITIONS.map((r) => (
            <option key={r.id} value={r.id}>
              {pickLang(lang, { si: r.si, ta: r.ta, en: r.en })}
            </option>
          ))}
        </select>

        <select
          value={fyId}
          onChange={(e) => setFyId(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded bg-white"
        >
          <option value="">
            {pickLang(lang, {
              si: 'සියලු මූල්‍ය වර්ෂ',
              ta: 'அனைத்து நிதியாண்டுகளும்',
              en: 'All Financial Years',
            })}
          </option>
          {years.map((y) => (
            <option key={y.id} value={y.id}>
              {y.yearCode}
            </option>
          ))}
        </select>

        <select
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded bg-white"
        >
          <option value="">{t.portal.allMonths}</option>
          {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
            <option key={m} value={m}>
              {getMonthName(m, lang)}
            </option>
          ))}
        </select>

        {user.primaryRole !== 'institution_user' && (
          <select
            value={instFilter}
            onChange={(e) => setInstFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded bg-white lg:col-span-2"
          >
            <option value="">{t.portal.allInstitutions}</option>
            {institutions.map((i) => (
              <option key={i.id} value={i.id}>
                {i.institutionCode} - {pickLang(lang, { si: i.nameSi, ta: i.nameTa, en: i.nameEn })}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Printable Official Report Sheet */}
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="border-b border-slate-200 pb-4 mb-4">
          <div className="text-xs font-semibold text-[#B47B09] uppercase">
            {t.officialUnitName} · {t.provincialCouncil}
          </div>
          <h2 className="text-lg font-semibold text-[#0B1F3A] mt-1">
            {activeReportMeta
              ? pickLang(lang, { si: activeReportMeta.si, ta: activeReportMeta.ta, en: activeReportMeta.en })
              : reportType}
          </h2>
          <div className="text-xs text-slate-500 mt-1 font-mono-num">
            {pickLang(lang, { si: 'ජනනය කළ දිනය', ta: 'உருவாக்கப்பட்டது', en: 'Generated' })}:{' '}
            {new Date().toLocaleDateString()} · Currency: LKR
          </div>
        </div>

        {loading ? (
          <div className="py-6 text-sm text-slate-500">{t.portal.loading}</div>
        ) : rows.length === 0 ? (
          <div className="py-6 text-sm text-slate-500">{t.portal.noRecords}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                <tr>
                  {columns.map((col) => (
                    <th key={col} className="py-2.5 px-3 font-semibold whitespace-nowrap">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {rows.map((row, idx) => (
                  <tr key={idx}>
                    {columns.map((col) => (
                      <td key={col} className="py-2.5 px-3 font-mono-num text-slate-800">
                        {String(row[col] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

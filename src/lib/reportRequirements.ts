export const REPORT_REQUIREMENT_OPTIONS = [
  {
    key: 'bank_reconciliation',
    linkModule: 'bank-reconciliation',
    shortEn: 'Bank Rec',
    shortSi: 'බැංකු සැසඳුම',
    shortTa: 'வங்கி இணக்கம்',
    labelEn: 'Monthly Bank Reconciliation',
    labelSi: 'මාසික බැංකු සැසඳුම් ප්‍රකාශනය',
    labelTa: 'மாதாந்த வங்கி இணக்கக் கூற்று',
  },
  {
    key: 'monthly_account',
    linkModule: 'monthly-accounts',
    shortEn: 'Monthly Acct',
    shortSi: 'ගිණුම් සාරාංශ',
    shortTa: 'மாத கணக்கு',
    labelEn: 'Monthly Account Summary',
    labelSi: 'මාසික ගිණුම් සාරාංශය',
    labelTa: 'மாதாந்த கணக்குச் சுருக்கம்',
  },
  {
    key: 'annual_budget',
    linkModule: 'budgets-votes',
    shortEn: 'Annual Budget',
    shortSi: 'වාර්ෂික අයවැය',
    shortTa: 'வரவு செலவு',
    labelEn: 'Annual Budget Proposal',
    labelSi: 'වාර්ෂික අයවැය ඇස්තමේන්තුව',
    labelTa: 'வருடாந்த வரவு செலவுத் திட்டம்',
  },
  {
    key: 'cash_requirement',
    linkModule: 'cash-management',
    shortEn: 'Cash Req',
    shortSi: 'මුදල් අවශ්‍යතා',
    shortTa: 'பணத் தேவை',
    labelEn: 'Monthly Cash Requirement',
    labelSi: 'මාසික මුදල් අවශ්‍යතාව',
    labelTa: 'மாதாந்த பணத் தேவை',
  },
  {
    key: 'revenue_remittance',
    linkModule: 'revenue-remittances',
    shortEn: 'Revenue',
    shortSi: 'ආදායම් ප්‍රේෂණය',
    shortTa: 'வருமானம்',
    labelEn: 'Revenue Remittance',
    labelSi: 'ආදායම් ප්‍රේෂණ වාර්තාව',
    labelTa: 'வருமான அனுப்புகை அறிக்கை',
  },
  {
    key: 'advance_b_account',
    linkModule: 'advance-b-accounts',
    shortEn: 'Advance B',
    shortSi: 'අත්තිකාරම් B',
    shortTa: 'முற்பணம் B',
    labelEn: "Advance 'B' Account Return",
    labelSi: "අත්තිකාරම් 'බී' ගිණුම් වාර්තාව",
    labelTa: "முற்பணம் 'B' கணக்கு அறிக்கை",
  },
] as const;

export type ReportRequirementKey = (typeof REPORT_REQUIREMENT_OPTIONS)[number]['key'];

export const ALL_REPORT_REQUIREMENT_KEYS: ReportRequirementKey[] =
  REPORT_REQUIREMENT_OPTIONS.map((o) => o.key);

const VALID_REPORT_KEY_SET = new Set<string>(ALL_REPORT_REQUIREMENT_KEYS);

const MODULE_TO_REPORT_KEY: Record<string, ReportRequirementKey> = {
  bank_reconciliation: 'bank_reconciliation',
  'bank-reconciliation': 'bank_reconciliation',
  monthly_account: 'monthly_account',
  'monthly-accounts': 'monthly_account',
  annual_budget: 'annual_budget',
  'annual-budgets': 'annual_budget',
  'budgets-votes': 'annual_budget',
  cash_requirement: 'cash_requirement',
  'cash-requirements': 'cash_requirement',
  'cash-management': 'cash_requirement',
  revenue_remittance: 'revenue_remittance',
  'revenue-remittances': 'revenue_remittance',
  advance_b_account: 'advance_b_account',
  'advance-b-accounts': 'advance_b_account',
};

/**
 * Normalizes an incoming list of report requirement keys.
 * If undefined/null (not provided), returns all report keys so existing/default institutions stay fully tracked.
 * If an explicit array is provided (including []), keeps only valid unique keys in canonical order.
 */
export function normalizeRequiredReports(input: unknown): ReportRequirementKey[] {
  if (!Array.isArray(input)) {
    return [...ALL_REPORT_REQUIREMENT_KEYS];
  }
  const seen = new Set<string>();
  for (const item of input) {
    if (typeof item === 'string') {
      const key = item.trim();
      if (VALID_REPORT_KEY_SET.has(key)) {
        seen.add(key);
      }
    }
  }
  return ALL_REPORT_REQUIREMENT_KEYS.filter((k) => seen.has(k));
}

export function isReportRequired(
  requiredReports: unknown,
  reportKey: ReportRequirementKey,
): boolean {
  if (!Array.isArray(requiredReports)) {
    return true;
  }
  return requiredReports.includes(reportKey);
}

export function resolveReportKeyFromModule(moduleName: string | null | undefined): ReportRequirementKey | null {
  if (!moduleName) return null;
  const key = moduleName.trim().toLowerCase();
  return MODULE_TO_REPORT_KEY[key] ?? null;
}

export function computeCompliancePercent(submitted: number, required: number): number | null {
  if (required <= 0) return null;
  const clamped = Math.max(0, Math.min(submitted, required));
  return Math.round((clamped / required) * 1000) / 10;
}

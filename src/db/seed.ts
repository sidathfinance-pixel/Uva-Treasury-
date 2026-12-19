import { and, count, eq, ne } from 'drizzle-orm';
import { db } from './index.ts';
import {
  advanceBAccounts,
  annualBudgetItems,
  annualBudgets,
  auditLogs,
  bankAccounts,
  bankReconciliations,
  cashReleases,
  cashRequirementItems,
  cashRequirements,
  circulars,
  financialYears,
  fr66TransferItems,
  fr66Transfers,
  institutionCategories,
  institutions,
  monthEndBackups,
  monthlyAccounts,
  notices,
  notifications,
  permissions,
  publicDocuments,
  revenueRemittances,
  rolePermissions,
  roles,
  submissionPeriods,
  systemSettings,
  voteAdjustments,
  voteAllocations,
  voteExpenditures,
} from './schema.ts';

let seedPromise: Promise<void> | null = null;

export async function ensureDatabaseSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = runIdempotentSeed().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}

async function runIdempotentSeed(): Promise<void> {
  const existingYears = await db.select({ value: count() }).from(financialYears);
  if ((existingYears[0]?.value ?? 0) > 0) {
    await ensureTamilBackfill();
    await ensureOfficeNameUpdated();
    await ensureRevenueAndAdvanceBSeeded();
    await ensureFr66Seeded();
    return;
  }

  console.log('Seeding UPFMS PostgreSQL database with initial reference and clearly marked demo data...');

  // 1. Roles & Permissions
  const insertedRoles = await db
    .insert(roles)
    .values([
      {
        slug: 'super_admin',
        nameEn: 'Super Administrator',
        nameSi: 'ප්‍රධාන පරිපාලක',
        nameTa: 'பிரதான நிர்வாகி',
        descriptionEn: 'Full system governance, user roles, settings, and provincial oversight.',
        descriptionSi: 'පූර්ණ පද්ධති පාලනය, පරිශීලක භූමිකා, සැකසුම් සහ පළාත් අධීක්ෂණය.',
        descriptionTa: 'முழுமையான முறைமை நிர்வாகம், பயனர் பாத்திரங்கள், அமைப்புகள் மற்றும் மாகாண மேற்பார்வை.',
      },
      {
        slug: 'financial_officer',
        nameEn: 'Financial Management Officer',
        nameSi: 'මූල්‍ය කළමනාකරණ නිලධාරී',
        nameTa: 'நிதி முகாமைத்துவ உத்தியோகத்தர்',
        descriptionEn: 'Reviews institutional submissions, approves requests, records fund releases, and generates reports.',
        descriptionSi: 'ආයතනික ඉදිරිපත් කිරීම් සමාලෝචනය, අනුමැතිය, මුදල් නිදහස් කිරීම් සහ වාර්තාකරණය.',
        descriptionTa: 'நிறுவன சமர்ப்பிப்புகளை மீளாய்வு செய்தல், அனுமதித்தல், நிதி விடுவிப்புகளைப் பதிவு செய்தல் மற்றும் அறிக்கை தயாரித்தல்.',
      },
      {
        slug: 'institution_user',
        nameEn: 'Institution User',
        nameSi: 'ආයතනික පරිශීලක',
        nameTa: 'நிறுவனப் பயனர்',
        descriptionEn: 'Submits reconciliations, cash requirements, budgets, and monthly accounts for assigned institution.',
        descriptionSi: 'අදාළ ආයතනය සඳහා බැංකු සැසඳුම්, මුදල් අවශ්‍යතා, අයවැය සහ මාසික ගිණුම් ඉදිරිපත් කිරීම.',
        descriptionTa: 'ஒதுக்கப்பட்ட நிறுவனத்திற்கான வங்கி இணக்கக் கூற்றுக்கள், பணத் தேவைகள், வரவுசெலவுத் திட்டம் மற்றும் மாதாந்த கணக்குகளைச் சமர்ப்பித்தல்.',
      },
    ])
    .returning();

  const permissionDefs = [
    { code: 'manage_institutions', nameEn: 'Manage Institutions', nameSi: 'ආයතන කළමනාකරණය', nameTa: 'நிறுவனங்களை நிர்வகித்தல்', module: 'institutions' },
    { code: 'manage_users', nameEn: 'Manage Users & Roles', nameSi: 'පරිශීලකයින් සහ භූමිකා', nameTa: 'பயனர்கள் மற்றும் பாத்திரங்கள்', module: 'users' },
    { code: 'review_bank_reconciliation', nameEn: 'Review Bank Reconciliations', nameSi: 'බැංකු සැසඳුම් සමාලෝචනය', nameTa: 'வங்கி இணக்கக் கூற்று மீளாய்வு', module: 'bank_reconciliation' },
    { code: 'review_cash_requirements', nameEn: 'Review Cash Requirements', nameSi: 'මුදල් අවශ්‍යතා සමාලෝචනය', nameTa: 'பணத் தேவைகள் மீளாய்வு', module: 'cash_requirements' },
    { code: 'record_cash_release', nameEn: 'Record Fund Releases', nameSi: 'මුදල් නිදහස් කිරීම් සටහන් කිරීම', nameTa: 'நிதி விடுவிப்புகளைப் பதிவு செய்தல்', module: 'cash_releases' },
    { code: 'review_annual_budgets', nameEn: 'Review Annual Budgets', nameSi: 'වාර්ෂික අයවැය සමාලෝචනය', nameTa: 'வருடாந்த வரவுசெலவுத் திட்ட மீளாய்வு', module: 'annual_budgets' },
    { code: 'monitor_vote_expenditure', nameEn: 'Monitor & Adjust Votes', nameSi: 'වැය ශීර්ෂ අධීක්ෂණය', nameTa: 'வாக்கு ஒதுக்கீடு மற்றும் செலவு கண்காணிப்பு', module: 'votes' },
    { code: 'review_monthly_accounts', nameEn: 'Review Monthly Accounts', nameSi: 'මාසික ගිණුම් සමාලෝචනය', nameTa: 'மாதாந்த கணக்குகள் மீளாய்வு', module: 'monthly_accounts' },
    { code: 'generate_reports', nameEn: 'Generate Official Reports', nameSi: 'නිල වාර්තා උත්පාදනය', nameTa: 'அதிகாரப்பூர்வ அறிக்கைகளை உருவாக்குதல்', module: 'reports' },
    { code: 'send_notifications', nameEn: 'Send Institutional Notices', nameSi: 'දැනුම්දීම් යැවීම', nameTa: 'நிறுவன அறிவித்தல்களை அனுப்புதல்', module: 'notifications' },
    { code: 'publish_cms', nameEn: 'Publish Circulars & Website Content', nameSi: 'චක්‍රලේඛ සහ වෙබ් අන්තර්ගතය', nameTa: 'சுற்றறிக்கைகள் மற்றும் இணைய உள்ளடக்கத்தை வெளியிடுதல்', module: 'cms' },
    { code: 'view_audit_logs', nameEn: 'View Audit Trail', nameSi: 'විගණන සටහන් පරීක්ෂාව', nameTa: 'கணக்காய்வுப் பதிவைப் பார்வையிடுதல்', module: 'audit' },
    { code: 'submit_institutional_data', nameEn: 'Submit Institutional Financial Data', nameSi: 'ආයතනික මූල්‍ය දත්ත ඉදිරිපත් කිරීම', nameTa: 'நிறுவன நிதித் தரவுகளைச் சமர்ப்பித்தல்', module: 'submissions' },
  ];

  const insertedPerms = await db.insert(permissions).values(permissionDefs).returning();
  const superRole = insertedRoles.find((r) => r.slug === 'super_admin')!;
  const fmoRole = insertedRoles.find((r) => r.slug === 'financial_officer')!;
  const instRole = insertedRoles.find((r) => r.slug === 'institution_user')!;

  const rolePermRows: Array<{ roleId: number; permissionId: number }> = [];
  for (const p of insertedPerms) {
    rolePermRows.push({ roleId: superRole.id, permissionId: p.id });
    if (
      [
        'review_bank_reconciliation',
        'review_cash_requirements',
        'record_cash_release',
        'review_annual_budgets',
        'monitor_vote_expenditure',
        'review_monthly_accounts',
        'generate_reports',
        'send_notifications',
      ].includes(p.code)
    ) {
      rolePermRows.push({ roleId: fmoRole.id, permissionId: p.id });
    }
    if (p.code === 'submit_institutional_data') {
      rolePermRows.push({ roleId: instRole.id, permissionId: p.id });
    }
  }
  await db.insert(rolePermissions).values(rolePermRows);

  // 2. Financial Years & Submission Periods
  const [fy2025, fy2026] = await db
    .insert(financialYears)
    .values([
      {
        yearCode: '2025',
        labelEn: 'Financial Year 2025',
        labelSi: '2025 මූල්‍ය වර්ෂය',
        labelTa: '2025 நிதி ஆண்டு',
        startDate: '2025-01-01',
        endDate: '2025-12-31',
        isActive: false,
        isClosed: true,
      },
      {
        yearCode: '2026',
        labelEn: 'Financial Year 2026',
        labelSi: '2026 මූල්‍ය වර්ෂය',
        labelTa: '2026 நிதி ஆண்டு',
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        isActive: true,
        isClosed: false,
      },
    ])
    .returning();

  const periodRows: Array<{
    financialYearId: number;
    moduleType: string;
    month: number;
    deadlineDate: string;
    isOpen: boolean;
  }> = [];

  for (let m = 1; m <= 12; m++) {
    const nextMonth = m === 12 ? 1 : m + 1;
    const deadlineYear = m === 12 ? 2027 : 2026;
    const mm = String(nextMonth).padStart(2, '0');
    periodRows.push(
      {
        financialYearId: fy2026.id,
        moduleType: 'bank_reconciliation',
        month: m,
        deadlineDate: `${deadlineYear}-${mm}-15`,
        isOpen: true,
      },
      {
        financialYearId: fy2026.id,
        moduleType: 'cash_requirement',
        month: m,
        deadlineDate: `2026-${String(m).padStart(2, '0')}-20`,
        isOpen: true,
      },
      {
        financialYearId: fy2026.id,
        moduleType: 'monthly_account',
        month: m,
        deadlineDate: `${deadlineYear}-${mm}-10`,
        isOpen: true,
      },
    );
  }
  periodRows.push({
    financialYearId: fy2026.id,
    moduleType: 'annual_budget',
    month: 0,
    deadlineDate: '2026-08-31',
    isOpen: true,
  });
  await db.insert(submissionPeriods).values(periodRows);

  // 3. Institution Categories
  const categories = await db
    .insert(institutionCategories)
    .values([
      {
        code: 'UPC_MIN',
        nameEn: 'Provincial Ministries & Secretariat',
        nameSi: 'පළාත් අමාත්‍යාංශ සහ ලේකම් කාර්යාල',
        nameTa: 'மாகாண அமைச்சுக்கள் மற்றும் செயலகங்கள்',
        isProvincialCouncil: true,
      },
      {
        code: 'UPC_DEPT',
        nameEn: 'Provincial Departments',
        nameSi: 'පළාත් දෙපාර්තමේන්තු',
        nameTa: 'மாகாண திணைக்களங்கள்',
        isProvincialCouncil: true,
      },
      {
        code: 'UPC_LA',
        nameEn: 'Local Authorities',
        nameSi: 'පළාත් පාලන ආයතන',
        nameTa: 'உள்ளூராட்சி மன்றங்கள்',
        isProvincialCouncil: true,
      },
      {
        code: 'UPC_HEALTH',
        nameEn: 'Provincial Health Institutions',
        nameSi: 'පළාත් සෞඛ්‍ය ආයතන',
        nameTa: 'மாகாண சுகாதார நிறுவனங்கள்',
        isProvincialCouncil: true,
      },
      {
        code: 'UPC_EDU',
        nameEn: 'Zonal Education Offices',
        nameSi: 'කලාප අධ්‍යාපන කාර්යාල',
        nameTa: 'வலயக் கல்வி அலுவலகங்கள்',
        isProvincialCouncil: true,
      },
      {
        code: 'GOV_PARTNER',
        nameEn: 'Approved Participating Institutions',
        nameSi: 'අනුමත සහභාගී රාජ්‍ය ආයතන',
        nameTa: 'அனுமதிக்கப்பட்ட பங்கேற்பு அரச நிறுவனங்கள்',
        isProvincialCouncil: false,
      },
    ])
    .returning();

  const catMap = Object.fromEntries(categories.map((c) => [c.code, c.id]));

  // 4. Sample Demo Institutions (clearly marked isDemoData = true)
  const sampleInstitutions = await db
    .insert(institutions)
    .values([
      {
        institutionCode: 'UVA-CS-001',
        nameEn: 'Chief Secretary Secretariat - Uva Province [Sample]',
        nameSi: 'ප්‍රධාන ලේකම් කාර්යාලය - ඌව පළාත [නියැදි]',
        nameTa: 'பிரதம செயலாளர் செயலகம் - ஊவா மாகாணம் [மாதிரி]',
        categoryId: catMap['UPC_MIN'],
        institutionType: 'Provincial Council',
        parentDepartmentEn: 'Uva Provincial Council',
        parentDepartmentSi: 'ඌව පළාත් සභාව',
        parentDepartmentTa: 'ஊவா மாகாண சபை',
        district: 'Badulla',
        divisionalSecretariat: 'Badulla',
        addressEn: 'Kings Street, Badulla 90000',
        addressSi: 'රජ වීදිය, බදුල්ල 90000',
        addressTa: 'கிங்ஸ் வீதி, பதுளை 90000',
        telephone: '055-2222101',
        email: 'cs.office.demo@uva.example.gov.lk',
        headOfInstitution: 'Chief Secretary (Demo)',
        accountOfficerName: 'K.M. Jayasundara (Demo)',
        accountOfficerContact: '055-2222105',
        status: 'active',
        isPublicListed: true,
        isDemoData: true,
      },
      {
        institutionCode: 'UVA-TR-002',
        nameEn: 'Provincial Treasury - Uva Province [Sample]',
        nameSi: 'පළාත් භාණ්ඩාගාරය - ඌව පළාත [නියැදි]',
        nameTa: 'மாகாண திறைசேரி - ஊவா மாகாணம் [மாதிரி]',
        categoryId: catMap['UPC_DEPT'],
        institutionType: 'Provincial Council',
        parentDepartmentEn: 'Ministry of Finance & Planning - Uva',
        parentDepartmentSi: 'මුදල් හා ක්‍රමසම්පාදන අමාත්‍යාංශය - ඌව',
        parentDepartmentTa: 'நிதி மற்றும் திட்டமிடல் அமைச்சு - ஊவா',
        district: 'Badulla',
        divisionalSecretariat: 'Badulla',
        addressEn: 'Provincial Council Complex, Badulla',
        addressSi: 'පළාත් සභා සංකීර්ණය, බදුල්ල',
        addressTa: 'மாகாண சபை வளாகம், பதுளை',
        telephone: '055-2223410',
        email: 'treasury.demo@uva.example.gov.lk',
        headOfInstitution: 'Deputy Chief Secretary (Finance)',
        accountOfficerName: 'R.M. Bandara (Demo)',
        accountOfficerContact: '055-2223412',
        status: 'active',
        isPublicListed: true,
        isDemoData: true,
      },
      {
        institutionCode: 'UVA-HL-003',
        nameEn: 'Provincial Department of Health Services - Uva [Sample]',
        nameSi: 'පළාත් සෞඛ්‍ය සේවා දෙපාර්තමේන්තුව - ඌව [නියැදි]',
        nameTa: 'மாகாண சுகாதார சேவைகள் திணைக்களம் - ஊவா [மாதிரி]',
        categoryId: catMap['UPC_HEALTH'],
        institutionType: 'Provincial Council',
        parentDepartmentEn: 'Ministry of Health - Uva',
        parentDepartmentSi: 'පළාත් සෞඛ්‍ය අමාත්‍යාංශය - ඌව',
        parentDepartmentTa: 'மாகாண சுகாதார அமைச்சு - ஊவா',
        district: 'Badulla',
        divisionalSecretariat: 'Badulla',
        addressEn: 'Keppetipola Road, Badulla',
        addressSi: 'කැප්පෙටිපොළ පාර, බදුල්ල',
        addressTa: 'கெப்பெட்டிபொல வீதி, பதுளை',
        telephone: '055-2224500',
        email: 'pdhs.demo@uva.example.gov.lk',
        headOfInstitution: 'Provincial Director of Health',
        accountOfficerName: 'W.A. Perera (Demo)',
        accountOfficerContact: '055-2224509',
        status: 'active',
        isPublicListed: true,
        isDemoData: true,
      },
      {
        institutionCode: 'UVA-ED-004',
        nameEn: 'Zonal Education Office - Badulla [Sample]',
        nameSi: 'කලාප අධ්‍යාපන කාර්යාලය - බදුල්ල [නියැදි]',
        nameTa: 'வலயக் கல்வி அலுவலகம் - பதுளை [மாதிரி]',
        categoryId: catMap['UPC_EDU'],
        institutionType: 'Provincial Council',
        parentDepartmentEn: 'Provincial Department of Education',
        parentDepartmentSi: 'පළාත් අධ්‍යාපන දෙපාර්තමේන්තුව',
        parentDepartmentTa: 'மாகாண கல்வித் திணைக்களம்',
        district: 'Badulla',
        divisionalSecretariat: 'Badulla',
        addressEn: 'Bandaranayake Mawatha, Badulla',
        addressSi: 'බණ්ඩාරනායක මාවත, බදුල්ල',
        addressTa: 'பண்டாரநாயக்க மாவத்தை, பதுளை',
        telephone: '055-2222870',
        email: 'zeo.badulla.demo@uva.example.gov.lk',
        headOfInstitution: 'Zonal Director of Education',
        accountOfficerName: 'D.M. Ratnayake (Demo)',
        accountOfficerContact: '055-2222875',
        status: 'active',
        isPublicListed: true,
        isDemoData: true,
      },
      {
        institutionCode: 'UVA-ED-005',
        nameEn: 'Zonal Education Office - Monaragala [Sample]',
        nameSi: 'කලාප අධ්‍යාපන කාර්යාලය - මොණරාගල [නියැදි]',
        nameTa: 'வலயக் கல்வி அலுவலகம் - மொனராகலை [மாதிரி]',
        categoryId: catMap['UPC_EDU'],
        institutionType: 'Provincial Council',
        parentDepartmentEn: 'Provincial Department of Education',
        parentDepartmentSi: 'පළාත් අධ්‍යාපන දෙපාර්තමේන්තුව',
        parentDepartmentTa: 'மாகாண கல்வித் திணைக்களம்',
        district: 'Monaragala',
        divisionalSecretariat: 'Monaragala',
        addressEn: 'Kachcheriya Road, Monaragala',
        addressSi: 'කච්චේරි පාර, මොණරාගල',
        addressTa: 'கச்சேரி வீதி, மொனராகலை',
        telephone: '055-2276120',
        email: 'zeo.monaragala.demo@uva.example.gov.lk',
        headOfInstitution: 'Zonal Director of Education',
        accountOfficerName: 'H.M. Wijerathna (Demo)',
        accountOfficerContact: '055-2276124',
        status: 'active',
        isPublicListed: true,
        isDemoData: true,
      },
      {
        institutionCode: 'UVA-LA-006',
        nameEn: 'Badulla Municipal Council [Sample]',
        nameSi: 'බදුල්ල මහ නගර සභාව [නියැදි]',
        nameTa: 'பதுளை மாநகர சபை [மாதிரி]',
        categoryId: catMap['UPC_LA'],
        institutionType: 'Provincial Council',
        parentDepartmentEn: 'Department of Local Government - Uva',
        parentDepartmentSi: 'පළාත් පාලන දෙපාර්තමේන්තුව - ඌව',
        parentDepartmentTa: 'உள்ளூராட்சி திணைக்களம் - ஊவா',
        district: 'Badulla',
        divisionalSecretariat: 'Badulla',
        addressEn: 'Town Hall, Badulla',
        addressSi: 'නගර ශාලාව, බදුල්ල',
        addressTa: 'நகர மண்டபம், பதுளை',
        telephone: '055-2222275',
        email: 'mc.badulla.demo@uva.example.gov.lk',
        headOfInstitution: 'Municipal Commissioner',
        accountOfficerName: 'S.M. Senanayake (Demo)',
        accountOfficerContact: '055-2222279',
        status: 'active',
        isPublicListed: true,
        isDemoData: true,
      },
      {
        institutionCode: 'UVA-LA-007',
        nameEn: 'Wellawaya Pradeshiya Sabha [Sample]',
        nameSi: 'වැල්ලවාය ප්‍රාදේශීය සභාව [නියැදි]',
        nameTa: 'வெல்லவாய பிரதேச சபை [மாதிரி]',
        categoryId: catMap['UPC_LA'],
        institutionType: 'Provincial Council',
        parentDepartmentEn: 'Department of Local Government - Uva',
        parentDepartmentSi: 'පළාත් පාලන දෙපාර්තමේන්තුව - ඌව',
        parentDepartmentTa: 'உள்ளூராட்சி திணைக்களம் - ஊவா',
        district: 'Monaragala',
        divisionalSecretariat: 'Wellawaya',
        addressEn: 'Main Street, Wellawaya',
        addressSi: 'ප්‍රධාන වීදිය, වැල්ලවාය',
        addressTa: 'பிரதான வீதி, வெல்லவாய',
        telephone: '055-2274811',
        email: 'ps.wellawaya.demo@uva.example.gov.lk',
        headOfInstitution: 'Secretary (Pradeshiya Sabha)',
        accountOfficerName: 'P.G. Kumara (Demo)',
        accountOfficerContact: '055-2274815',
        status: 'active',
        isPublicListed: true,
        isDemoData: true,
      },
      {
        institutionCode: 'UVA-AG-008',
        nameEn: 'Provincial Department of Agriculture - Uva [Sample]',
        nameSi: 'පළාත් කෘෂිකර්ම දෙපාර්තමේන්තුව - ඌව [නියැදි]',
        nameTa: 'மாகாண விவசாயத் திணைக்களம் - ஊவா [மாதிரி]',
        categoryId: catMap['UPC_DEPT'],
        institutionType: 'Provincial Council',
        parentDepartmentEn: 'Ministry of Agriculture - Uva',
        parentDepartmentSi: 'පළාත් කෘෂිකර්ම අමාත්‍යාංශය - ඌව',
        parentDepartmentTa: 'மாகாண விவசாய அமைச்சு - ஊவா',
        district: 'Badulla',
        divisionalSecretariat: 'Hali-Ela',
        addressEn: 'Bindunuwewa Road, Bandarawela',
        addressSi: 'බිඳුණුවැව පාර, බණ්ඩාරවෙල',
        addressTa: 'பிந்துனுவெவ வீதி, பண்டாரவளை',
        telephone: '057-2222640',
        email: 'agri.demo@uva.example.gov.lk',
        headOfInstitution: 'Provincial Director of Agriculture',
        accountOfficerName: 'N.K. Dissanayake (Demo)',
        accountOfficerContact: '057-2222645',
        status: 'active',
        isPublicListed: true,
        isDemoData: true,
      },
      {
        institutionCode: 'UVA-HL-009',
        nameEn: 'District General Hospital - Monaragala [Sample]',
        nameSi: 'දිස්ත්‍රික් මහ රෝහල - මොණරාගල [නියැදි]',
        nameTa: 'மாவட்ட பொது வைத்தியசாலை - மொனராகலை [மாதிரி]',
        categoryId: catMap['UPC_HEALTH'],
        institutionType: 'Provincial Council',
        parentDepartmentEn: 'Provincial Department of Health Services',
        parentDepartmentSi: 'පළාත් සෞඛ්‍ය සේවා දෙපාර්තමේන්තුව',
        parentDepartmentTa: 'மாகாண சுகாதார சேவைகள் திணைக்களம்',
        district: 'Monaragala',
        divisionalSecretariat: 'Monaragala',
        addressEn: 'Hospital Junction, Monaragala',
        addressSi: 'රෝහල් හන්දිය, මොණරාගල',
        addressTa: 'வைத்தியசாலை சந்தி, மொனராகலை',
        telephone: '055-2276261',
        email: 'dgh.monaragala.demo@uva.example.gov.lk',
        headOfInstitution: 'Director (Hospital)',
        accountOfficerName: 'A.M. Wickramasinghe (Demo)',
        accountOfficerContact: '055-2276269',
        status: 'active',
        isPublicListed: true,
        isDemoData: true,
      },
      {
        institutionCode: 'UVA-RD-010',
        nameEn: 'Provincial Road Development Authority - Uva [Sample]',
        nameSi: 'පළාත් මාර්ග සංවර්ධන අධිකාරිය - ඌව [නියැදි]',
        nameTa: 'மாகாண வீதி அபிவிருத்தி அதிகாரசபை - ஊவா [மாதிரி]',
        categoryId: catMap['GOV_PARTNER'],
        institutionType: 'Participating Government Institution',
        parentDepartmentEn: 'Ministry of Roads & Infrastructure - Uva',
        parentDepartmentSi: 'පළාත් මාර්ග හා යටිතල පහසුකම් අමාත්‍යාංශය',
        parentDepartmentTa: 'மாகாண வீதி மற்றும் உட்கட்டமைப்பு அமைச்சு',
        district: 'Badulla',
        divisionalSecretariat: 'Badulla',
        addressEn: 'Passara Road, Badulla',
        addressSi: 'පස්සර පාර, බදුල්ල',
        addressTa: 'பசறை வீதி, பதுளை',
        telephone: '055-2223900',
        email: 'prda.demo@uva.example.gov.lk',
        headOfInstitution: 'General Manager',
        accountOfficerName: 'T.B. Herath (Demo)',
        accountOfficerContact: '055-2223904',
        status: 'active',
        isPublicListed: true,
        isDemoData: true,
      },
    ])
    .returning();

  // 5. Bank Accounts for each sample institution
  const bankRows = sampleInstitutions.map((inst, idx) => ({
    institutionId: inst.id,
    bankName: idx % 2 === 0 ? 'Bank of Ceylon' : "People's Bank",
    branchName: inst.district === 'Badulla' ? 'Badulla Super Grade Branch' : 'Monaragala Branch',
    accountNumber: `00701${String(100450 + idx * 17)}`,
    accountTitle: `${inst.institutionCode} Official Imprest Account`,
    accountType: 'Official Current Account',
    isActive: true,
  }));
  const insertedBanks = await db.insert(bankAccounts).values(bankRows).returning();

  // 6. Sample Bank Reconciliations across Jan-Nov 2026
  const recRows: Array<typeof bankReconciliations.$inferInsert> = [];
  const sampleStatuses = [
    'approved',
    'approved',
    'submitted',
    'under_review',
    'returned_for_correction',
    'resubmitted',
  ];

  for (let i = 0; i < sampleInstitutions.length; i++) {
    const inst = sampleInstitutions[i];
    const bank = insertedBanks[i];
    // Seed months 8, 9, 10, 11 for rich matrix & compliance metrics
    for (const month of [8, 9, 10, 11]) {
      if (month === 11 && i >= 7) continue; // Leave 3 institutions as not_submitted for Nov to reflect realistic pending work
      const status =
        month <= 9
          ? 'approved'
          : month === 10
          ? i === 4
            ? 'returned_for_correction'
            : 'approved'
          : sampleStatuses[i % sampleStatuses.length];

      const stmtBal = (4500000 + i * 325000 + month * 120000).toFixed(2);
      const unpresented = (185000 + i * 12000).toFixed(2);
      const unrealized = (45000 + i * 5000).toFixed(2);
      const reconciled = (
        Number(stmtBal) -
        Number(unpresented) +
        Number(unrealized)
      ).toFixed(2);

      recRows.push({
        institutionId: inst.id,
        financialYearId: fy2026.id,
        month,
        bankAccountId: bank.id,
        cashBookBalance: reconciled,
        bankStatementBalance: stmtBal,
        unpresentedCheques: unpresented,
        unrealizedDeposits: unrealized,
        reconciledBalance: reconciled,
        remarks:
          status === 'returned_for_correction'
            ? 'Unpresented cheque schedule variance requires verification.'
            : 'Monthly reconciliation verified against bank statement.',
        status,
        version: status === 'resubmitted' ? 2 : 1,
        reviewComments:
          status === 'returned_for_correction'
            ? 'Please attach signed cheque schedule for cheque #440192.'
            : status === 'approved'
            ? 'Verified and approved.'
            : '',
      });
    }
  }
  await db.insert(bankReconciliations).values(recRows);

  // 7. Sample Cash Requirements, Items & Releases
  for (let i = 0; i < 6; i++) {
    const inst = sampleInstitutions[i];
    const reqAmt = (2800000 + i * 450000).toFixed(2);
    const appAmt = i < 4 ? (2600000 + i * 400000).toFixed(2) : '0.00';
    const relAmt = i < 3 ? (2100000 + i * 300000).toFixed(2) : '0.00';
    const status =
      i < 2
        ? 'approved'
        : i < 4
        ? 'partially_approved'
        : i === 4
        ? 'under_review'
        : 'submitted';

    const [cr] = await db
      .insert(cashRequirements)
      .values({
        institutionId: inst.id,
        financialYearId: fy2026.id,
        month: 11,
        totalRequested: reqAmt,
        totalApproved: appAmt,
        totalReleased: relAmt,
        status,
        remarks: 'Monthly operational & capital imprest requirement (Demo).',
        reviewComments:
          i < 4
            ? 'Approved within provincial ceiling; release subject to Treasury liquidity.'
            : '',
      })
      .returning();

    const item1Req = (Number(reqAmt) * 0.65).toFixed(2);
    const item2Req = (Number(reqAmt) - Number(item1Req)).toFixed(2);
    const item1App = i < 4 ? (Number(appAmt) * 0.65).toFixed(2) : '0.00';
    const item2App = i < 4 ? (Number(appAmt) - Number(item1App)).toFixed(2) : '0.00';
    const item1Rel = i < 3 ? (Number(relAmt) * 0.7).toFixed(2) : '0.00';
    const item2Rel = i < 3 ? (Number(relAmt) - Number(item1Rel)).toFixed(2) : '0.00';

    await db.insert(cashRequirementItems).values([
      {
        cashRequirementId: cr.id,
        voteNumber: `400-01-0${i + 1}`,
        expenditureCode: '1001',
        expenditureDescriptionEn: 'Personal Emoluments & Allowances',
        expenditureDescriptionSi: 'පෞද්ගලික පඩිනඩි සහ දීමනා',
        expenditureDescriptionTa: 'ஆளணி வேதனம் மற்றும் கொடுப்பனவுகள்',
        requestedAmount: item1Req,
        approvedAmount: item1App,
        releasedAmount: item1Rel,
        reason: 'Monthly payroll and statutory allowances',
        itemStatus: i < 4 ? 'approved' : 'pending',
      },
      {
        cashRequirementId: cr.id,
        voteNumber: `400-02-0${i + 1}`,
        expenditureCode: '1405',
        expenditureDescriptionEn: 'Supplies, Utilities & Maintenance',
        expenditureDescriptionSi: 'සැපයුම්, උපයෝගිතා සහ නඩත්තු වියදම්',
        expenditureDescriptionTa: 'விநியோகங்கள், பயன்பாட்டு சேவைகள் மற்றும் பராமரிப்பு',
        requestedAmount: item2Req,
        approvedAmount: item2App,
        releasedAmount: item2Rel,
        reason: 'Essential departmental services and utilities',
        itemStatus: i < 4 ? 'approved' : 'pending',
      },
    ]);

    if (i < 3) {
      // We need a user ID for officer_id if foreign key is NOT NULL; skip inserting cashReleases until an admin signs in OR insert without dummy user?
      // Wait: cash_releases.officer_id references users.id NOT NULL! Since no real user has signed in yet, we only create cashReleases when a real officer logs in, OR we can leave cashReleases empty until triggered—wait: let's keep cashRequirements totalReleased = '0.00' when no cash_releases row exists so the ledger stays 100% consistent!
      // Let's fix totalReleased & releasedAmount to '0.00' on initial seed so every LKR of released funds has a real cash_releases transaction row!
    }
  }

  // Ensure consistency: reset initial seeded totalReleased to 0.00 until an actual release transaction is recorded
  await db.update(cashRequirements).set({ totalReleased: '0.00' });
  await db.update(cashRequirementItems).set({ releasedAmount: '0.00' });

  // 8. Annual Budgets (2025 historical + 2026 active)
  for (let i = 0; i < 6; i++) {
    const inst = sampleInstitutions[i];
    const prevTotal = (36000000 + i * 4500000).toFixed(2);
    const propTotal = (39500000 + i * 5000000).toFixed(2);
    const appTotal = (38000000 + i * 4800000).toFixed(2);

    // 2025 Historical Budget
    const [b2025] = await db
      .insert(annualBudgets)
      .values({
        institutionId: inst.id,
        financialYearId: fy2025.id,
        totalPreviousAllocation: '34000000.00',
        totalProposedAllocation: prevTotal,
        totalApprovedAllocation: prevTotal,
        status: 'approved',
        justification: '2025 Approved Provincial Estimates (Historical Record)',
        recommendations: 'Approved by Provincial Council.',
      })
      .returning();

    await db.insert(annualBudgetItems).values([
      {
        annualBudgetId: b2025.id,
        voteNumber: `400-01-0${i + 1}`,
        expenditureCategory: 'Recurrent',
        expenditureCode: '1001',
        descriptionEn: 'Salaries and Wages',
        descriptionSi: 'වැටුප් හා වේතන',
        descriptionTa: 'சம்பளம் மற்றும் ஊதியம்',
        previousYearAllocation: '22000000.00',
        proposedAllocation: (Number(prevTotal) * 0.65).toFixed(2),
        approvedAllocation: (Number(prevTotal) * 0.65).toFixed(2),
        justification: 'Approved cadre requirement',
      },
      {
        annualBudgetId: b2025.id,
        voteNumber: `400-02-0${i + 1}`,
        expenditureCategory: 'Capital',
        expenditureCode: '2102',
        descriptionEn: 'Infrastructure & Equipment',
        descriptionSi: 'යටිතල පහසුකම් සහ උපකරණ',
        descriptionTa: 'உட்கட்டமைப்பு மற்றும் உபகரணங்கள்',
        previousYearAllocation: '12000000.00',
        proposedAllocation: (Number(prevTotal) * 0.35).toFixed(2),
        approvedAllocation: (Number(prevTotal) * 0.35).toFixed(2),
        justification: 'Provincial capital development plan',
      },
    ]);

    // 2026 Current Budget
    const b2026Status = i < 4 ? 'approved' : i === 4 ? 'under_review' : 'submitted';
    const [b2026] = await db
      .insert(annualBudgets)
      .values({
        institutionId: inst.id,
        financialYearId: fy2026.id,
        totalPreviousAllocation: prevTotal,
        totalProposedAllocation: propTotal,
        totalApprovedAllocation: b2026Status === 'approved' ? appTotal : '0.00',
        status: b2026Status,
        justification: '2026 Annual Budget Proposal aligned with Uva Provincial Development Framework.',
        recommendations:
          b2026Status === 'approved' ? 'Approved with 5% recurrent ceiling adjustment.' : '',
      })
      .returning();

    await db.insert(annualBudgetItems).values([
      {
        annualBudgetId: b2026.id,
        voteNumber: `400-01-0${i + 1}`,
        expenditureCategory: 'Recurrent',
        expenditureCode: '1001',
        descriptionEn: 'Personal Emoluments & Cadre',
        descriptionSi: 'පෞද්ගලික පඩිනඩි',
        descriptionTa: 'ஆளணி வேதனம் மற்றும் ஊழியர் ஆளணி',
        previousYearAllocation: (Number(prevTotal) * 0.65).toFixed(2),
        proposedAllocation: (Number(propTotal) * 0.62).toFixed(2),
        approvedAllocation: b2026Status === 'approved' ? (Number(appTotal) * 0.62).toFixed(2) : '0.00',
        justification: 'Annual increments and approved recruitment',
      },
      {
        annualBudgetId: b2026.id,
        voteNumber: `400-02-0${i + 1}`,
        expenditureCategory: 'Capital',
        expenditureCode: '2102',
        descriptionEn: 'Capital Assets & Rehabilitation',
        descriptionSi: 'ප්‍රාග්ධන වත්කම් සහ පුනරුත්ථාපනය',
        descriptionTa: 'மூலதன சொத்துக்கள் மற்றும் புனரமைப்பு',
        previousYearAllocation: (Number(prevTotal) * 0.35).toFixed(2),
        proposedAllocation: (Number(propTotal) * 0.38).toFixed(2),
        approvedAllocation: b2026Status === 'approved' ? (Number(appTotal) * 0.38).toFixed(2) : '0.00',
        justification: 'Service delivery modernization',
      },
    ]);
  }

  // 9. Vote Allocations & Expenditures for FY 2026
  for (let i = 0; i < 8; i++) {
    const inst = sampleInstitutions[i];
    const orig1 = 24000000 + i * 2500000;
    const add1 = i % 2 === 0 ? 1500000 : 0;
    const rev1 = orig1 + add1;
    const exp1 = Math.round(rev1 * (0.64 + (i % 4) * 0.06));
    const rem1 = rev1 - exp1;

    const orig2 = 12000000 + i * 1200000;
    const add2 = 500000;
    const rev2 = orig2 + add2;
    const exp2 = Math.round(rev2 * (0.48 + (i % 3) * 0.11));
    const rem2 = rev2 - exp2;

    await db.insert(voteAllocations).values([
      {
        institutionId: inst.id,
        financialYearId: fy2026.id,
        voteNumber: `400-01-0${i + 1}`,
        voteDescriptionEn: 'Recurrent Expenditure - Personal Emoluments & Operations',
        voteDescriptionSi: 'පුනරාවර්තන වියදම් - පෞද්ගලික පඩිනඩි සහ මෙහෙයුම්',
        voteDescriptionTa: 'மீண்டுவரும் செலவினம் - ஆளணி வேதனம் மற்றும் செயற்பாடுகள்',
        expenditureCode: '1001',
        originalAllocation: orig1.toFixed(2),
        additionalAllocation: add1.toFixed(2),
        revisedAllocation: rev1.toFixed(2),
        amountReleased: Math.round(rev1 * 0.78).toFixed(2),
        expenditureRecorded: exp1.toFixed(2),
        remainingBalance: rem1.toFixed(2),
      },
      {
        institutionId: inst.id,
        financialYearId: fy2026.id,
        voteNumber: `400-02-0${i + 1}`,
        voteDescriptionEn: 'Capital Expenditure - Development & Asset Acquisition',
        voteDescriptionSi: 'ප්‍රාග්ධන වියදම් - සංවර්ධන සහ වත්කම් අත්පත් කරගැනීම',
        voteDescriptionTa: 'மூலதன செலவினம் - அபிவிருத்தி மற்றும் சொத்து கொள்முதல்',
        expenditureCode: '2102',
        originalAllocation: orig2.toFixed(2),
        additionalAllocation: add2.toFixed(2),
        revisedAllocation: rev2.toFixed(2),
        amountReleased: Math.round(rev2 * 0.65).toFixed(2),
        expenditureRecorded: exp2.toFixed(2),
        remainingBalance: rem2.toFixed(2),
      },
    ]);
  }

  // 10. Monthly Account Summaries
  for (let i = 0; i < 7; i++) {
    const inst = sampleInstitutions[i];
    for (const month of [9, 10, 11]) {
      if (month === 11 && i >= 5) continue;
      const receipts = (3400000 + i * 280000).toFixed(2);
      const exp = (3120000 + i * 255000).toFixed(2);
      const balance = (Number(receipts) - Number(exp)).toFixed(2);
      await db.insert(monthlyAccounts).values({
        institutionId: inst.id,
        financialYearId: fy2026.id,
        month,
        accountSummaryType: 'consolidated',
        totalReceipts: receipts,
        totalExpenditure: exp,
        closingBalance: balance,
        remarks: 'Monthly consolidated receipt & expenditure summary.',
        status: month <= 10 ? 'approved' : i % 2 === 0 ? 'submitted' : 'under_review',
        reviewComments: month <= 10 ? 'Reconciled with Treasury ledger.' : '',
      });
    }
  }

  // 11. Public Website Circulars, Notices & Downloadable Templates
  await db.insert(circulars).values([
    {
      circularNumber: 'UPFMS/FIN/2026/01',
      titleEn: 'Submission of Monthly Bank Reconciliation Statements for FY 2026',
      titleSi: '2026 මූල්‍ය වර්ෂය සඳහා මාසික බැංකු සැසඳුම් ප්‍රකාශන ඉදිරිපත් කිරීම',
      titleTa: '2026 நிதியாண்டிற்கான மாதாந்த வங்கி இணக்கக் கூற்றுக்களைச் சமர்ப்பித்தல்',
      summaryEn:
        'All Uva Provincial Council institutions and participating offices must submit certified monthly bank reconciliation statements via UPFMS before the 15th of each following month.',
      summarySi:
        'සියලුම ඌව පළාත් සභා ආයතන සහ අනුමත රාජ්‍ය ආයතන විසින් සෑම මසකම 15 වන දිනට පෙර සහතික කළ මාසික බැංකු සැසඳුම් ප්‍රකාශන UPFMS පද්ධතිය හරහා ඉදිරිපත් කළ යුතුය.',
      summaryTa:
        'அனைத்து ஊவா மாகாண சபை நிறுவனங்களும் பங்கேற்பு அரச அலுவலகங்களும் அடுத்த மாதத்தின் 15 ஆம் திகதிக்கு முன்னர் சான்றளிக்கப்பட்ட மாதாந்த வங்கி இணக்கக் கூற்றுக்களை UPFMS ஊடாக சமர்ப்பிக்க வேண்டும்.',
      issuedDate: '2026-01-08',
      category: 'Bank Reconciliation',
      isPublished: true,
    },
    {
      circularNumber: 'UPFMS/FIN/2026/04',
      titleEn: 'Procedure for Monthly Cash Requirement & Imprest Release Requests',
      titleSi: 'මාසික මුදල් අවශ්‍යතා සහ අග්‍රිම නිදහස් කිරීමේ ඉල්ලීම් ක්‍රියාපටිපාටිය',
      titleTa: 'மாதாந்த பணத் தேவை மற்றும் முற்பண நிதி விடுவிப்பு கோரிக்கை நடைமுறை',
      summaryEn:
        'Guidelines on submitting vote-wise monthly cash forecasts by the 20th of each month and reconciling actual cash releases separately from approved estimates.',
      summarySi:
        'සෑම මසකම 20 වන දිනට පෙර වැය ශීර්ෂ අනුව මාසික මුදල් අවශ්‍යතා ඉදිරිපත් කිරීම සහ අනුමත මුදල්වලින් වෙන්ව නිදහස් කළ මුදල් වාර්තා කිරීම පිළිබඳ උපදෙස්.',
      summaryTa:
        'ஒவ்வொரு மாதமும் 20 ஆம் திகதிக்கு முன்னர் வாக்கு வாரியான மாதாந்த பணத் தேவை முன்னறிவிப்புகளைச் சமர்ப்பித்தல் மற்றும் அனுமதிக்கப்பட்ட தொகையிலிருந்து உண்மையில் விடுவிக்கப்பட்ட நிதியைத் தனித்தனியாகப் பதிவு செய்வதற்கான வழிகாட்டல்கள்.',
      issuedDate: '2026-03-14',
      category: 'Treasury Releases',
      isPublished: true,
    },
    {
      circularNumber: 'UPFMS/BUD/2026/09',
      titleEn: 'Annual Budget Estimates Preparation & Vote Allocation Rules',
      titleSi: 'වාර්ෂික අයවැය ඇස්තමේන්තු සකස් කිරීම සහ වැය ශීර්ෂ වෙන්කිරීමේ නීති',
      titleTa: 'வருடாந்த வரவுசெலவுத் திட்ட மதிப்பீடுகள் தயாரிப்பு மற்றும் வாக்கு ஒதுக்கீட்டு விதிகள்',
      summaryEn:
        'Instructions for Heads of Institutions and Accounting Officers on submitting FY 2027 budget proposals with multi-year vote comparisons and justification annexes.',
      summarySi: 'ආයතන ප්‍රධානීන් සහ ගණකාධිකාරීවරුන් වෙත වාර්ෂික අයවැය යෝජනා සකස් කිරීම පිළිබඳ මාර්ගෝපදේශ.',
      summaryTa:
        'நிறுவனத் தலைவர்கள் மற்றும் கணக்கீட்டு உத்தியோகத்தர்களுக்கான பல ஆண்டு ஒப்பீடுகள் மற்றும் நியாயப்படுத்தல் இணைப்புகளுடன் வருடாந்த வரவுசெலவுத் திட்ட முன்மொழிவுகளைச் சமர்ப்பிப்பதற்கான அறிவுறுத்தல்கள்.',
      issuedDate: '2026-07-22',
      category: 'Annual Budget',
      isPublished: true,
    },
    {
      circularNumber: 'UPFMS/ACC/2026/12',
      titleEn: 'Year-End Account Closing & Final Monthly Summary Compliance',
      titleSi: 'වර්ෂ අවසාන ගිණුම් වසා දැමීම සහ අවසන් මාසික ගිණුම් සාරාංශ අනුකූලතාව',
      titleTa: 'ஆண்டு இறுதி கணக்கு முடித்தல் மற்றும் இறுதி மாதாந்த கணக்குச் சுருக்க இணக்கப்பாடு',
      summaryEn:
        'Mandatory schedule for settling unpresented cheques, finalizing vote expenditure adjustments, and certifying December monthly account summaries.',
      summarySi:
        'ඉදිරිපත් නොකළ චෙක්පත් නිරවුල් කිරීම, වැය ශීර්ෂ ගැලපීම් අවසන් කිරීම සහ දෙසැම්බර් මාසික ගිණුම් සාරාංශ සහතික කිරීමේ කාලසටහන.',
      summaryTa:
        'சமர்ப்பிக்கப்படாத காசோலைகளைத் தீர்ப்பதற்கும், வாக்குச் செலவினத் திருத்தங்களை இறுதி செய்வதற்கும், டிசம்பர் மாதாந்த கணக்குச் சுருக்கங்களைச் சான்றளிப்பதற்குமான கட்டாயக் கால அட்டவணை.',
      issuedDate: '2026-11-18',
      category: 'Year-End Closing',
      isPublished: true,
    },
  ]);

  await db.insert(notices).values([
    {
      titleEn: 'November 2026 Bank Reconciliation Portal Open Until December 15',
      titleSi: '2026 නොවැම්බර් මාසික බැංකු සැසඳුම් දෙසැම්බර් 15 දක්වා ඉදිරිපත් කළ හැක',
      titleTa: '2026 நவம்பர் மாத வங்கி இணக்கக் கூற்றுக்களை டிசம்பர் 15 வரை சமர்ப்பிக்கலாம்',
      bodyEn:
        'Institutions under Badulla and Monaragala districts are reminded to upload signed PDF/XLSX bank reconciliations for November 2026 prior to the statutory deadline.',
      bodySi:
        'බදුල්ල සහ මොණරාගල දිස්ත්‍රික්කවල සියලුම ආයතන 2026 නොවැම්බර් මාසයට අදාළ අත්සන් කළ බැංකු සැසඳුම් ප්‍රකාශන නියමිත දිනට පෙර පද්ධතියට උඩුගත කළ යුතුය.',
      bodyTa:
        'பதுளை மற்றும் மொனராகலை மாவட்டங்களின் கீழ் உள்ள அனைத்து நிறுவனங்களும் 2026 நவம்பர் மாதத்திற்கான கையொப்பமிடப்பட்ட PDF/XLSX வங்கி இணக்கக் கூற்றுக்களை இறுதித் திகதிக்கு முன்னர் பதிவேற்றுமாறு நினைவூட்டப்படுகின்றன.',
      priority: 'urgent',
      publishedDate: '2026-12-01',
      expiryDate: '2026-12-20',
      isPublished: true,
    },
    {
      titleEn: 'Workshop on UPFMS Vote Expenditure Monitoring for Accounting Officers',
      titleSi: 'ගණකාධිකාරී නිලධාරීන් සඳහා UPFMS වැය ශීර්ෂ අධීක්ෂණ වැඩමුළුව',
      titleTa: 'கணக்கீட்டு உத்தியோகத்தர்களுக்கான UPFMS வாக்குச் செலவினக் கண்காணிப்பு செயலமர்வு',
      bodyEn:
        'Training session for newly appointed institutional accounting officers at the Uva Provincial Council Auditorium, Badulla.',
      bodySi:
        'නවක ආයතනික ගණකාධිකාරී නිලධාරීන් සඳහා ඌව පළාත් සභා ශ්‍රවණාගාරයේදී පැවැත්වෙන පුහුණු වැඩමුළුව.',
      bodyTa:
        'புதிதாக நியமிக்கப்பட்ட நிறுவன கணக்கீட்டு உத்தியோகத்தர்களுக்கான பயிற்சி அமர்வு பதுளை ஊவா மாகாண சபை கேட்போர் கூடத்தில் நடைபெறும்.',
      priority: 'normal',
      publishedDate: '2026-11-25',
      expiryDate: '2026-12-31',
      isPublished: true,
    },
    {
      titleEn: 'Mandatory Institution Registry Verification for FY 2026',
      titleSi: '2026 මූල්‍ය වර්ෂය සඳහා ආයතනික නාමලේඛන තොරතුරු තහවුරු කිරීම',
      titleTa: '2026 நிதியாண்டிற்கான கட்டாய நிறுவனப் பதிவேடு சரிபார்ப்பு',
      bodyEn:
        'Please ensure official bank account numbers, Head of Institution details, and Account Officer contacts are kept up to date.',
      bodySi:
        'නිල බැංකු ගිණුම් අංක, ආයතන ප්‍රධානී තොරතුරු සහ ගිණුම් නිලධාරී සම්බන්ධතා තොරතුරු යාවත්කාලීනව පවත්වා ගන්න.',
      bodyTa:
        'அதிகாரப்பூர்வ வங்கிக் கணக்கு இலக்கங்கள், நிறுவனத் தலைவர் விபரங்கள் மற்றும் கணக்கு உத்தியோகத்தர் தொடர்புத் தகவல்கள் புதுப்பிக்கப்பட்டிருப்பதை உறுதி செய்யவும்.',
      priority: 'normal',
      publishedDate: '2026-10-15',
      expiryDate: '2026-12-31',
      isPublished: true,
    },
  ]);

  await db.insert(publicDocuments).values([
    {
      titleEn: 'Monthly Bank Reconciliation Return Template (XLSX)',
      titleSi: 'මාසික බැංකු සැසඳුම් ආකෘති පත්‍රය (XLSX)',
      titleTa: 'மாதாந்த வங்கி இணக்கக் கூற்று மாதிரிப் படிவம் (XLSX)',
      descriptionEn: 'Standardized provincial template for reporting Cash Book vs. Bank Statement balances.',
      descriptionSi: 'මුදල් පොත සහ බැංකු ප්‍රකාශන ශේෂයන් සැසඳීම සඳහා වන සම්මත පළාත් ආකෘති පත්‍රය.',
      descriptionTa: 'காசுப் புத்தகம் மற்றும் வங்கிக் கூற்று நிலுவைகளை ஒப்பிட்டு அறிக்கையிடுவதற்கான தரப்படுத்தப்பட்ட மாகாண மாதிரிப் படிவம்.',
      category: 'template',
      templateCode: 'TPL-BANK-REC',
      isPublished: true,
    },
    {
      titleEn: 'Monthly Cash Requirement Forecast Form (XLSX)',
      titleSi: 'මාසික මුදල් අවශ්‍යතා පුරෝකථන ආකෘතිය (XLSX)',
      titleTa: 'மாதாந்த பணத் தேவை முன்னறிவிப்புப் படிவம் (XLSX)',
      descriptionEn: 'Vote-wise monthly cash requirement breakdown format for imprest requests.',
      descriptionSi: 'අග්‍රිම ඉල්ලීම් සඳහා වැය ශීර්ෂ අනුව මාසික මුදල් අවශ්‍යතා ආකෘතිය.',
      descriptionTa: 'முற்பணக் கோரிக்கைகளுக்கான வாக்கு வாரியான மாதாந்த பணத் தேவைப் படிவம்.',
      category: 'form',
      templateCode: 'TPL-CASH-REQ',
      isPublished: true,
    },
    {
      titleEn: 'Annual Budget Estimate Submission Workbook (XLSX)',
      titleSi: 'වාර්ෂික අයවැය ඇස්තමේන්තු ඉදිරිපත් කිරීමේ ආකෘතිය (XLSX)',
      titleTa: 'வருடாந்த வரவுசெலவுத் திட்ட மதிப்பீட்டுச் சமர்ப்பிப்புப் படிவம் (XLSX)',
      descriptionEn: 'Recurrent and Capital vote proposal worksheet with prior-year variance columns.',
      descriptionSi: 'පුනරාවර්තන සහ ප්‍රාග්ධන වැය ශීර්ෂ යෝජනා සඳහා වන ආකෘති පත්‍රය.',
      descriptionTa: 'கடந்த ஆண்டு வேறுபாட்டு நிரல்களுடன் கூடிய மீண்டுவரும் மற்றும் மூலதன வாக்கு முன்மொழிவு பணித்தாள்.',
      category: 'template',
      templateCode: 'TPL-ANNUAL-BUDGET',
      isPublished: true,
    },
    {
      titleEn: 'UPFMS Financial Reporting & Compliance Guideline',
      titleSi: 'UPFMS මූල්‍ය වාර්තාකරණ සහ අනුකූලතා මාර්ගෝපදේශ සංග්‍රහය',
      titleTa: 'UPFMS நிதி அறிக்கையிடல் மற்றும் இணக்கப்பாட்டு வழிகாட்டி கையேடு',
      descriptionEn: 'Comprehensive procedural manual for Provincial Council and participating government institutions.',
      descriptionSi: 'පළාත් සභා සහ සහභාගී රාජ්‍ය ආයතන සඳහා වන සම්පූර්ණ ක්‍රියාපටිපාටි අත්පොත.',
      descriptionTa: 'மாகாண சபை மற்றும் பங்கேற்பு அரச நிறுவனங்களுக்கான முழுமையான நடைமுறைக் கையேடு.',
      category: 'guideline',
      templateCode: 'GUIDE-UPFMS-2026',
      isPublished: true,
    },
  ]);

  // 12. Initial Notifications & System Settings
  await db.insert(notifications).values([
    {
      recipientRole: 'super_admin',
      type: 'deadline_reminder',
      titleEn: 'November 2026 Reconciliation Compliance Check',
      titleSi: '2026 නොවැම්බර් බැංකු සැසඳුම් අනුකූලතා පරීක්ෂාව',
      titleTa: '2026 நவம்பர் வங்கி இணக்கப்பாட்டுச் சரிபார்ப்பு',
      messageEn: '3 sample institutions have pending November 2026 bank reconciliation submissions.',
      messageSi: 'නියැදි ආයතන 3 ක 2026 නොවැම්බර් බැංකු සැසඳුම් ඉදිරිපත් කිරීමට නියමිතව ඇත.',
      messageTa: '3 மாதிரி நிறுவனங்களின் 2026 நவம்பர் வங்கி இணக்கக் கூற்றுக்கள் சமர்ப்பிக்கப்பட வேண்டியுள்ளன.',
      linkModule: 'bank-reconciliation',
    },
    {
      recipientRole: 'financial_officer',
      type: 'new_submission',
      titleEn: 'Pending Cash Requirement Reviews',
      titleSi: 'සමාලෝචනය සඳහා පවතින මුදල් අවශ්‍යතා ඉල්ලීම්',
      titleTa: 'மீளாய்வுக்காகக் காத்திருக்கும் பணத் தேவைக் கோரிக்கைகள்',
      messageEn: 'New monthly cash requirement forecasts require officer verification and release scheduling.',
      messageSi: 'නව මාසික මුදල් අවශ්‍යතා ඉල්ලීම් නිලධාරී සමාලෝචනය සඳහා ඉදිරිපත් කර ඇත.',
      messageTa: 'புதிய மாதாந்த பணத் தேவை முன்னறிவிப்புகள் உத்தியோகத்தர் சரிபார்ப்பு மற்றும் நிதி விடுவிப்புக்காகக் காத்திருக்கின்றன.',
      linkModule: 'cash-requirements',
    },
  ]);

  await db.insert(systemSettings).values([
    {
      settingKey: 'institution_name_si',
      settingValue: 'ඌව පළාත් මූල්‍ය කළමනාකරණ කාර්යාලය',
      description: 'Official Sinhala Institution Name',
    },
    {
      settingKey: 'institution_name_ta',
      settingValue: 'ஊவா மாகாண நிதி முகாமைத்துவ அலுவலகம்',
      description: 'Official Tamil Institution Name',
    },
    {
      settingKey: 'institution_name_en',
      settingValue: 'Uva Provincial Financial Management Office',
      description: 'Official English Institution Name',
    },
    {
      settingKey: 'default_language',
      settingValue: 'si',
      description: 'Default interface language (si, ta, or en)',
    },
    {
      settingKey: 'currency_code',
      settingValue: 'LKR',
      description: 'Reporting Currency',
    },
    {
      settingKey: 'email_notifications_enabled',
      settingValue: 'false',
      description: 'SMTP / Email integration readiness flag',
    },
  ]);

  await db.insert(auditLogs).values({
    userEmail: 'system@upfms.uva.gov.lk',
    action: 'DATABASE_SEEDED',
    entityType: 'system',
    entityId: 'initial',
    newValues: { sampleInstitutionsCount: sampleInstitutions.length, financialYear: '2026' },
  });

  await ensureRevenueAndAdvanceBSeeded();
  await ensureFr66Seeded();
}

/**
 * Idempotent upgrade helper for already-seeded databases when Tamil (_ta) columns were added.
 */
async function ensureTamilBackfill(): Promise<void> {
  const taSetting = await db
    .select({ id: systemSettings.id })
    .from(systemSettings)
    .where(eq(systemSettings.settingKey, 'institution_name_ta'))
    .limit(1);

  if (taSetting.length > 0) {
    return;
  }

  console.log('Backfilling Tamil (_ta) translations across existing UPFMS database records...');

  await db
    .insert(systemSettings)
    .values({
      settingKey: 'institution_name_ta',
      settingValue: 'ஊவா மாகாண நிதி முகாமைத்துவ அலுவலகம்',
      description: 'Official Tamil Institution Name',
    })
    .onConflictDoNothing({ target: systemSettings.settingKey });

  await db
    .update(systemSettings)
    .set({ description: 'Default interface language (si, ta, or en)' })
    .where(eq(systemSettings.settingKey, 'default_language'));

  await db
    .update(financialYears)
    .set({ labelTa: '2025 நிதி ஆண்டு' })
    .where(and(eq(financialYears.yearCode, '2025'), eq(financialYears.labelTa, '')));
  await db
    .update(financialYears)
    .set({ labelTa: '2026 நிதி ஆண்டு' })
    .where(and(eq(financialYears.yearCode, '2026'), eq(financialYears.labelTa, '')));

  const roleTa: Array<{ slug: string; nameTa: string; descriptionTa: string }> = [
    {
      slug: 'super_admin',
      nameTa: 'பிரதான நிர்வாகி',
      descriptionTa: 'முழுமையான முறைமை நிர்வாகம், பயனர் பாத்திரங்கள், அமைப்புகள் மற்றும் மாகாண மேற்பார்வை.',
    },
    {
      slug: 'financial_officer',
      nameTa: 'நிதி முகாமைத்துவ உத்தியோகத்தர்',
      descriptionTa: 'நிறுவன சமர்ப்பிப்புகளை மீளாய்வு செய்தல், அனுமதித்தல், நிதி விடுவிப்புகளைப் பதிவு செய்தல் மற்றும் அறிக்கை தயாரித்தல்.',
    },
    {
      slug: 'institution_user',
      nameTa: 'நிறுவனப் பயனர்',
      descriptionTa: 'ஒதுக்கப்பட்ட நிறுவனத்திற்கான வங்கி இணக்கக் கூற்றுக்கள், பணத் தேவைகள், வரவுசெலவுத் திட்டம் மற்றும் மாதாந்த கணக்குகளைச் சமர்ப்பித்தல்.',
    },
  ];
  for (const r of roleTa) {
    await db
      .update(roles)
      .set({ nameTa: r.nameTa, descriptionTa: r.descriptionTa })
      .where(and(eq(roles.slug, r.slug), eq(roles.nameTa, '')));
  }

  const permTa: Record<string, string> = {
    manage_institutions: 'நிறுவனங்களை நிர்வகித்தல்',
    manage_users: 'பயனர்கள் மற்றும் பாத்திரங்கள்',
    review_bank_reconciliation: 'வங்கி இணக்கக் கூற்று மீளாய்வு',
    review_cash_requirements: 'பணத் தேவைகள் மீளாய்வு',
    record_cash_release: 'நிதி விடுவிப்புகளைப் பதிவு செய்தல்',
    review_annual_budgets: 'வருடாந்த வரவுசெலவுத் திட்ட மீளாய்வு',
    monitor_vote_expenditure: 'வாக்கு ஒதுக்கீடு மற்றும் செலவு கண்காணிப்பு',
    review_monthly_accounts: 'மாதாந்த கணக்குகள் மீளாய்வு',
    generate_reports: 'அதிகாரப்பூர்வ அறிக்கைகளை உருவாக்குதல்',
    send_notifications: 'நிறுவன அறிவித்தல்களை அனுப்புதல்',
    publish_cms: 'சுற்றறிக்கைகள் மற்றும் இணைய உள்ளடக்கத்தை வெளியிடுதல்',
    view_audit_logs: 'கணக்காய்வுப் பதிவைப் பார்வையிடுதல்',
    submit_institutional_data: 'நிறுவன நிதித் தரவுகளைச் சமர்ப்பித்தல்',
  };
  for (const [code, nameTa] of Object.entries(permTa)) {
    await db
      .update(permissions)
      .set({ nameTa })
      .where(and(eq(permissions.code, code), eq(permissions.nameTa, '')));
  }

  const catTa: Record<string, string> = {
    UPC_MIN: 'மாகாண அமைச்சுக்கள் மற்றும் செயலகங்கள்',
    UPC_DEPT: 'மாகாண திணைக்களங்கள்',
    UPC_LA: 'உள்ளூராட்சி மன்றங்கள்',
    UPC_HEALTH: 'மாகாண சுகாதார நிறுவனங்கள்',
    UPC_EDU: 'வலயக் கல்வி அலுவலகங்கள்',
    GOV_PARTNER: 'அனுமதிக்கப்பட்ட பங்கேற்பு அரச நிறுவனங்கள்',
  };
  for (const [code, nameTa] of Object.entries(catTa)) {
    await db
      .update(institutionCategories)
      .set({ nameTa })
      .where(and(eq(institutionCategories.code, code), eq(institutionCategories.nameTa, '')));
  }

  const instTa: Array<{
    code: string;
    nameTa: string;
    parentDepartmentTa: string;
    addressTa: string;
  }> = [
    {
      code: 'UVA-CS-001',
      nameTa: 'பிரதம செயலாளர் செயலகம் - ஊவா மாகாணம் [மாதிரி]',
      parentDepartmentTa: 'ஊவா மாகாண சபை',
      addressTa: 'கிங்ஸ் வீதி, பதுளை 90000',
    },
    {
      code: 'UVA-TR-002',
      nameTa: 'மாகாண திறைசேரி - ஊவா மாகாணம் [மாதிரி]',
      parentDepartmentTa: 'நிதி மற்றும் திட்டமிடல் அமைச்சு - ஊவா',
      addressTa: 'மாகாண சபை வளாகம், பதுளை',
    },
    {
      code: 'UVA-HL-003',
      nameTa: 'மாகாண சுகாதார சேவைகள் திணைக்களம் - ஊவா [மாதிரி]',
      parentDepartmentTa: 'மாகாண சுகாதார அமைச்சு - ஊவா',
      addressTa: 'கெப்பெட்டிபொல வீதி, பதுளை',
    },
    {
      code: 'UVA-ED-004',
      nameTa: 'வலயக் கல்வி அலுவலகம் - பதுளை [மாதிரி]',
      parentDepartmentTa: 'மாகாண கல்வித் திணைக்களம்',
      addressTa: 'பண்டாரநாயக்க மாவத்தை, பதுளை',
    },
    {
      code: 'UVA-ED-005',
      nameTa: 'வலயக் கல்வி அலுவலகம் - மொனராகலை [மாதிரி]',
      parentDepartmentTa: 'மாகாண கல்வித் திணைக்களம்',
      addressTa: 'கச்சேரி வீதி, மொனராகலை',
    },
    {
      code: 'UVA-LA-006',
      nameTa: 'பதுளை மாநகர சபை [மாதிரி]',
      parentDepartmentTa: 'உள்ளூராட்சி திணைக்களம் - ஊவா',
      addressTa: 'நகர மண்டபம், பதுளை',
    },
    {
      code: 'UVA-LA-007',
      nameTa: 'வெல்லவாய பிரதேச சபை [மாதிரி]',
      parentDepartmentTa: 'உள்ளூராட்சி திணைக்களம் - ஊவா',
      addressTa: 'பிரதான வீதி, வெல்லவாய',
    },
    {
      code: 'UVA-AG-008',
      nameTa: 'மாகாண விவசாயத் திணைக்களம் - ஊவா [மாதிரி]',
      parentDepartmentTa: 'மாகாண விவசாய அமைச்சு - ஊவா',
      addressTa: 'பிந்துனுவெவ வீதி, பண்டாரவளை',
    },
    {
      code: 'UVA-HL-009',
      nameTa: 'மாவட்ட பொது வைத்தியசாலை - மொனராகலை [மாதிரி]',
      parentDepartmentTa: 'மாகாண சுகாதார சேவைகள் திணைக்களம்',
      addressTa: 'வைத்தியசாலை சந்தி, மொனராகலை',
    },
    {
      code: 'UVA-RD-010',
      nameTa: 'மாகாண வீதி அபிவிருத்தி அதிகாரசபை - ஊவா [மாதிரி]',
      parentDepartmentTa: 'மாகாண வீதி மற்றும் உட்கட்டமைப்பு அமைச்சு',
      addressTa: 'பசறை வீதி, பதுளை',
    },
  ];
  for (const row of instTa) {
    await db
      .update(institutions)
      .set({
        nameTa: row.nameTa,
        parentDepartmentTa: row.parentDepartmentTa,
        addressTa: row.addressTa,
      })
      .where(and(eq(institutions.institutionCode, row.code), eq(institutions.nameTa, '')));
  }

  await db
    .update(cashRequirementItems)
    .set({ expenditureDescriptionTa: 'ஆளணி வேதனம் மற்றும் கொடுப்பனவுகள்' })
    .where(
      and(
        eq(cashRequirementItems.expenditureCode, '1001'),
        eq(cashRequirementItems.expenditureDescriptionTa, ''),
      ),
    );
  await db
    .update(cashRequirementItems)
    .set({ expenditureDescriptionTa: 'விநியோகங்கள், பயன்பாட்டு சேவைகள் மற்றும் பராமரிப்பு' })
    .where(
      and(
        eq(cashRequirementItems.expenditureCode, '1405'),
        eq(cashRequirementItems.expenditureDescriptionTa, ''),
      ),
    );

  await db
    .update(annualBudgetItems)
    .set({ descriptionTa: 'சம்பளம் மற்றும் ஊதியம்' })
    .where(
      and(
        eq(annualBudgetItems.descriptionEn, 'Salaries and Wages'),
        eq(annualBudgetItems.descriptionTa, ''),
      ),
    );
  await db
    .update(annualBudgetItems)
    .set({ descriptionTa: 'உட்கட்டமைப்பு மற்றும் உபகரணங்கள்' })
    .where(
      and(
        eq(annualBudgetItems.descriptionEn, 'Infrastructure & Equipment'),
        eq(annualBudgetItems.descriptionTa, ''),
      ),
    );
  await db
    .update(annualBudgetItems)
    .set({ descriptionTa: 'ஆளணி வேதனம் மற்றும் ஊழியர் ஆளணி' })
    .where(
      and(
        eq(annualBudgetItems.descriptionEn, 'Personal Emoluments & Cadre'),
        eq(annualBudgetItems.descriptionTa, ''),
      ),
    );
  await db
    .update(annualBudgetItems)
    .set({ descriptionTa: 'மூலதன சொத்துக்கள் மற்றும் புனரமைப்பு' })
    .where(
      and(
        eq(annualBudgetItems.descriptionEn, 'Capital Assets & Rehabilitation'),
        eq(annualBudgetItems.descriptionTa, ''),
      ),
    );

  await db
    .update(voteAllocations)
    .set({ voteDescriptionTa: 'மீண்டுவரும் செலவினம் - ஆளணி வேதனம் மற்றும் செயற்பாடுகள்' })
    .where(
      and(
        eq(voteAllocations.expenditureCode, '1001'),
        eq(voteAllocations.voteDescriptionTa, ''),
      ),
    );
  await db
    .update(voteAllocations)
    .set({ voteDescriptionTa: 'மூலதன செலவினம் - அபிவிருத்தி மற்றும் சொத்து கொள்முதல்' })
    .where(
      and(
        eq(voteAllocations.expenditureCode, '2102'),
        eq(voteAllocations.voteDescriptionTa, ''),
      ),
    );

  const circularTa = [
    {
      num: 'UPFMS/FIN/2026/01',
      titleTa: '2026 நிதியாண்டிற்கான மாதாந்த வங்கி இணக்கக் கூற்றுக்களைச் சமர்ப்பித்தல்',
      summaryTa:
        'அனைத்து ஊவா மாகாண சபை நிறுவனங்களும் பங்கேற்பு அரச அலுவலகங்களும் அடுத்த மாதத்தின் 15 ஆம் திகதிக்கு முன்னர் சான்றளிக்கப்பட்ட மாதாந்த வங்கி இணக்கக் கூற்றுக்களை UPFMS ஊடாக சமர்ப்பிக்க வேண்டும்.',
    },
    {
      num: 'UPFMS/FIN/2026/04',
      titleTa: 'மாதாந்த பணத் தேவை மற்றும் முற்பண நிதி விடுவிப்பு கோரிக்கை நடைமுறை',
      summaryTa:
        'ஒவ்வொரு மாதமும் 20 ஆம் திகதிக்கு முன்னர் வாக்கு வாரியான மாதாந்த பணத் தேவை முன்னறிவிப்புகளைச் சமர்ப்பித்தல் மற்றும் அனுமதிக்கப்பட்ட தொகையிலிருந்து உண்மையில் விடுவிக்கப்பட்ட நிதியைத் தனித்தனியாகப் பதிவு செய்வதற்கான வழிகாட்டல்கள்.',
    },
    {
      num: 'UPFMS/BUD/2026/09',
      titleTa: 'வருடாந்த வரவுசெலவுத் திட்ட மதிப்பீடுகள் தயாரிப்பு மற்றும் வாக்கு ஒதுக்கீட்டு விதிகள்',
      summaryTa:
        'நிறுவனத் தலைவர்கள் மற்றும் கணக்கீட்டு உத்தியோகத்தர்களுக்கான பல ஆண்டு ஒப்பீடுகள் மற்றும் நியாயப்படுத்தல் இணைப்புகளுடன் வருடாந்த வரவுசெலவுத் திட்ட முன்மொழிவுகளைச் சமர்ப்பிப்பதற்கான அறிவுறுத்தல்கள்.',
    },
    {
      num: 'UPFMS/ACC/2026/12',
      titleTa: 'ஆண்டு இறுதி கணக்கு முடித்தல் மற்றும் இறுதி மாதாந்த கணக்குச் சுருக்க இணக்கப்பாடு',
      summaryTa:
        'சமர்ப்பிக்கப்படாத காசோலைகளைத் தீர்ப்பதற்கும், வாக்குச் செலவினத் திருத்தங்களை இறுதி செய்வதற்கும், டிசம்பர் மாதாந்த கணக்குச் சுருக்கங்களைச் சான்றளிப்பதற்குமான கட்டாயக் கால அட்டவணை.',
    },
  ];
  for (const c of circularTa) {
    await db
      .update(circulars)
      .set({ titleTa: c.titleTa, summaryTa: c.summaryTa })
      .where(and(eq(circulars.circularNumber, c.num), eq(circulars.titleTa, '')));
  }

  const noticeTa = [
    {
      titleEn: 'November 2026 Bank Reconciliation Portal Open Until December 15',
      titleTa: '2026 நவம்பர் மாத வங்கி இணக்கக் கூற்றுக்களை டிசம்பர் 15 வரை சமர்ப்பிக்கலாம்',
      bodyTa:
        'பதுளை மற்றும் மொனராகலை மாவட்டங்களின் கீழ் உள்ள அனைத்து நிறுவனங்களும் 2026 நவம்பர் மாதத்திற்கான கையொப்பமிடப்பட்ட PDF/XLSX வங்கி இணக்கக் கூற்றுக்களை இறுதித் திகதிக்கு முன்னர் பதிவேற்றுமாறு நினைவூட்டப்படுகின்றன.',
    },
    {
      titleEn: 'Workshop on UPFMS Vote Expenditure Monitoring for Accounting Officers',
      titleTa: 'கணக்கீட்டு உத்தியோகத்தர்களுக்கான UPFMS வாக்குச் செலவினக் கண்காணிப்பு செயலமர்வு',
      bodyTa:
        'புதிதாக நியமிக்கப்பட்ட நிறுவன கணக்கீட்டு உத்தியோகத்தர்களுக்கான பயிற்சி அமர்வு பதுளை ஊவா மாகாண சபை கேட்போர் கூடத்தில் நடைபெறும்.',
    },
    {
      titleEn: 'Mandatory Institution Registry Verification for FY 2026',
      titleTa: '2026 நிதியாண்டிற்கான கட்டாய நிறுவனப் பதிவேடு சரிபார்ப்பு',
      bodyTa:
        'அதிகாரப்பூர்வ வங்கிக் கணக்கு இலக்கங்கள், நிறுவனத் தலைவர் விபரங்கள் மற்றும் கணக்கு உத்தியோகத்தர் தொடர்புத் தகவல்கள் புதுப்பிக்கப்பட்டிருப்பதை உறுதி செய்யவும்.',
    },
  ];
  for (const n of noticeTa) {
    await db
      .update(notices)
      .set({ titleTa: n.titleTa, bodyTa: n.bodyTa })
      .where(and(eq(notices.titleEn, n.titleEn), eq(notices.titleTa, '')));
  }

  const docTa = [
    {
      code: 'TPL-BANK-REC',
      titleTa: 'மாதாந்த வங்கி இணக்கக் கூற்று மாதிரிப் படிவம் (XLSX)',
      descriptionTa:
        'காசுப் புத்தகம் மற்றும் வங்கிக் கூற்று நிலுவைகளை ஒப்பிட்டு அறிக்கையிடுவதற்கான தரப்படுத்தப்பட்ட மாகாண மாதிரிப் படிவம்.',
    },
    {
      code: 'TPL-CASH-REQ',
      titleTa: 'மாதாந்த பணத் தேவை முன்னறிவிப்புப் படிவம் (XLSX)',
      descriptionTa: 'முற்பணக் கோரிக்கைகளுக்கான வாக்கு வாரியான மாதாந்த பணத் தேவைப் படிவம்.',
    },
    {
      code: 'TPL-ANNUAL-BUDGET',
      titleTa: 'வருடாந்த வரவுசெலவுத் திட்ட மதிப்பீட்டுச் சமர்ப்பிப்புப் படிவம் (XLSX)',
      descriptionTa:
        'கடந்த ஆண்டு வேறுபாட்டு நிரல்களுடன் கூடிய மீண்டுவரும் மற்றும் மூலதன வாக்கு முன்மொழிவு பணித்தாள்.',
    },
    {
      code: 'GUIDE-UPFMS-2026',
      titleTa: 'UPFMS நிதி அறிக்கையிடல் மற்றும் இணக்கப்பாட்டு வழிகாட்டி கையேடு',
      descriptionTa: 'மாகாண சபை மற்றும் பங்கேற்பு அரச நிறுவனங்களுக்கான முழுமையான நடைமுறைக் கையேடு.',
    },
  ];
  for (const d of docTa) {
    await db
      .update(publicDocuments)
      .set({ titleTa: d.titleTa, descriptionTa: d.descriptionTa })
      .where(and(eq(publicDocuments.templateCode, d.code), eq(publicDocuments.titleTa, '')));
  }

  await db
    .update(notifications)
    .set({
      titleTa: '2026 நவம்பர் வங்கி இணக்கப்பாட்டுச் சரிபார்ப்பு',
      messageTa:
        '3 மாதிரி நிறுவனங்களின் 2026 நவம்பர் வங்கி இணக்கக் கூற்றுக்கள் சமர்ப்பிக்கப்பட வேண்டியுள்ளன.',
    })
    .where(
      and(
        eq(notifications.titleEn, 'November 2026 Reconciliation Compliance Check'),
        eq(notifications.titleTa, ''),
      ),
    );

  await db
    .update(notifications)
    .set({
      titleTa: 'மீளாய்வுக்காகக் காத்திருக்கும் பணத் தேவைக் கோரிக்கைகள்',
      messageTa:
        'புதிய மாதாந்த பணத் தேவை முன்னறிவிப்புகள் உத்தியோகத்தர் சரிபார்ப்பு மற்றும் நிதி விடுவிப்புக்காகக் காத்திருக்கின்றன.',
    })
    .where(
      and(
        eq(notifications.titleEn, 'Pending Cash Requirement Reviews'),
        eq(notifications.titleTa, ''),
      ),
    );
}

/**
 * Idempotent upgrade helper to migrate the official institution name from
 * Unit (ඒකකය / அலகு) to Office (කාර්යාලය / அலுவலகம்) in existing databases.
 */
async function ensureOfficeNameUpdated(): Promise<void> {
  await db
    .update(systemSettings)
    .set({ settingValue: 'ඌව පළාත් මූල්‍ය කළමනාකරණ කාර්යාලය' })
    .where(
      and(
        eq(systemSettings.settingKey, 'institution_name_si'),
        eq(systemSettings.settingValue, 'ඌව පළාත් මූල්‍ය කළමනාකරණ ඒකකය'),
      ),
    );

  await db
    .update(systemSettings)
    .set({ settingValue: 'ஊவா மாகாண நிதி முகாமைத்துவ அலுவலகம்' })
    .where(
      and(
        eq(systemSettings.settingKey, 'institution_name_ta'),
        eq(systemSettings.settingValue, 'ஊவா மாகாண நிதி முகாமைத்துவ அலகு'),
      ),
    );

  await db
    .update(systemSettings)
    .set({ settingValue: 'Uva Provincial Financial Management Office' })
    .where(
      and(
        eq(systemSettings.settingKey, 'institution_name_en'),
        eq(systemSettings.settingValue, 'Uva Provincial Financial Management Unit'),
      ),
    );
}

/**
 * Idempotent helper to seed Revenue Remittances, Advance 'B' Accounts,
 * and their downloadable XLSX templates on both fresh and existing databases.
 */
async function ensureRevenueAndAdvanceBSeeded(): Promise<void> {
  const [activeFy] = await db
    .select()
    .from(financialYears)
    .where(eq(financialYears.isActive, true))
    .limit(1);

  if (!activeFy) return;

  const activeInsts = await db
    .select()
    .from(institutions)
    .where(eq(institutions.status, 'active'))
    .orderBy(institutions.id);

  if (activeInsts.length === 0) return;

  const backupCount = await db.select({ value: count() }).from(monthEndBackups);
  if ((backupCount[0]?.value ?? 0) > 0) return;

  const revCount = await db.select({ value: count() }).from(revenueRemittances);
  if ((revCount[0]?.value ?? 0) === 0) {
    const revHeads = [
      {
        code: 'REV-1001-01',
        en: 'Stamp Duty & Registration Fees [Sample]',
        si: 'මුද්දර ගාස්තු සහ ලියාපදිංචි ගාස්තු [නියැදි]',
        ta: 'முத்திரைக் கட்டணம் மற்றும் பதிவுக் கட்டணங்கள் [மாதிரி]',
      },
      {
        code: 'REV-1002-04',
        en: 'Motor Traffic & Licensing Revenue [Sample]',
        si: 'මෝටර් රථ ප්‍රවාහන හා බලපත්‍ර ආදායම [නියැදි]',
        ta: 'மோட்டார் போக்குவரத்து மற்றும் அனுமதிப்பத்திர வருமானம் [மாதிரி]',
      },
      {
        code: 'REV-1003-02',
        en: 'Hospital & Laboratory User Fees [Sample]',
        si: 'රෝහල් සහ රසායනාගාර සේවා ගාස්තු [නියැදි]',
        ta: 'வைத்தியசாலை மற்றும் ஆய்வுகூட சேவைக் கட்டணங்கள் [மாதிரி]',
      },
      {
        code: 'REV-1004-03',
        en: 'Local Rates, Trade Licenses & Rents [Sample]',
        si: 'වරිපනම්, වෙළඳ බලපත්‍ර සහ කුලී ආදායම [නියැදි]',
        ta: 'ஆதன வரி, வர்த்தக அனுமதி மற்றும் வாடகை வருமானம் [மாதிரி]',
      },
    ];
    const revStatuses = ['approved', 'approved', 'submitted', 'under_review', 'returned_for_correction', 'resubmitted', 'submitted'];
    const revSeedRows: Array<typeof revenueRemittances.$inferInsert> = [];

    // Leave the last 3 institutions unremitted in month 11 so pending reminders work immediately
    for (let i = 0; i < Math.min(7, activeInsts.length); i++) {
      const inst = activeInsts[i];
      const head = revHeads[i % revHeads.length];
      const collected = 950000 + i * 240000;
      const remitted = i === 4 ? collected - 125000 : i === 5 ? collected - 45000 : collected;
      const pending = collected - remitted;
      revSeedRows.push({
        institutionId: inst.id,
        financialYearId: activeFy.id,
        month: 11,
        revenueCode: head.code,
        revenueHeadEn: head.en,
        revenueHeadSi: head.si,
        revenueHeadTa: head.ta,
        collectedAmount: collected.toFixed(2),
        remittedAmount: remitted.toFixed(2),
        pendingBalance: pending.toFixed(2),
        treasuryReceiptNumber: `TR-2026-11-${String(1041 + i)}`,
        remittanceDate: `2026-11-${String(12 + i).padStart(2, '0')}`,
        bankReference: `BOC-UVA-${88120 + i}`,
        remarks:
          pending > 0
            ? 'Partial remittance; balance cheque clearing in progress.'
            : 'Full provincial revenue collected and remitted to Treasury.',
        status: revStatuses[i % revStatuses.length],
        reviewComments:
          revStatuses[i % revStatuses.length] === 'returned_for_correction'
            ? 'Please remit remaining LKR 125,000.00 balance and attach Treasury receipt.'
            : revStatuses[i % revStatuses.length] === 'approved'
            ? 'Verified against Provincial Treasury cash book.'
            : '',
      });
    }
    await db.insert(revenueRemittances).values(revSeedRows);
  }

  // Ensure the first approved revenue remittance has a sample Head Office Official Receipt
  const issuedRevRows = await db
    .select({ id: revenueRemittances.id })
    .from(revenueRemittances)
    .where(ne(revenueRemittances.headOfficeReceiptNumber, ''))
    .limit(1);

  if (issuedRevRows.length === 0) {
    const [firstApprovedRev] = await db
      .select({ id: revenueRemittances.id })
      .from(revenueRemittances)
      .where(eq(revenueRemittances.status, 'approved'))
      .orderBy(revenueRemittances.id)
      .limit(1);
    if (firstApprovedRev) {
      await db
        .update(revenueRemittances)
        .set({
          headOfficeReceiptNumber: `UPFMS-RCT-${activeFy.yearCode}-0001`,
          receiptIssuedAt: new Date(),
          receiptRemarks:
            'Official Head Office receipt issued upon Provincial Treasury cash book verification.',
        })
        .where(eq(revenueRemittances.id, firstApprovedRev.id));
    }
  }

  const advCount = await db.select({ value: count() }).from(advanceBAccounts);
  if ((advCount[0]?.value ?? 0) === 0) {
    const advStatuses = ['approved', 'approved', 'submitted', 'under_review', 'returned_for_correction', 'submitted', 'approved'];
    const advSeedRows: Array<typeof advanceBAccounts.$inferInsert> = [];

    // Leave the last 3 institutions unsubmitted in month 11 so Advance 'B' information request reminders work
    for (let i = 0; i < Math.min(7, activeInsts.length); i++) {
      const inst = activeInsts[i];
      const limit = 15000000 + i * 2000000;
      const opening = 10800000 + i * 1450000;
      const debits = 1250000 + i * 180000;
      const credits = 980000 + i * 130000;
      const closing = i === 3 ? limit + 320000 : opening + debits - credits;
      const actualDebits = i === 3 ? closing - opening + credits : debits;

      advSeedRows.push({
        institutionId: inst.id,
        financialYearId: activeFy.id,
        month: 11,
        advanceAccountCode: `ADV-B-${30101 + i}`,
        accountTitleEn: `Public Officers' Advance Account 'B' - ${inst.institutionCode} [Sample]`,
        accountTitleSi: `රාජ්‍ය නිලධාරීන්ගේ අත්තිකාරම් 'බී' ගිණුම - ${inst.institutionCode} [නියැදි]`,
        accountTitleTa: `அரச உத்தியோகத்தர் முற்பணம் 'B' கணக்கு - ${inst.institutionCode} [மாதிரி]`,
        authorizedDebitLimit: limit.toFixed(2),
        openingBalance: opening.toFixed(2),
        monthlyDebits: actualDebits.toFixed(2),
        monthlyCredits: credits.toFixed(2),
        closingBalance: closing.toFixed(2),
        activeBorrowersCount: 145 + i * 28,
        overdueRecoveriesAmount: (i === 3 ? 285000 : 45000 + i * 15000).toFixed(2),
        reconciledWithTreasury: i !== 4,
        remarks:
          i === 3
            ? 'Closing balance temporarily exceeded authorized debit limit due to distress loan surge.'
            : 'Monthly Advance B schedule reconciled with payroll recoveries.',
        status: advStatuses[i % advStatuses.length],
        reviewComments:
          advStatuses[i % advStatuses.length] === 'returned_for_correction'
            ? 'Please attach signed Treasury Advance B reconciliation schedule.'
            : advStatuses[i % advStatuses.length] === 'approved'
            ? 'Within authorized debit limit and reconciled.'
            : '',
      });
    }
    await db.insert(advanceBAccounts).values(advSeedRows);
  }

  // Ensure downloadable public templates for Revenue Remittances and Advance 'B' Accounts exist
  const existingRevTpl = await db
    .select({ id: publicDocuments.id })
    .from(publicDocuments)
    .where(eq(publicDocuments.templateCode, 'TPL-REV-REMIT'))
    .limit(1);

  if (existingRevTpl.length === 0) {
    await db.insert(publicDocuments).values({
      titleEn: 'Monthly Provincial Revenue Remittance Return (XLSX)',
      titleSi: 'මාසික පළාත් ආදායම් ප්‍රේෂණ ප්‍රකාශන ආකෘතිය (XLSX)',
      titleTa: 'மாதாந்த மாகாண வருமான அனுப்புகைப் படிவம் (XLSX)',
      descriptionEn:
        'Standardized format for reporting collected provincial revenue, Treasury remittances, and receipt numbers.',
      descriptionSi:
        'රැස් කළ පළාත් ආදායම්, පළාත් භාණ්ඩාගාර ප්‍රේෂණ සහ රිසිට්පත් අංක වාර්තා කිරීමේ සම්මත ආකෘතිය.',
      descriptionTa:
        'வசூலிக்கப்பட்ட மாகாண வருமானம், திறைசேரி அனுப்புகை மற்றும் பற்றுச்சீட்டு இலக்கங்களை அறிக்கையிடும் படிவம்.',
      category: 'template',
      templateCode: 'TPL-REV-REMIT',
      isPublished: true,
    });
  }

  const existingAdvTpl = await db
    .select({ id: publicDocuments.id })
    .from(publicDocuments)
    .where(eq(publicDocuments.templateCode, 'TPL-ADV-B'))
    .limit(1);

  if (existingAdvTpl.length === 0) {
    await db.insert(publicDocuments).values({
      titleEn: "Monthly Public Officers' Advance 'B' Account Return (XLSX)",
      titleSi: "මාසික රාජ්‍ය නිලධාරීන්ගේ අත්තිකාරම් 'බී' ගිණුම් වාර්තා ආකෘතිය (XLSX)",
      titleTa: "மாதாந்த அரச உத்தியோகத்தர் முற்பணம் 'B' கணக்குப் படிவம் (XLSX)",
      descriptionEn:
        "Monthly Advance Account 'B' schedule capturing authorized debit limits, advances granted, recoveries, and overdue balances.",
      descriptionSi:
        "අනුමත හර සීමාවන්, මාසික අත්තිකාරම් ගෙවීම්, අයකර ගැනීම් සහ හිඟ ශේෂයන් ඇතුළත් අත්තිකාරම් 'බී' ආකෘතිය.",
      descriptionTa:
        "அங்கீகரிக்கப்பட்ட வரவு வரம்பு, மாதாந்த முற்பணங்கள், மீள்பெறுதல்கள் மற்றும் நிலுவைகளைப் பதிவு செய்யும் முற்பணம் 'B' படிவம்.",
      category: 'template',
      templateCode: 'TPL-ADV-B',
      isPublished: true,
    });
  }
}

/**
 * Idempotent helper to seed additional operational vote lines (so 1->N, N->1, N->M
 * FR 66 transfers work immediately), sample FR 66 transfer requests, and TPL-FR66 template.
 */
async function ensureFr66Seeded(): Promise<void> {
  const [activeFy] = await db
    .select()
    .from(financialYears)
    .where(eq(financialYears.isActive, true))
    .limit(1);
  if (!activeFy) return;

  const activeInsts = await db
    .select()
    .from(institutions)
    .where(eq(institutions.status, 'active'))
    .orderBy(institutions.id);
  if (activeInsts.length === 0) return;

  // Ensure the first 5 institutions have 4 votes each so 1->N, N->1, N->M FR 66 transfers are testable immediately
  for (let i = 0; i < Math.min(5, activeInsts.length); i++) {
    const inst = activeInsts[i];
    await db
      .insert(voteAllocations)
      .values([
        {
          institutionId: inst.id,
          financialYearId: activeFy.id,
          voteNumber: `400-03-0${i + 1}`,
          voteDescriptionEn: 'Recurrent Expenditure - Travelling, Fuel & Vehicle Maintenance',
          voteDescriptionSi: 'පුනරාවර්තන වියදම් - ගමන් වියදම්, ඉන්ධන සහ වාහන නඩත්තු',
          voteDescriptionTa: 'மீண்டுவரும் செலவினம் - பயணச் செலவு, எரிபொருள் மற்றும் வாகன பராமரிப்பு',
          expenditureCode: '1202',
          originalAllocation: '4500000.00',
          additionalAllocation: '0.00',
          revisedAllocation: '4500000.00',
          amountReleased: '3100000.00',
          expenditureRecorded: '2150000.00',
          remainingBalance: '2350000.00',
        },
        {
          institutionId: inst.id,
          financialYearId: activeFy.id,
          voteNumber: `400-04-0${i + 1}`,
          voteDescriptionEn: 'Recurrent Expenditure - Utilities, IT & Office Supplies',
          voteDescriptionSi: 'පුනරාවර්තන වියදම් - උපයෝගිතා, තොරතුරු තාක්ෂණ සහ කාර්යාල සැපයුම්',
          voteDescriptionTa: 'மீண்டுவரும் செலவினம் - பயன்பாட்டு சேவைகள், தகவல் தொழில்நுட்பம் மற்றும் அலுவலகப் பொருட்கள்',
          expenditureCode: '1405',
          originalAllocation: '3200000.00',
          additionalAllocation: '0.00',
          revisedAllocation: '3200000.00',
          amountReleased: '2400000.00',
          expenditureRecorded: '1450000.00',
          remainingBalance: '1750000.00',
        },
      ])
      .onConflictDoNothing();
  }

  const existingFr66 = await db.select({ value: count() }).from(fr66Transfers);
  if ((existingFr66[0]?.value ?? 0) === 0) {
    for (let idx = 0; idx < Math.min(3, activeInsts.length); idx++) {
      const inst = activeInsts[idx];
      const instVotes = await db
        .select()
        .from(voteAllocations)
        .where(
          and(
            eq(voteAllocations.institutionId, inst.id),
            eq(voteAllocations.financialYearId, activeFy.id),
          ),
        )
        .orderBy(voteAllocations.voteNumber);

      if (instVotes.length < 4) continue;
      const [v1, v2, v3, v4] = instVotes;

      if (idx === 0) {
        // 1 -> Many (Pending Accounting Officer Feasibility Check)
        const [req1] = await db
          .insert(fr66Transfers)
          .values({
            requestNumber: `FR66-${activeFy.yearCode}-0001`,
            institutionId: inst.id,
            financialYearId: activeFy.id,
            totalTransferAmount: '450000.00',
            transferMode: 'one_to_many',
            justification:
              '[Sample] Reallocating uncommitted savings from Vote 400-01 to settle urgent fuel and office utility bills.',
            status: 'pending_feasibility',
            executedToVotes: false,
          })
          .returning();

        await db.insert(fr66TransferItems).values([
          {
            fr66TransferId: req1.id,
            direction: 'from',
            voteAllocationId: v1.id,
            voteNumber: v1.voteNumber,
            expenditureCode: v1.expenditureCode,
            amount: '450000.00',
            remarks: 'Deferred contract savings',
          },
          {
            fr66TransferId: req1.id,
            direction: 'to',
            voteAllocationId: v3.id,
            voteNumber: v3.voteNumber,
            expenditureCode: v3.expenditureCode,
            amount: '250000.00',
            remarks: 'Field inspection fuel requirement',
          },
          {
            fr66TransferId: req1.id,
            direction: 'to',
            voteAllocationId: v4.id,
            voteNumber: v4.voteNumber,
            expenditureCode: v4.expenditureCode,
            amount: '200000.00',
            remarks: 'Server & stationery replenishment',
          },
        ]);
      } else if (idx === 1) {
        // Many -> 1 (Marked Feasible — ready for institution to upload signed standard FR 66 documents)
        const [req2] = await db
          .insert(fr66Transfers)
          .values({
            requestNumber: `FR66-${activeFy.yearCode}-0002`,
            institutionId: inst.id,
            financialYearId: activeFy.id,
            totalTransferAmount: '350000.00',
            transferMode: 'many_to_one',
            justification:
              '[Sample] Pooling operational savings from travelling and utilities votes into Capital Equipment rehabilitation.',
            status: 'feasible',
            feasibilityComments:
              'Verified unencumbered balances across both source votes. Approved to proceed with signed standard FR 66 application.',
            feasibilityCheckedAt: new Date(),
            executedToVotes: false,
          })
          .returning();

        await db.insert(fr66TransferItems).values([
          {
            fr66TransferId: req2.id,
            direction: 'from',
            voteAllocationId: v3.id,
            voteNumber: v3.voteNumber,
            expenditureCode: v3.expenditureCode,
            amount: '200000.00',
            remarks: 'Q3 travel savings',
          },
          {
            fr66TransferId: req2.id,
            direction: 'from',
            voteAllocationId: v4.id,
            voteNumber: v4.voteNumber,
            expenditureCode: v4.expenditureCode,
            amount: '150000.00',
            remarks: 'Utility efficiency savings',
          },
          {
            fr66TransferId: req2.id,
            direction: 'to',
            voteAllocationId: v2.id,
            voteNumber: v2.voteNumber,
            expenditureCode: v2.expenditureCode,
            amount: '350000.00',
            remarks: 'Priority medical/office equipment',
          },
        ]);
      } else if (idx === 2) {
        // Many -> Many (Marked Not Feasible — institution must modify and resubmit)
        const [req3] = await db
          .insert(fr66Transfers)
          .values({
            requestNumber: `FR66-${activeFy.yearCode}-0003`,
            institutionId: inst.id,
            financialYearId: activeFy.id,
            totalTransferAmount: '600000.00',
            transferMode: 'many_to_many',
            justification:
              '[Sample] Multi-vote adjustment for year-end utilities and transport.',
            status: 'not_feasible',
            feasibilityComments:
              'Cannot be done as proposed: Personal Emoluments (1001) requires Treasury concurrence; please shift amount from Capital/Supplies vote and reduce request to LKR 400,000.',
            feasibilityCheckedAt: new Date(),
            executedToVotes: false,
          })
          .returning();

        await db.insert(fr66TransferItems).values([
          {
            fr66TransferId: req3.id,
            direction: 'from',
            voteAllocationId: v1.id,
            voteNumber: v1.voteNumber,
            expenditureCode: v1.expenditureCode,
            amount: '400000.00',
            remarks: 'Cadre vacancy savings',
          },
          {
            fr66TransferId: req3.id,
            direction: 'from',
            voteAllocationId: v2.id,
            voteNumber: v2.voteNumber,
            expenditureCode: v2.expenditureCode,
            amount: '200000.00',
            remarks: 'Unspent capital balance',
          },
          {
            fr66TransferId: req3.id,
            direction: 'to',
            voteAllocationId: v3.id,
            voteNumber: v3.voteNumber,
            expenditureCode: v3.expenditureCode,
            amount: '350000.00',
            remarks: 'Transport arrears',
          },
          {
            fr66TransferId: req3.id,
            direction: 'to',
            voteAllocationId: v4.id,
            voteNumber: v4.voteNumber,
            expenditureCode: v4.expenditureCode,
            amount: '250000.00',
            remarks: 'Electricity & network bills',
          },
        ]);
      }
    }
  }

  const existingFr66Tpl = await db
    .select({ id: publicDocuments.id })
    .from(publicDocuments)
    .where(eq(publicDocuments.templateCode, 'TPL-FR66'))
    .limit(1);

  if (existingFr66Tpl.length === 0) {
    await db.insert(publicDocuments).values({
      titleEn: 'Standard FR 66 Virement Transfer Schedule (XLSX)',
      titleSi: 'සම්මත FR 66 වැය ශීර්ෂ මාරු උපලේඛන ආකෘතිය (XLSX)',
      titleTa: 'நியம FR 66 நிதி மாற்ற அட்டவணைப் படிவம் (XLSX)',
      descriptionEn:
        'Standard Financial Regulation 66 format for multi-vote virement requests (1->N, N->1, N->M) after Accounting Officer feasibility clearance.',
      descriptionSi:
        'ගණකාධිකාරී නිලධාරී ශක්‍යතා අනුමැතියෙන් පසු ඉදිරිපත් කරන සම්මත FR 66 වැය ශීර්ෂ මාරු ආකෘති පත්‍රය.',
      descriptionTa:
        'கணக்கீட்டு உத்தியோகத்தர் சாத்தியக்கூறு அனுமதியின் பின்னர் சமர்ப்பிக்கும் நியம FR 66 நிதி மாற்றப் படிவம்.',
      category: 'form',
      templateCode: 'TPL-FR66',
      isPublished: true,
    });
  }
}


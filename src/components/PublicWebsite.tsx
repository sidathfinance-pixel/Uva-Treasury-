import React, { useEffect, useState } from 'react';
import {
  Building2,
  CalendarClock,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  Landmark,
  Lock,
  Mail,
  MapPin,
  Menu,
  Phone,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { pickLang, translations, type Lang } from '../i18n/translations.ts';
import type { PublicCircular, PublicDoc, PublicNotice } from '../types/upfms.ts';
import { OfficialOfficeLogo, UvaProvincialFlag } from './BrandEmblems.tsx';

interface PublicInstitutionRow {
  id: number;
  institutionCode: string;
  nameEn: string;
  nameSi: string;
  nameTa?: string;
  institutionType: string;
  district: string;
  divisionalSecretariat: string;
  telephone: string;
  email: string;
  categoryNameEn: string;
  categoryNameSi: string;
  categoryNameTa?: string;
  isDemoData: boolean;
}

interface PublicWebsiteProps {
  lang: Lang;
  onChangeLang: (lang: Lang) => void;
  onOpenLogin: () => void;
  isAuthenticated: boolean;
  onEnterPortal: () => void;
  refreshKey?: number;
}

export const PublicWebsite: React.FC<PublicWebsiteProps> = ({
  lang,
  onChangeLang,
  onOpenLogin,
  isAuthenticated,
  onEnterPortal,
  refreshKey = 0,
}) => {
  const t = translations[lang];
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notices, setNotices] = useState<PublicNotice[]>([]);
  const [circulars, setCirculars] = useState<PublicCircular[]>([]);
  const [documents, setDocuments] = useState<PublicDoc[]>([]);
  const [institutions, setInstitutions] = useState<PublicInstitutionRow[]>([]);
  const [stats, setStats] = useState({ totalActivePublic: 0, badullaCount: 0, monaragalaCount: 0 });
  const [districtFilter, setDistrictFilter] = useState('all');
  const [instSearch, setInstSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [deskImgFailed, setDeskImgFailed] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [ovRes, instRes] = await Promise.all([
          fetch('/api/public/overview'),
          fetch('/api/public/institutions'),
        ]);
        if (!active) return;
        if (ovRes.ok) {
          const ov = await ovRes.json();
          setNotices(ov.notices || []);
          setCirculars(ov.circulars || []);
          setDocuments(ov.documents || []);
          if (ov.institutionStats) setStats(ov.institutionStats);
        }
        if (instRes.ok) {
          const instData = await instRes.json();
          setInstitutions(instData.institutions || []);
        }
      } catch (err) {
        console.error('Failed to load public portal data:', err);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [refreshKey]);

  const filteredInstitutions = institutions.filter((inst) => {
    if (districtFilter !== 'all' && inst.district !== districtFilter) return false;
    if (!instSearch.trim()) return true;
    const q = instSearch.toLowerCase();
    return (
      inst.nameEn.toLowerCase().includes(q) ||
      inst.nameSi.toLowerCase().includes(q) ||
      (inst.nameTa || '').toLowerCase().includes(q) ||
      inst.institutionCode.toLowerCase().includes(q) ||
      inst.divisionalSecretariat.toLowerCase().includes(q)
    );
  });

  const navItems = [
    { href: '#home', label: t.nav.home },
    { href: '#about', label: t.nav.about },
    { href: '#services', label: t.nav.services },
    { href: '#institutions', label: t.nav.institutions },
    { href: '#circulars', label: t.nav.circulars },
    { href: '#notices', label: t.nav.notices },
    { href: '#downloads', label: t.nav.downloads },
    { href: '#guidelines', label: t.nav.guidelines },
    { href: '#contact', label: t.nav.contact },
  ];

  const servicesList =
    lang === 'si'
      ? [
          {
            num: '01',
            title: 'මාසික බැංකු සැසඳුම් කළමනාකරණය',
            desc: 'සෑම ආයතනයකම මාසික මුදල් පොත සහ බැංකු ප්‍රකාශන සැසඳුම් ආරක්ෂිතව උඩුගත කිරීම, සමාලෝචනය සහ අනුකූලතා පරීක්ෂාව.',
          },
          {
            num: '02',
            title: 'මුදල් අවශ්‍යතා සහ අරමුදල් නිදහස් කිරීම',
            desc: 'වැය ශීර්ෂ අනුව මාසික මුදල් අවශ්‍යතා ඉල්ලීම්, අනුමත කිරීම් සහ භාණ්ඩාගාර මුදල් නිදහස් කිරීම් වෙන්ව සටහන් කිරීම.',
          },
          {
            num: '03',
            title: 'වාර්ෂික අයවැය ඇස්තමේන්තු කළමනාකරණය',
            desc: 'පසුගිය වර්ෂයේ ප්‍රතිපාදන සමඟ සංසන්දනාත්මකව වාර්ෂික අයවැය යෝජනා ඉදිරිපත් කිරීම සහ ඉතිහාසගත දත්ත සුරැකීම.',
          },
          {
            num: '04',
            title: 'වැය ශීර්ෂ ප්‍රතිපාදන සහ වියදම් අධීක්ෂණය',
            desc: 'මුල් ප්‍රතිපාදන, අතිරේක ප්‍රතිපාදන, සංශෝධිත ශේෂයන් සහ වවුචර් වියදම් තත්‍ය කාලීනව නිරීක්ෂණය කිරීම.',
          },
          {
            num: '05',
            title: 'මාසික ගිණුම් සාරාංශ වාර්තාකරණය',
            desc: 'ආදායම්, වියදම් සහ ඉතිරි ශේෂයන් සහිත ව්‍යුහගත මාසික ගිණුම් සාරාංශ සහ සහතික කළ ලේඛන කළමනාකරණය.',
          },
          {
            num: '06',
            title: 'ඒකාබද්ධ වාර්තා සහ විගණන සටහන්',
            desc: 'Excel සහ මුද්‍රණයට සුදුසු නිල වාර්තා 16ක් සහ සියලුම මෙහෙයුම් සඳහා වෙනස් කළ නොහැකි විගණන සටහන් පද්ධතිය.',
          },
          {
            num: '07',
            title: 'ආදායම් ප්‍රේෂණය සහ සිහිකැඳවීම්',
            desc: 'රැස් කළ පළාත් ආදායම් භාණ්ඩාගාරයට ප්‍රේෂණය කිරීම වාර්තාගත කිරීම සහ ප්‍රමාද ආයතන වෙත ස්වයංක්‍රීය සිහිකැඳවීම් යැවීම.',
          },
          {
            num: '08',
            title: "අත්තිකාරම් 'බී' ගිණුම් තොරතුරු කැඳවීම",
            desc: "රාජ්‍ය නිලධාරීන්ගේ අත්තිකාරම් 'බී' ගිණුම් ශේෂයන්, හර සීමාවන් සහ හිඟ අයකර ගැනීම් තොරතුරු ගෙන්වා ගැනීම හා අධීක්ෂණය.",
          },
        ]
      : lang === 'ta'
      ? [
          {
            num: '01',
            title: 'மாதாந்த வங்கி இணக்கக் கண்காணிப்பு',
            desc: 'காசுப் புத்தகம் மற்றும் வங்கி அறிக்கை இணக்கக் கூற்றுகளைப் பாதுகாப்பாகப் பதிவேற்றுதல், தானியங்கி இருப்புச் சரிபார்ப்பு மற்றும் 12-மாத இணக்க அட்டவணை.',
          },
          {
            num: '02',
            title: 'நிதித் தேவைகள் & நிதி விடுவிப்புகள்',
            desc: 'வாக்கு வாரியான மாதாந்த நிதிக் கோரிக்கைகளுடன் கோரப்பட்ட, அங்கீகரிக்கப்பட்ட மற்றும் உண்மையாக விடுவிக்கப்பட்ட தொகைகளைத் தனித்தனியாகப் பதிவு செய்தல்.',
          },
          {
            num: '03',
            title: 'வருடாந்த வரவு செலவுத் திட்ட முன்மொழிவுகள்',
            desc: 'முந்தைய ஆண்டு ஒதுக்கீடுகளுடன் ஒப்பிட்டு வருடாந்த வரவு செலவுத் திட்ட முன்மொழிவுகளைச் சமர்ப்பித்தல் மற்றும் வரலாற்றுத் தரவுகளைப் பாதுகாத்தல்.',
          },
          {
            num: '04',
            title: 'வாக்கு ஒதுக்கீடுகள் & செலவினக் கட்டுப்பாடு',
            desc: 'ஆரம்ப, மேலதிக, திருத்தப்பட்ட ஒதுக்கீடுகள், செலவின உறுதிச்சீட்டுகள் மற்றும் மீதமுள்ள வாக்கு இருப்புகளை உடனுக்குடன் கண்காணித்தல்.',
          },
          {
            num: '05',
            title: 'மாதாந்த கணக்குச் சுருக்கங்கள்',
            desc: 'வரவு, செலவு மற்றும் இறுதி இருப்பு விபரங்களுடன் சான்றளிக்கப்பட்ட PDF/XLSX அறிக்கைகளைச் சமர்ப்பித்து மீளாய்வு செய்தல்.',
          },
          {
            num: '06',
            title: 'ஒருங்கிணைந்த அறிக்கைகள் & கணக்காய்வுப் பதிவு',
            desc: 'Excel மற்றும் அச்சுக்கு ஏற்ற 16 மும்மொழி உத்தியோகபூர்வ நிதி அறிக்கைகள் மற்றும் மாற்ற முடியாத கணக்காய்வுப் பதிவு முறைமை.',
          },
          {
            num: '07',
            title: 'வருமான அனுப்புகை & நினைவூட்டல்கள்',
            desc: 'வசூலிக்கப்பட்ட மாகாண வருமானத்தை திறைசேரிக்கு அனுப்புவதைப் பதிவு செய்தல் மற்றும் தாமதமான நிறுவனங்களுக்கு நினைவூட்டல்களை அனுப்புதல்.',
          },
          {
            num: '08',
            title: "முற்பணம் 'B' கணக்கு விபரச் சேகரிப்பு",
            desc: "அரச உத்தியோகத்தர் முற்பணம் 'B' கணக்கு இருப்புகள், வரவு வரம்புகள் மற்றும் நிலுவை மீள்பெறுதல் விபரங்களைப் பெற்று கண்காணித்தல்.",
          },
        ]
      : [
          {
            num: '01',
            title: 'Monthly Bank Reconciliation Tracking',
            desc: 'Secure monthly Cash Book vs. Bank Statement reconciliation uploads, automated balance checks, duplicate prevention, and 12-month compliance matrices.',
          },
          {
            num: '02',
            title: 'Cash Requirements & Fund Releases',
            desc: 'Vote-wise monthly cash requests with strict separation between Requested, Approved, and Actual Released amounts.',
          },
          {
            num: '03',
            title: 'Annual Budget Proposals',
            desc: 'Multi-year budget submissions preserving complete historical baselines, officer recommendations, and approved ceilings.',
          },
          {
            num: '04',
            title: 'Vote Allocations & Expenditure Control',
            desc: 'Real-time tracking of Original, Additional, Revised Allocations, Expenditure Vouchers, and Remaining Vote Balances in LKR.',
          },
          {
            num: '05',
            title: 'Monthly Account Summaries',
            desc: 'Structured receipt, expenditure, and balance reporting with attached certified PDF/XLSX statements and review workflows.',
          },
          {
            num: '06',
            title: 'Consolidated Reports & Audit Trail',
            desc: '16 trilingual official financial reports with Excel/print exports and immutable transaction audit logging.',
          },
          {
            num: '07',
            title: 'Revenue Remittances & Reminders',
            desc: 'Track monthly provincial revenue collected and remitted to the Treasury, with automated reminders for unremitted returns.',
          },
          {
            num: '08',
            title: "Advance 'B' Account Collection",
            desc: "Collect monthly Public Officers' Advance Account 'B' returns, monitor authorized debit limits, and follow up overdue recoveries.",
          },
        ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Language & Council Utility Strip */}
      <div className="bg-[#07162B] text-slate-300 border-b border-[#162E4F]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-1.5 flex items-center justify-between gap-4 text-xs">
          <div className="truncate text-amber-300/95 font-medium">
            {t.emblemPlaceholderNotice}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center bg-[#0F2747] rounded p-0.5 border border-slate-700">
              <button
                type="button"
                onClick={() => onChangeLang('si')}
                className={`px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                  lang === 'si' ? 'bg-amber-500 text-slate-950' : 'text-slate-200 hover:text-white'
                }`}
              >
                සිංහල
              </button>
              <button
                type="button"
                onClick={() => onChangeLang('ta')}
                className={`px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                  lang === 'ta' ? 'bg-amber-500 text-slate-950' : 'text-slate-200 hover:text-white'
                }`}
              >
                தமிழ்
              </button>
              <button
                type="button"
                onClick={() => onChangeLang('en')}
                className={`px-2 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                  lang === 'en' ? 'bg-amber-500 text-slate-950' : 'text-slate-200 hover:text-white'
                }`}
              >
                English
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Official Ceremonial Institutional Band: Large Logo (Left) · Institute Name (Middle) · Flag (Right) */}
      <div className="bg-[#0B1F3A] text-white border-b-2 border-[#C69214] shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-5 grid grid-cols-[auto_1fr_auto] items-center gap-3 sm:gap-6">
          <a href="#home" className="shrink-0" aria-label={t.officialUnitName}>
            <OfficialOfficeLogo
              className="w-20 h-20 sm:w-24 sm:h-24 md:w-28 md:h-28"
              label={t.officialUnitName}
            />
          </a>

          <div className="text-center px-1 sm:px-4 min-w-0">
            <h2 className="text-base sm:text-2xl md:text-3xl font-bold tracking-tight text-white leading-snug">
              {t.officialUnitName}
            </h2>
            <p className="text-[11px] sm:text-sm font-medium text-amber-300 mt-1">
              {t.provincialCouncil} · {t.brandShort}
            </p>
          </div>

          <div className="shrink-0">
            <UvaProvincialFlag
              className="w-24 h-[68px] sm:w-32 sm:h-[90px] md:w-36 md:h-[100px]"
              label={t.provincialCouncil}
            />
          </div>
        </div>
      </div>

      {/* Main Sticky Navigation Bar */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-6">
          <a href="#home" className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <OfficialOfficeLogo className="w-10 h-10 shrink-0" label={t.officialUnitName} />
            <span className="text-lg font-bold tracking-tight text-[#0B1F3A]">UPFMS</span>
          </a>

          <nav className="hidden xl:flex items-center gap-5 text-sm font-medium text-slate-600">
            {navItems.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="hover:text-[#0B1F3A] transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 border-transparent hover:border-[#B47B09]"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {isAuthenticated ? (
              <button
                type="button"
                onClick={onEnterPortal}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4 text-amber-400" />
                <span>{t.nav.portal}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenLogin}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Lock className="w-4 h-4 text-amber-400" />
                <span>{t.nav.login}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="xl:hidden p-2 rounded border border-slate-200 text-slate-700 hover:bg-slate-100"
              aria-label="Toggle navigation menu"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="xl:hidden border-t border-slate-200 bg-white px-4 py-3 grid grid-cols-2 sm:grid-cols-3 gap-2">
            {navItems.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className="px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 rounded"
              >
                {item.label}
              </a>
            ))}
          </div>
        )}
      </header>

      <main className="flex-1">
        {/* Hero Section */}
        <section id="home" className="relative bg-[#0B1F3A] text-white overflow-hidden">
          {!heroImgFailed && (
            <img
              src="/src/assets/images/uva_council_badulla_bg_1797402123820.jpg"
              alt="Uva Provincial Council Complex overlooking Badulla town and misty mountain ridges"
              referrerPolicy="no-referrer"
              onError={() => setHeroImgFailed(true)}
              className="absolute inset-0 w-full h-full object-cover object-center opacity-75"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-r from-[#0B1F3A]/95 via-[#0B1F3A]/75 to-[#0B1F3A]/25" />

          <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-24">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded bg-[#0B1F3A]/75 border border-amber-400/40 text-xs sm:text-sm text-amber-300 font-semibold mb-5">
                <Landmark className="w-4 h-4 text-amber-300 shrink-0" />
                <span>{t.hero.kicker}</span>
              </div>

              <h1 className="text-3xl sm:text-4xl lg:text-5xl font-semibold tracking-tight leading-tight text-white [text-wrap:balance] drop-shadow-xs">
                {t.hero.title}
              </h1>

              <p className="mt-5 text-base sm:text-lg text-slate-200 leading-relaxed max-w-2xl">
                {t.hero.subtitle}
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={isAuthenticated ? onEnterPortal : onOpenLogin}
                  className="inline-flex items-center gap-2 px-6 py-3 bg-[#C69214] hover:bg-[#B47B09] text-slate-950 font-semibold text-sm rounded transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>{isAuthenticated ? t.nav.portal : t.hero.ctaPortal}</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
                <a
                  href="#downloads"
                  className="inline-flex items-center gap-2 px-6 py-3 border border-slate-400/60 hover:border-white text-white font-medium text-sm rounded transition-colors whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-4 h-4 text-amber-300" />
                  <span>{t.hero.ctaCirculars}</span>
                </a>
              </div>
            </div>

            {/* Full-width 4-column institutional strip below hero */}
            <div className="mt-12 pt-8 border-t border-white/15 grid grid-cols-2 lg:grid-cols-4 gap-6">
              <div>
                <div className="text-2xl font-bold font-mono-num text-amber-300">
                  {stats.totalActivePublic || 10}+ / ~100
                </div>
                <div className="text-xs text-slate-300 mt-1">{t.hero.statInstitutions}</div>
              </div>
              <div>
                <div className="text-2xl font-bold font-mono-num text-white">
                  {stats.badullaCount} / {stats.monaragalaCount}
                </div>
                <div className="text-xs text-slate-300 mt-1">{t.hero.statDistricts}</div>
              </div>
              <div>
                <div className="text-2xl font-bold font-mono-num text-white">LKR</div>
                <div className="text-xs text-slate-300 mt-1">{t.hero.statCurrency}</div>
              </div>
              <div>
                <div className="text-2xl font-bold font-mono-num text-white">12 Months</div>
                <div className="text-xs text-slate-300 mt-1">{t.hero.statCompliance}</div>
              </div>
            </div>
          </div>
        </section>

        {/* Public Data Isolation & Transparency Banner */}
        <div className="bg-amber-50 border-b border-amber-200/80">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex items-center justify-between gap-4 text-xs text-amber-950">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#B47B09] shrink-0" />
              <span>{t.publicSections.publicSafetyNote}</span>
            </div>
            <span className="hidden md:inline text-amber-800 whitespace-nowrap shrink-0">
              {t.publicSections.demoNotice}
            </span>
          </div>
        </div>

        {/* About Us Section */}
        <section id="about" className="py-16 bg-white border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-12 gap-10 items-stretch">
            <div className="lg:col-span-7 flex flex-col justify-center">
              <p className="text-xs font-semibold tracking-wider text-[#B47B09] uppercase mb-2">
                {t.nav.about}
              </p>
              <h2 className="text-2xl sm:text-3xl font-semibold text-[#0B1F3A] [text-wrap:balance]">
                {t.publicSections.welcomeTitle}
              </h2>
              <p className="mt-4 text-slate-600 leading-relaxed">
                {t.publicSections.welcomeBody}
              </p>
              <div className="mt-8 grid sm:grid-cols-2 gap-6 pt-6 border-t border-slate-200">
                <div>
                  <h3 className="text-sm font-semibold text-[#0B1F3A]">
                    {pickLang(lang, {
                      si: 'ආවරණය වන ආයතන',
                      ta: 'உள்ளடங்கும் நிறுவனங்கள்',
                      en: 'Institutional Coverage',
                    })}
                  </h3>
                  <p className="mt-1.5 text-sm text-slate-600">
                    {pickLang(lang, {
                      si: 'ඌව පළාත් සභා අමාත්‍යාංශ, දෙපාර්තමේන්තු, පළාත් පාලන ආයතන, සෞඛ්‍ය සහ අධ්‍යාපන ආයතන.',
                      ta: 'பதுளை மற்றும் மொனராகலை மாவட்டங்களிலுள்ள மாகாண அமைச்சுகள், திணைக்களங்கள், உள்ளூராட்சி சபைகள், சுகாதார மற்றும் கல்வி நிறுவனங்கள்.',
                      en: 'Provincial Ministries, Departments, Local Authorities, Health & Zonal Education offices across Badulla & Monaragala.',
                    })}
                  </p>
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-[#0B1F3A]">
                    {pickLang(lang, {
                      si: 'මූල්‍ය වගවීම',
                      ta: 'நிதிப் பொறுப்புக்கூறல்',
                      en: 'Fiscal Accountability',
                    })}
                  </h3>
                  <p className="mt-1.5 text-sm text-slate-600">
                    {pickLang(lang, {
                      si: 'ශ්‍රී ලංකා රජයේ මූල්‍ය රෙගුලාසි (FR) සහ පළාත් භාණ්ඩාගාර චක්‍රලේඛවලට අනුකූල ඩිජිටල් අධීක්ෂණය.',
                      ta: 'இலங்கை அரச நிதி ஒழுங்குவிதிகள் (FR) மற்றும் மாகாண திறைசேரி சுற்றறிக்கைகளுக்கு அமைவான டிஜிட்டல் மேற்பார்வை.',
                      en: 'Aligned with Sri Lankan Financial Regulations (FR) and Provincial Treasury reporting controls.',
                    })}
                  </p>
                </div>
              </div>
            </div>
            <div className="lg:col-span-5">
              <div className="h-full rounded-lg overflow-hidden border border-slate-200 bg-slate-100 flex flex-col">
                {!deskImgFailed ? (
                  <img
                    src="/src/assets/images/treasury_ledger_desk_1797396677407.jpg"
                    alt="Provincial Financial Ledger and Treasury Circulars"
                    referrerPolicy="no-referrer"
                    onError={() => setDeskImgFailed(true)}
                    className="w-full h-64 lg:h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-64 lg:h-full flex items-center justify-center bg-[#0B1F3A] text-white p-8">
                    <Landmark className="w-12 h-12 text-amber-400" />
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Main Services Section */}
        <section id="services" className="py-16 bg-slate-50 border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold tracking-wider text-[#B47B09] uppercase mb-2">
                {t.nav.services}
              </p>
              <h2 className="text-2xl sm:text-3xl font-semibold text-[#0B1F3A]">
                {t.publicSections.servicesTitle}
              </h2>
              <p className="mt-2 text-sm text-slate-600">{t.publicSections.servicesSubtitle}</p>
            </div>

            <div className="mt-10 grid md:grid-cols-2 lg:grid-cols-3 gap-6">
              {servicesList.map((svc) => (
                <div
                  key={svc.num}
                  className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col justify-between"
                >
                  <div>
                    <div className="text-xs font-mono-num font-semibold text-[#B47B09]">
                      {svc.num}.
                    </div>
                    <h3 className="mt-2 text-base font-semibold text-[#0B1F3A]">{svc.title}</h3>
                    <p className="mt-2 text-sm text-slate-600 leading-relaxed">{svc.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Latest Notices & Important Circulars */}
        <section id="notices" className="py-16 bg-white border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-12 gap-10">
            {/* Notices */}
            <div className="lg:col-span-5">
              <h2 className="text-xl sm:text-2xl font-semibold text-[#0B1F3A]">
                {t.publicSections.noticesTitle}
              </h2>
              <div className="mt-6 divide-y divide-slate-200 border-t border-b border-slate-200">
                {loading ? (
                  <p className="py-6 text-sm text-slate-500">{t.portal.loading}</p>
                ) : notices.length === 0 ? (
                  <p className="py-6 text-sm text-slate-500">{t.portal.noRecords}</p>
                ) : (
                  notices.map((n) => (
                    <article key={n.id} className="py-4">
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono-num">{n.publishedDate}</span>
                        {n.priority === 'urgent' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-rose-700">
                              {pickLang(lang, {
                                si: 'හදිසි දැන්වීම',
                                ta: 'அவசர அறிவித்தல்',
                                en: 'Urgent Notice',
                              })}
                            </span>
                          </>
                        )}
                      </div>
                      <h3 className="mt-1 text-sm font-semibold text-[#0B1F3A]">
                        {pickLang(lang, { si: n.titleSi, ta: n.titleTa, en: n.titleEn })}
                      </h3>
                      <p className="mt-1 text-sm text-slate-600 leading-relaxed">
                        {pickLang(lang, { si: n.bodySi, ta: n.bodyTa, en: n.bodyEn })}
                      </p>
                    </article>
                  ))
                )}
              </div>
            </div>

            {/* Circulars */}
            <div id="circulars" className="lg:col-span-7">
              <h2 className="text-xl sm:text-2xl font-semibold text-[#0B1F3A]">
                {t.publicSections.circularsTitle}
              </h2>
              <div className="mt-6 space-y-4">
                {circulars.map((c) => (
                  <article
                    key={c.id}
                    className="p-5 bg-slate-50 border border-slate-200 rounded-lg"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono-num font-semibold text-[#0B1F3A]">
                        {c.circularNumber}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-num">{c.issuedDate}</span>
                      <span aria-hidden="true">·</span>
                      <span>{c.category}</span>
                    </div>
                    <h3 className="mt-1.5 text-base font-semibold text-[#0B1F3A]">
                      {pickLang(lang, { si: c.titleSi, ta: c.titleTa, en: c.titleEn })}
                    </h3>
                    <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
                      {pickLang(lang, { si: c.summarySi, ta: c.summaryTa, en: c.summaryEn })}
                    </p>
                    {c.documentId && (
                      <div className="mt-3 pt-3 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-slate-500 font-mono-num flex items-center gap-1.5">
                          <FileText className="w-3.5 h-3.5 text-[#B47B09]" />
                          <span>{c.documentFilename || `${c.circularNumber}.pdf`}</span>
                        </span>
                        <a
                          href={`/api/public/circulars/${c.id}/download`}
                          download={c.documentFilename || `${c.circularNumber}.pdf`}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B]"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>
                            {pickLang(lang, {
                              si: 'චක්‍රලේඛය බාගත කරන්න (PDF)',
                              ta: 'சுற்றறிக்கையைப் பதிவிறக்கவும் (PDF)',
                              en: 'Download Circular (PDF)',
                            })}
                          </span>
                        </a>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Downloads & Guidelines */}
        <section id="downloads" className="py-16 bg-slate-50 border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-12 gap-10">
            <div className="lg:col-span-7">
              <h2 className="text-xl sm:text-2xl font-semibold text-[#0B1F3A]">
                {t.publicSections.downloadsTitle}
              </h2>
              <div className="mt-6 grid sm:grid-cols-2 gap-4">
                {documents.map((doc) => (
                  <div
                    key={doc.id}
                    className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between"
                  >
                    <div>
                      <div className="text-xs text-slate-500 flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-[#B47B09]" />
                        <span className="font-mono-num">{doc.templateCode}</span>
                      </div>
                      <h3 className="mt-2 text-sm font-semibold text-[#0B1F3A]">
                        {pickLang(lang, { si: doc.titleSi, ta: doc.titleTa, en: doc.titleEn })}
                      </h3>
                      <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                        {pickLang(lang, {
                          si: doc.descriptionSi,
                          ta: doc.descriptionTa,
                          en: doc.descriptionEn,
                        })}
                      </p>
                    </div>
                    <div className="mt-4 pt-3 border-t border-slate-100">
                      <a
                        href={`/api/public/templates/${encodeURIComponent(doc.templateCode || 'GUIDE')}/download`}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B1F3A] hover:text-[#B47B09]"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{t.publicSections.downloadBtn}</span>
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div id="guidelines" className="lg:col-span-5">
              <h2 className="text-xl sm:text-2xl font-semibold text-[#0B1F3A]">
                {t.publicSections.guidelinesTitle}
              </h2>
              <div className="mt-6 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
                {[
                  {
                    title: pickLang(lang, {
                      si: 'මාසික බැංකු සැසඳුම් ප්‍රකාශන',
                      ta: 'மாதாந்த வங்கி இணக்கக் கூற்று',
                      en: 'Monthly Bank Reconciliation',
                    }),
                    due: pickLang(lang, {
                      si: 'ඊළඟ මස 15 වන දිනට පෙර',
                      ta: 'அடுத்த மாதம் 15 ஆம் திகதிக்கு முன்',
                      en: '15th of following month',
                    }),
                    note: pickLang(lang, {
                      si: 'අත්සන් කළ PDF හෝ XLSX ගොනුව අමුණන්න',
                      ta: 'கையொப்பமிட்ட PDF அல்லது XLSX கோப்பை இணைக்கவும்',
                      en: 'Attach signed PDF or XLSX schedule',
                    }),
                  },
                  {
                    title: pickLang(lang, {
                      si: 'මාසික ගිණුම් සාරාංශය',
                      ta: 'மாதாந்த கணக்குச் சுருக்கம்',
                      en: 'Monthly Account Summary',
                    }),
                    due: pickLang(lang, {
                      si: 'ඊළඟ මස 10 වන දිනට පෙර',
                      ta: 'அடுத்த மாதம் 10 ஆம் திகதிக்கு முன்',
                      en: '10th of following month',
                    }),
                    note: pickLang(lang, {
                      si: 'ආදායම්, වියදම් සහ ශේෂයන් ඇතුළත් කරන්න',
                      ta: 'வரவு, செலவு மற்றும் இருப்பு விபரங்களை உள்ளிடவும்',
                      en: 'Structured receipts & expenditure totals',
                    }),
                  },
                  {
                    title: pickLang(lang, {
                      si: 'මාසික මුදල් අවශ්‍යතා ඉල්ලීම්',
                      ta: 'மாதாந்த நிதித் தேவை விண்ணப்பம்',
                      en: 'Monthly Cash Requirement',
                    }),
                    due: pickLang(lang, {
                      si: 'අදාළ මස 20 වන දිනට පෙර',
                      ta: 'நடப்பு மாதம் 20 ஆம் திகதிக்கு முன்',
                      en: '20th of current month',
                    }),
                    note: pickLang(lang, {
                      si: 'වැය ශීර්ෂ අනුව ඉල්ලීම් වෙන් කරන්න',
                      ta: 'வாக்கு மற்றும் செலவினக் குறியீடு வாரியாகப் பிரிக்கவும்',
                      en: 'Itemized by Vote & Expenditure Code',
                    }),
                  },
                  {
                    title: pickLang(lang, {
                      si: 'පළාත් ආදායම් ප්‍රේෂණ ප්‍රකාශන',
                      ta: 'மாகாண வருமான அனுப்புகைக் கூற்று',
                      en: 'Monthly Provincial Revenue Remittance',
                    }),
                    due: pickLang(lang, {
                      si: 'ඊළඟ මස 05 වන දිනට පෙර',
                      ta: 'அடுத்த மாதம் 05 ஆம் திகதிக்கு முன்',
                      en: '5th of following month',
                    }),
                    note: pickLang(lang, {
                      si: 'භාණ්ඩාගාර රිසිට්පත් අංකය හා ප්‍රේෂණ ශේෂය සටහන් කරන්න',
                      ta: 'திறைசேரி பற்றுச்சீட்டு இலக்கம் மற்றும் நிலுவையைப் பதிவிடவும்',
                      en: 'Include Treasury receipt # & pending balance',
                    }),
                  },
                  {
                    title: pickLang(lang, {
                      si: "අත්තිකාරම් 'බී' ගිණුම් වාර්තා",
                      ta: "முற்பணம் 'B' கணக்கு அறிக்கை",
                      en: "Advance Account 'B' Monthly Return",
                    }),
                    due: pickLang(lang, {
                      si: 'ඊළඟ මස 12 වන දිනට පෙර',
                      ta: 'அடுத்த மாதம் 12 ஆம் திகதிக்கு முன்',
                      en: '12th of following month',
                    }),
                    note: pickLang(lang, {
                      si: 'හර සීමාව, අයකරගැනීම් සහ හිඟ ශේෂයන් ඇතුළත් කරන්න',
                      ta: 'வரவு வரம்பு, மீள்பெறுதல் மற்றும் நிலுவையைச் சேர்க்கவும்',
                      en: 'Report debit limit, recoveries & overdue loans',
                    }),
                  },
                  {
                    title: pickLang(lang, {
                      si: 'වාර්ෂික අයවැය යෝජනා',
                      ta: 'வருடாந்த வரவு செலவுத் திட்ட முன்மொழிவு',
                      en: 'Annual Budget Proposal',
                    }),
                    due: pickLang(lang, {
                      si: 'සෑම වසරකම අගෝස්තු 31',
                      ta: 'ஆண்டுதோறும் ஓகஸ்ட் 31',
                      en: 'August 31 annually',
                    }),
                    note: pickLang(lang, {
                      si: 'පෙර වර්ෂයේ ප්‍රතිපාදන සමඟ සසඳන්න',
                      ta: 'முந்தைய ஆண்டு ஒதுக்கீட்டுடன் ஒப்பீட்டைச் சேர்க்கவும்',
                      en: 'Include prior-year allocation variance',
                    }),
                  },
                ].map((g, i) => (
                  <div key={i} className="p-4 flex items-start gap-3">
                    <CalendarClock className="w-4 h-4 text-[#B47B09] mt-0.5 shrink-0" />
                    <div>
                      <div className="text-sm font-semibold text-[#0B1F3A]">{g.title}</div>
                      <div className="text-xs font-medium text-emerald-700 mt-0.5">{g.due}</div>
                      <div className="text-xs text-slate-500 mt-0.5">{g.note}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Participating Institutions Public Directory */}
        <section id="institutions" className="py-16 bg-white border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <h2 className="text-xl sm:text-2xl font-semibold text-[#0B1F3A]">
                  {t.publicSections.institutionsTitle}
                </h2>
                <p className="text-xs text-slate-500 mt-1">{t.publicSections.demoNotice}</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={instSearch}
                    onChange={(e) => setInstSearch(e.target.value)}
                    placeholder={t.portal.searchPlaceholder}
                    className="pl-9 pr-3 py-2 text-sm border border-slate-300 rounded bg-white focus:outline-none focus:border-[#0B1F3A]"
                  />
                </div>
                <div className="inline-flex bg-slate-100 p-1 rounded border border-slate-200">
                  {['all', 'Badulla', 'Monaragala'].map((dist) => (
                    <button
                      key={dist}
                      type="button"
                      onClick={() => setDistrictFilter(dist)}
                      className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                        districtFilter === dist
                          ? 'bg-white text-[#0B1F3A] shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {dist === 'all' ? t.portal.allDistricts : dist}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-6 overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-3 px-4 font-semibold">
                      {pickLang(lang, { si: 'කේතය', ta: 'குறியீடு', en: 'Code' })}
                    </th>
                    <th className="py-3 px-4 font-semibold">
                      {pickLang(lang, { si: 'ආයතනයේ නම', ta: 'நிறுவனத்தின் பெயர்', en: 'Institution Name' })}
                    </th>
                    <th className="py-3 px-4 font-semibold">
                      {pickLang(lang, { si: 'වර්ගය', ta: 'வகை', en: 'Category' })}
                    </th>
                    <th className="py-3 px-4 font-semibold">
                      {pickLang(lang, { si: 'දිස්ත්‍රික්කය', ta: 'மாவட்டம்', en: 'District' })}
                    </th>
                    <th className="py-3 px-4 font-semibold">
                      {pickLang(lang, { si: 'දුරකථන', ta: 'தொலைபேசி', en: 'Telephone' })}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {filteredInstitutions.map((inst) => (
                    <tr key={inst.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-4 font-mono-num text-xs font-semibold text-[#0B1F3A] whitespace-nowrap">
                        {inst.institutionCode}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">
                          {pickLang(lang, { si: inst.nameSi, ta: inst.nameTa, en: inst.nameEn })}
                        </div>
                        <div className="text-xs text-slate-500">
                          {lang === 'en' ? inst.nameSi : inst.nameEn}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {pickLang(lang, {
                          si: inst.categoryNameSi,
                          ta: inst.categoryNameTa,
                          en: inst.categoryNameEn,
                        })}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {inst.district} · {inst.divisionalSecretariat}
                      </td>
                      <td className="py-3 px-4 font-mono-num text-xs text-slate-600 whitespace-nowrap">
                        {inst.telephone}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* Contact Us Section */}
        <section id="contact" className="py-16 bg-slate-50">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid md:grid-cols-3 gap-8">
            <div className="md:col-span-2 bg-white border border-slate-200 rounded-lg p-6">
              <h2 className="text-xl font-semibold text-[#0B1F3A]">{t.publicSections.contactTitle}</h2>
              <p className="mt-2 text-sm text-slate-600">
                {t.officialUnitName} · {t.provincialCouncil}
              </p>
              <div className="mt-6 grid sm:grid-cols-3 gap-6 text-sm">
                <div className="flex items-start gap-2.5">
                  <MapPin className="w-4 h-4 text-[#B47B09] mt-0.5 shrink-0" />
                  <div>
                    <div className="font-semibold text-slate-900">
                      {pickLang(lang, { si: 'ලිපිනය', ta: 'முகவரி', en: 'Address' })}
                    </div>
                    <div className="text-slate-600 text-xs mt-1">
                      {pickLang(lang, {
                        si: 'ඌව පළාත් සභා සංකීර්ණය, රජ වීදිය, බදුල්ල 90000',
                        ta: 'ஊவா மாகாண சபைத் தொகுதி, இராஜ வீதி, பதுளை 90000',
                        en: 'Uva Provincial Council Complex, Kings Street, Badulla 90000',
                      })}
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <Phone className="w-4 h-4 text-[#B47B09] mt-0.5 shrink-0" />
                  <div>
                    <div className="font-semibold text-slate-900">
                      {pickLang(lang, { si: 'දුරකථන', ta: 'தொலைபேசி', en: 'Telephone' })}
                    </div>
                    <div className="text-slate-600 text-xs font-mono-num mt-1">055-2223410</div>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <Mail className="w-4 h-4 text-[#B47B09] mt-0.5 shrink-0" />
                  <div>
                    <div className="font-semibold text-slate-900">
                      {pickLang(lang, { si: 'විද්‍යුත් තැපෑල', ta: 'உத்தியோகபூர்வ மின்னஞ்சல்', en: 'Official Email' })}
                    </div>
                    <div className="text-slate-600 text-xs mt-1">upfms.support@uva.gov.lk</div>
                  </div>
                </div>
              </div>
            </div>

            <div className="bg-[#0B1F3A] text-white rounded-lg p-6 flex flex-col justify-between">
              <div>
                <Building2 className="w-7 h-7 text-amber-400" />
                <h3 className="mt-3 text-base font-semibold">
                  {pickLang(lang, {
                    si: 'ආයතනික ප්‍රවේශය',
                    ta: 'அதிகாரமளிக்கப்பட்ட அதிகாரி அணுகல்',
                    en: 'Authorized Officer Access',
                  })}
                </h3>
                <p className="mt-2 text-xs text-slate-300 leading-relaxed">
                  {pickLang(lang, {
                    si: 'බැංකු සැසඳුම්, මුදල් අවශ්‍යතා සහ අයවැය ඉදිරිපත් කිරීම සඳහා ඔබගේ නිල Google ගිණුමෙන් පිවිසෙන්න.',
                    ta: 'வங்கி இணக்கக் கூற்றுகள், நிதித் தேவைகள் மற்றும் வரவு செலவுத் திட்டங்களைச் சமர்ப்பிக்க அல்லது மீளாய்வு செய்ய உங்கள் அரச Google கணக்கின் மூலம் உள்நுழையவும்.',
                    en: 'Sign in with your authorized government Google account to submit or review institutional financial returns.',
                  })}
                </p>
              </div>
              <button
                type="button"
                onClick={isAuthenticated ? onEnterPortal : onOpenLogin}
                className="mt-5 w-full py-2.5 px-4 bg-[#C69214] hover:bg-[#B47B09] text-slate-950 font-semibold text-xs rounded transition-colors cursor-pointer"
              >
                {isAuthenticated ? t.nav.portal : t.nav.login}
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Official Government Footer Band */}
      <footer className="bg-[#0B1F3A] text-slate-300 border-t-2 border-[#C69214]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 sm:grid-cols-[auto_1fr_auto] items-center gap-6 text-xs">
          <div className="flex justify-center sm:justify-start">
            <OfficialOfficeLogo className="w-16 h-16 shrink-0" label={t.officialUnitName} />
          </div>
          <div className="text-center">
            <div className="font-semibold text-white text-sm sm:text-base">
              {t.officialUnitName} · {t.brandShort}
            </div>
            <div className="text-amber-300/90 mt-0.5">{t.provincialCouncil}</div>
            <div className="text-slate-400 mt-1.5">
              © {new Date().getFullYear()} {t.officialUnitName}.{' '}
              {pickLang(lang, {
                si: 'සියලුම හිමිකම් ඇවිරිණි.',
                ta: 'அனைத்து உரிமைகளும் பாதுகாக்கப்பட்டவை.',
                en: 'All rights reserved.',
              })}
            </div>
          </div>
          <div className="flex justify-center sm:justify-end">
            <UvaProvincialFlag className="w-24 h-[68px] shrink-0" label={t.provincialCouncil} />
          </div>
        </div>
      </footer>
    </div>
  );
};

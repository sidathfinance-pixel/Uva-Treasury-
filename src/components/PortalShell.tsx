import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Banknote,
  BarChart3,
  Bell,
  Building2,
  ClipboardList,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  Globe,
  HandCoins,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Receipt,
  Scale,
  Settings,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import { authFetch, setPreviewInstitutionId } from '../lib/firebase.ts';
import { getMonthName, pickLang, translations, type Lang } from '../i18n/translations.ts';
import type { AuthUser, FinancialYear, InstitutionRecord } from '../types/upfms.ts';
import { OfficialOfficeLogo, UvaProvincialFlag } from './BrandEmblems.tsx';
import { AdminGovernanceModule } from './portal/AdminGovernanceModule.tsx';
import { AdvanceBAccountModule } from './portal/AdvanceBAccountModule.tsx';
import { BankReconciliationModule } from './portal/BankReconciliationModule.tsx';
import { BudgetsAndVotesModule } from './portal/BudgetsAndVotesModule.tsx';
import { CashManagementModule } from './portal/CashManagementModule.tsx';
import { DashboardView } from './portal/DashboardView.tsx';
import { InstitutionsModule } from './portal/InstitutionsModule.tsx';
import { MonthEndModule } from './portal/MonthEndModule.tsx';
import { MonthlyAccountsModule } from './portal/MonthlyAccountsModule.tsx';
import { ReportsModule } from './portal/ReportsModule.tsx';
import { RevenueRemittanceModule } from './portal/RevenueRemittanceModule.tsx';

interface PortalShellProps {
  lang: Lang;
  onChangeLang: (lang: Lang) => void;
  user: AuthUser;
  institution: InstitutionRecord | null;
  unreadCount: number;
  activeModule?: string;
  onChangeModule?: (mod: string) => void;
  refreshKey?: number;
  onBackToPublic: () => void;
  onSignOut: () => void;
  onProfileUpdated?: () => void;
}

export const PortalShell: React.FC<PortalShellProps> = ({
  lang,
  onChangeLang,
  user,
  institution,
  unreadCount,
  activeModule: controlledModule,
  onChangeModule,
  refreshKey = 0,
  onBackToPublic,
  onSignOut,
  onProfileUpdated,
}) => {
  const t = translations[lang];
  const [internalModule, setInternalModule] = useState('dashboard');
  const activeModule = controlledModule ?? internalModule;
  const setActiveModule = (mod: string) => {
    setInternalModule(mod);
    onChangeModule?.(mod);
  };
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [years, setYears] = useState<FinancialYear[]>([]);
  const [selectedYearId, setSelectedYearId] = useState<number | null>(null);
  const [selectedMonth, setSelectedMonth] = useState(11);
  const monthInitializedRef = useRef(false);

  // Super Admin Regional Office Preview Mode
  const [previewInstId, setPreviewInstId] = useState<number | null>(null);
  const [allInstitutions, setAllInstitutions] = useState<InstitutionRecord[]>([]);

  // Pending Access Request Form State
  const [publicInstOptions, setPublicInstOptions] = useState<
    Array<{ id: number; institutionCode: string; nameEn: string; nameSi: string; nameTa?: string }>
  >([]);
  const [reqForm, setReqForm] = useState({
    fullName: user.fullName || '',
    designation: user.designation || '',
    telephone: user.telephone || '',
    requestedRole: user.requestedRole || 'institution_user',
    requestedInstitutionId: user.requestedInstitutionId ? String(user.requestedInstitutionId) : '',
    registrationNote: user.registrationNote || '',
    username: user.username || '',
    password: '',
  });
  const [reqSaving, setReqSaving] = useState(false);
  const [reqFeedback, setReqFeedback] = useState('');
  const [reqError, setReqError] = useState('');

  // Account Credentials Modal (for setting/updating Username & Password)
  const [showCredsModal, setShowCredsModal] = useState(false);
  const [credsForm, setCredsForm] = useState({
    username: user.username || '',
    currentPassword: '',
    newPassword: '',
  });
  const [credsMsg, setCredsMsg] = useState('');
  const [credsErr, setCredsErr] = useState('');

  const loadYears = useCallback(async () => {
    if (user.primaryRole === 'pending') return;
    try {
      const res = await authFetch('/api/financial-years');
      if (res.ok) {
        const j = await res.json();
        const list: FinancialYear[] = j.financialYears || [];
        setYears(list);
        const active = list.find((y) => y.isActive) || list[0];
        if (active && !selectedYearId) {
          setSelectedYearId(active.id);
        }
        if (!monthInitializedRef.current && typeof j.activeReportingMonth === 'number') {
          setSelectedMonth(j.activeReportingMonth);
          monthInitializedRef.current = true;
        }
      }
    } catch (err) {
      console.error('Failed to load financial years:', err);
    }
  }, [selectedYearId, user.primaryRole]);

  useEffect(() => {
    void loadYears();
  }, [loadYears]);

  // Load active institutions for Super Admin Regional Office Preview switcher
  useEffect(() => {
    if (user.primaryRole !== 'super_admin' || previewInstId !== null) return;
    authFetch('/api/institutions?status=active')
      .then((r) => (r.ok ? r.json() : { institutions: [] }))
      .then((j) => setAllInstitutions(j.institutions || []))
      .catch(() => {});
  }, [user.primaryRole, previewInstId]);

  // Load public institutions list when user is pending
  useEffect(() => {
    if (user.primaryRole !== 'pending') return;
    fetch('/api/public/institutions')
      .then((r) => (r.ok ? r.json() : { institutions: [] }))
      .then((j) => setPublicInstOptions(j.institutions || []))
      .catch(() => {});
  }, [user.primaryRole]);

  // Ensure preview header stays synced & cleaned up on unmount
  useEffect(() => {
    return () => {
      setPreviewInstitutionId(null);
    };
  }, []);

  function handleChangePreviewOffice(nextIdStr: string) {
    const nextId = nextIdStr ? Number(nextIdStr) : null;
    setPreviewInstitutionId(nextId);
    setPreviewInstId(nextId);
    if (
      nextId !== null &&
      ['cms', 'users', 'audit', 'month-end', 'settings'].includes(activeModule)
    ) {
      setActiveModule('dashboard');
    }
  }

  async function handleSubmitAccessRequest(e: React.FormEvent) {
    e.preventDefault();
    setReqSaving(true);
    setReqFeedback('');
    setReqError('');
    try {
      const res = await authFetch('/api/auth/request-access', {
        method: 'POST',
        body: JSON.stringify({
          ...reqForm,
          requestedInstitutionId: reqForm.requestedInstitutionId
            ? Number(reqForm.requestedInstitutionId)
            : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to update access request.');
      setReqFeedback(
        pickLang(lang, {
          si: 'ඔබගේ ප්‍රවේශ ඉල්ලීම් විස්තර සුපර් ඇඩ්මින් වෙත යොමු කරන ලදී.',
          ta: 'உங்கள் அணுகல் கோரிக்கை விவரங்கள் சூப்பர் நிர்வாகிக்கு அனுப்பப்பட்டன.',
          en: 'Your access request details have been submitted for Super Admin review.',
        }),
      );
      onProfileUpdated?.();
    } catch (err) {
      setReqError(err instanceof Error ? err.message : 'Failed to submit request');
    } finally {
      setReqSaving(false);
    }
  }

  async function handleSaveCredentials(e: React.FormEvent) {
    e.preventDefault();
    setCredsMsg('');
    setCredsErr('');
    try {
      const res = await authFetch('/api/auth/set-credentials', {
        method: 'POST',
        body: JSON.stringify(credsForm),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to save credentials.');
      setCredsMsg(
        pickLang(lang, {
          si: 'පරිශීලක නාමය සහ මුරපදය සාර්ථකව සුරකින ලදී.',
          ta: 'பயனர் பெயர் மற்றும் கடவுச்சொல் வெற்றிகரமாக சேமிக்கப்பட்டன.',
          en: 'Username and password credentials saved successfully.',
        }),
      );
      setCredsForm((prev) => ({ ...prev, currentPassword: '', newPassword: '' }));
      onProfileUpdated?.();
    } catch (err) {
      setCredsErr(err instanceof Error ? err.message : 'Failed to save credentials');
    }
  }

  if (user.primaryRole === 'pending') {
    const isRejected = user.approvalStatus === 'rejected';
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white border border-slate-200 rounded-lg p-6 sm:p-8 space-y-5 shadow-sm">
          <div className="text-center space-y-2">
            <ShieldAlert
              className={`w-10 h-10 mx-auto ${isRejected ? 'text-rose-600' : 'text-amber-600'}`}
            />
            <h1 className="text-lg font-semibold text-[#0B1F3A]">
              {isRejected
                ? pickLang(lang, {
                    si: 'ප්‍රවේශ ඉල්ලීම ප්‍රතික්ෂේප කර ඇත',
                    ta: 'அணுகல் கோரிக்கை நிராகரிக்கப்பட்டது',
                    en: 'Access Request Declined',
                  })
                : t.portal.pendingRoleTitle}
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isRejected
                ? pickLang(lang, {
                    si: 'කරුණාකර වැඩිදුර විස්තර සඳහා පළාත් ප්‍රධාන කාර්යාලයේ සුපර් ඇඩ්මින් අමතන්න.',
                    ta: 'மேலதிக விவரங்களுக்கு மாகாண சூப்பர் நிர்வாகியைத் தொடர்பு கொள்ளவும்.',
                    en: 'Please contact the Provincial Super Administrator for further assistance.',
                  })
                : t.portal.pendingRoleBody}
            </p>
            <div className="text-xs font-mono-num text-slate-600 bg-slate-50 p-2.5 rounded border border-slate-200">
              {user.username ? `@${user.username} · ` : ''}
              {user.email}
            </div>
          </div>

          {!isRejected && (
            <form onSubmit={handleSubmitAccessRequest} className="space-y-3 text-xs border-t border-slate-200 pt-4">
              <div className="font-semibold text-[#0B1F3A]">
                {pickLang(lang, {
                  si: 'සුපර් ඇඩ්මින් අනුමැතිය සඳහා ඔබගේ විස්තර තහවුරු කරන්න',
                  ta: 'சூப்பர் நிர்வாகி ஒப்புதலுக்கு உங்கள் விவரங்களைச் சமர்ப்பிக்கவும்',
                  en: 'Submit / Update Your Details for Super Admin Review',
                })}
              </div>

              {reqFeedback && (
                <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded text-emerald-800">
                  {reqFeedback}
                </div>
              )}
              {reqError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-rose-800">
                  {reqError}
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-2.5">
                <input
                  required
                  placeholder="Full Name *"
                  value={reqForm.fullName}
                  onChange={(e) => setReqForm({ ...reqForm, fullName: e.target.value })}
                  className="px-3 py-2 border border-slate-300 rounded"
                />
                <input
                  placeholder="Designation"
                  value={reqForm.designation}
                  onChange={(e) => setReqForm({ ...reqForm, designation: e.target.value })}
                  className="px-3 py-2 border border-slate-300 rounded"
                />
                <select
                  value={reqForm.requestedRole}
                  onChange={(e) => setReqForm({ ...reqForm, requestedRole: e.target.value })}
                  className="px-3 py-2 border border-slate-300 rounded bg-white"
                >
                  <option value="institution_user">
                    {pickLang(lang, {
                      si: 'ආයතන පරිශීලක (Institution User)',
                      ta: 'நிறுவனப் பயனர்',
                      en: 'Institution User',
                    })}
                  </option>
                  <option value="financial_officer">
                    {pickLang(lang, {
                      si: 'මූල්‍ය කළමනාකරණ නිලධාරී (FMO)',
                      ta: 'நிதி முகாமைத்துவ அதிகாரி',
                      en: 'Financial Management Officer',
                    })}
                  </option>
                </select>
                <input
                  placeholder="Telephone"
                  value={reqForm.telephone}
                  onChange={(e) => setReqForm({ ...reqForm, telephone: e.target.value })}
                  className="px-3 py-2 border border-slate-300 rounded"
                />
              </div>

              {reqForm.requestedRole === 'institution_user' && (
                <select
                  required
                  value={reqForm.requestedInstitutionId}
                  onChange={(e) =>
                    setReqForm({ ...reqForm, requestedInstitutionId: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                >
                  <option value="">
                    {pickLang(lang, {
                      si: '-- අදාළ ප්‍රාදේශීය කාර්යාලය තෝරන්න --',
                      ta: '-- நிறுவனத்தைத் தெரிவு செய்க --',
                      en: '-- Select Regional Office / Institution * --',
                    })}
                  </option>
                  {publicInstOptions.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.institutionCode} -{' '}
                      {pickLang(lang, { si: i.nameSi, ta: i.nameTa, en: i.nameEn })}
                    </option>
                  ))}
                </select>
              )}

              {!user.hasPassword && (
                <div className="grid sm:grid-cols-2 gap-2.5">
                  <input
                    placeholder="Optional Username (for password login)"
                    value={reqForm.username}
                    onChange={(e) => setReqForm({ ...reqForm, username: e.target.value })}
                    className="px-3 py-2 border border-slate-300 rounded"
                  />
                  <input
                    type="password"
                    minLength={8}
                    placeholder="Optional Password (min 8 chars)"
                    value={reqForm.password}
                    onChange={(e) => setReqForm({ ...reqForm, password: e.target.value })}
                    className="px-3 py-2 border border-slate-300 rounded"
                  />
                </div>
              )}

              <textarea
                rows={2}
                placeholder={pickLang(lang, {
                  si: 'සුපර් ඇඩ්මින් සඳහා සටහන (විකල්ප)',
                  ta: 'சூப்பர் நிர்வாகிக்கான குறிப்பு',
                  en: 'Note for Super Admin review',
                })}
                value={reqForm.registrationNote}
                onChange={(e) => setReqForm({ ...reqForm, registrationNote: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />

              <button
                type="submit"
                disabled={reqSaving}
                className="w-full py-2.5 px-4 bg-[#0B1F3A] text-white font-semibold rounded hover:bg-[#14325B] cursor-pointer disabled:opacity-60"
              >
                {reqSaving
                  ? t.portal.loading
                  : pickLang(lang, {
                      si: 'ප්‍රවේශ ඉල්ලීම් විස්තර යාවත්කාලීන කරන්න',
                      ta: 'கோரிக்கை விவரங்களைச் சமர்ப்பிக்கவும்',
                      en: 'Save & Submit Access Request',
                    })}
              </button>
            </form>
          )}

          <div className="flex justify-center gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onBackToPublic}
              className="px-4 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
            >
              {t.portal.backToPublic}
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded cursor-pointer"
            >
              {t.portal.signOut}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const previewInstitution =
    user.primaryRole === 'super_admin' && previewInstId !== null
      ? allInstitutions.find((i) => i.id === previewInstId) ?? null
      : null;

  const isPreviewMode = Boolean(previewInstitution);

  const effectiveUser: AuthUser = previewInstitution
    ? {
        ...user,
        primaryRole: 'institution_user',
        institutionId: previewInstitution.id,
        customPermissions: [],
      }
    : user;

  const effectiveInstitution = previewInstitution ?? institution;

  const roleLabel =
    (t.roles as Record<string, string>)[effectiveUser.primaryRole] || effectiveUser.primaryRole;

  const navItems = [
    { id: 'dashboard', label: t.portal.dashboard, icon: LayoutDashboard, visible: true },
    { id: 'institutions', label: t.portal.institutions, icon: Building2, visible: true },
    { id: 'bank-reconciliation', label: t.portal.bankRec, icon: FileCheck2, visible: true },
    { id: 'cash-requirements', label: t.portal.cashReq, icon: Banknote, visible: true },
    { id: 'annual-budgets', label: t.portal.annualBudget, icon: Scale, visible: true },
    { id: 'votes', label: t.portal.votes, icon: BarChart3, visible: true },
    { id: 'monthly-accounts', label: t.portal.monthlyAccounts, icon: FileSpreadsheet, visible: true },
    { id: 'revenue-remittances', label: t.portal.revenueRemittances, icon: Receipt, visible: true },
    { id: 'advance-b-accounts', label: t.portal.advanceB, icon: HandCoins, visible: true },
    { id: 'reports', label: t.portal.reports, icon: ClipboardList, visible: true },
    { id: 'notifications', label: t.portal.notifications, icon: Bell, visible: true, badge: unreadCount },
    {
      id: 'cms',
      label: t.portal.cms,
      icon: Globe,
      visible: effectiveUser.primaryRole === 'super_admin',
    },
    {
      id: 'users',
      label: t.portal.users,
      icon: Users,
      visible: effectiveUser.primaryRole === 'super_admin',
    },
    {
      id: 'audit',
      label: t.portal.audit,
      icon: ShieldAlert,
      visible: effectiveUser.primaryRole === 'super_admin',
    },
    {
      id: 'month-end',
      label: t.portal.monthEnd,
      icon: Archive,
      visible:
        effectiveUser.primaryRole === 'super_admin' ||
        effectiveUser.primaryRole === 'financial_officer',
    },
    {
      id: 'settings',
      label: t.portal.settings,
      icon: Settings,
      visible: effectiveUser.primaryRole === 'super_admin',
    },
  ].filter((item) => item.visible);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Full-Width Official Portal Band */}
      <div className="bg-[#0B1F3A] text-white border-b-2 border-[#C69214] no-print">
        <div className="px-4 sm:px-6 py-3 grid grid-cols-[auto_1fr_auto] items-center gap-3 sm:gap-6">
          <OfficialOfficeLogo
            className="w-16 h-16 sm:w-20 sm:h-20 shrink-0"
            label={t.officialUnitName}
          />
          <div className="text-center px-1 sm:px-4 min-w-0">
            <div className="text-sm sm:text-xl md:text-2xl font-bold tracking-tight text-white leading-snug truncate">
              {t.officialUnitName}
            </div>
            <div className="text-[11px] sm:text-xs font-medium text-amber-300 mt-0.5 truncate">
              {t.provincialCouncil} · UPFMS
            </div>
          </div>
          <UvaProvincialFlag
            className="w-20 h-14 sm:w-24 sm:h-[68px] shrink-0"
            label={t.provincialCouncil}
          />
        </div>
      </div>

      <div className="flex-1 flex min-h-0">
        {/* Sidebar */}
        <aside
          className={`fixed inset-y-0 left-0 z-50 w-68 bg-[#0B1F3A] text-slate-100 flex flex-col transition-transform lg:static lg:translate-x-0 no-print ${
            sidebarOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <div className="h-14 px-5 border-b border-[#1E3A63] flex items-center justify-between">
            <div>
              <div className="text-sm font-bold tracking-tight text-white">UPFMS Portal</div>
              <div className="text-[11px] text-amber-300 truncate max-w-[180px]">
                {roleLabel}
                {isPreviewMode ? ' (Preview)' : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="lg:hidden p-1.5 text-slate-300 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeModule === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveModule(item.id);
                    setSidebarOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded text-xs font-medium transition-colors text-left cursor-pointer ${
                    active
                      ? 'bg-[#C69214] text-slate-950 font-semibold'
                      : 'text-slate-200 hover:bg-[#14325B] hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge && item.badge > 0 ? (
                    <span className="font-mono-num text-[11px] font-bold px-1.5 py-0.5 rounded bg-rose-600 text-white">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="p-4 border-t border-[#1E3A63] space-y-2 text-xs">
            {effectiveInstitution && (
              <div className="text-slate-300 pb-2 border-b border-[#1E3A63]">
                <div className="font-mono-num text-amber-300 font-semibold">
                  {effectiveInstitution.institutionCode}
                </div>
                <div className="truncate">
                  {pickLang(lang, {
                    si: effectiveInstitution.nameSi,
                    ta: effectiveInstitution.nameTa,
                    en: effectiveInstitution.nameEn,
                  })}
                </div>
              </div>
            )}
            <div className="text-slate-300 truncate">{user.fullName || user.email}</div>
            <div className="flex items-center gap-1.5 pt-1">
              <button
                type="button"
                onClick={onBackToPublic}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-2 py-1.5 bg-[#14325B] hover:bg-[#1D447A] rounded text-slate-200 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span className="truncate">{t.portal.backToPublic}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCredsErr('');
                  setCredsMsg('');
                  setCredsForm({
                    username: user.username || '',
                    currentPassword: '',
                    newPassword: '',
                  });
                  setShowCredsModal(true);
                }}
                className="inline-flex items-center justify-center p-1.5 bg-[#14325B] hover:bg-[#1D447A] rounded text-amber-300 cursor-pointer"
                title={pickLang(lang, {
                  si: 'පරිශීලක නාමය සහ මුරපදය සකසන්න',
                  ta: 'பயனர் பெயர் & கடவுச்சொல் அமைப்புகள்',
                  en: 'Username & Password Security Settings',
                })}
              >
                <KeyRound className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center justify-center p-1.5 bg-[#14325B] hover:bg-rose-700 rounded text-slate-200 cursor-pointer"
                title={t.portal.signOut}
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </aside>

        {/* Main Content Area */}
        <div className="flex-1 flex flex-col min-w-0">
          <header className="min-h-14 py-2 bg-white border-b border-slate-200 px-4 sm:px-6 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="lg:hidden p-2 rounded border border-slate-200 text-slate-700"
                aria-label="Open menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="text-sm font-semibold text-[#0B1F3A] truncate">
                {navItems.find((n) => n.id === activeModule)?.label || t.portal.dashboard}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {/* Super Admin Regional Office Preview Switcher */}
              {user.primaryRole === 'super_admin' && allInstitutions.length > 0 && (
                <div className="inline-flex items-center gap-1.5 bg-amber-50 border border-amber-300 rounded px-2 py-1">
                  <Eye className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  <select
                    aria-label="Preview As Regional Office"
                    value={previewInstId ?? ''}
                    onChange={(e) => handleChangePreviewOffice(e.target.value)}
                    className="text-xs bg-transparent text-amber-950 font-medium focus:outline-hidden max-w-[200px]"
                  >
                    <option value="">
                      {pickLang(lang, {
                        si: 'සුපර් ඇඩ්මින් (ප්‍රධාන දර්ශනය)',
                        ta: 'சூப்பர் நிர்வாகி காட்சி',
                        en: 'Super Admin (Provincial View)',
                      })}
                    </option>
                    {allInstitutions.map((inst) => (
                      <option key={inst.id} value={inst.id}>
                        {pickLang(lang, {
                          si: `පෙරදසුන: ${inst.institutionCode} - ${inst.nameSi}`,
                          ta: `முன்னோட்டம்: ${inst.institutionCode} - ${inst.nameTa || inst.nameEn}`,
                          en: `Preview: ${inst.institutionCode} - ${inst.nameEn}`,
                        })}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <select
                aria-label={t.portal.financialYear}
                value={selectedYearId ?? ''}
                onChange={(e) => setSelectedYearId(Number(e.target.value))}
                className="px-2.5 py-1.5 text-xs font-mono-num border border-slate-300 rounded bg-white"
              >
                {years.map((y) => (
                  <option key={y.id} value={y.id}>
                    FY {y.yearCode}
                  </option>
                ))}
              </select>

              <select
                aria-label={t.portal.reportingMonth}
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(Number(e.target.value))}
                className="hidden sm:block px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
              >
                {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                  <option key={m} value={m}>
                    {getMonthName(m, lang)}
                  </option>
                ))}
              </select>

              <div className="inline-flex items-center bg-slate-100 p-0.5 rounded border border-slate-200">
                <button
                  type="button"
                  onClick={() => onChangeLang('si')}
                  className={`px-2 py-1 text-xs font-medium rounded whitespace-nowrap ${
                    lang === 'si' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
                  }`}
                >
                  සිංහල
                </button>
                <button
                  type="button"
                  onClick={() => onChangeLang('ta')}
                  className={`px-2 py-1 text-xs font-medium rounded whitespace-nowrap ${
                    lang === 'ta' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
                  }`}
                >
                  தமிழ்
                </button>
                <button
                  type="button"
                  onClick={() => onChangeLang('en')}
                  className={`px-2 py-1 text-xs font-medium rounded whitespace-nowrap ${
                    lang === 'en' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
                  }`}
                >
                  EN
                </button>
              </div>
            </div>
          </header>

          {/* Regional Office Preview Mode Banner */}
          {isPreviewMode && previewInstitution && (
            <div className="bg-amber-100 border-b border-amber-300 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950 no-print">
              <div className="flex items-center gap-2">
                <Eye className="w-4 h-4 text-amber-800 shrink-0" />
                <span>
                  <strong>
                    {pickLang(lang, {
                      si: 'ප්‍රාදේශීය කාර්යාල අතුරුමුහුණත් පරීක්ෂණ ප්‍රකාරය (Read-Only):',
                      ta: 'பிராந்திய அலுவலக முன்னோட்டப் பயன்முறை (வாசிப்பு மட்டும்):',
                      en: 'Regional Office Interface Preview Mode (Read-Only):',
                    })}
                  </strong>{' '}
                  <span className="font-mono-num font-semibold">
                    {previewInstitution.institutionCode}
                  </span>{' '}
                  —{' '}
                  {pickLang(lang, {
                    si: previewInstitution.nameSi,
                    ta: previewInstitution.nameTa,
                    en: previewInstitution.nameEn,
                  })}{' '}
                  (
                  {pickLang(lang, {
                    si: 'දත්ත වෙනස් කිරීම හෝ ඉදිරිපත් කිරීම මෙම ප්‍රකාරයේදී අවහිර කර ඇත',
                    ta: 'இந்தப் பயன்முறையில் தரவு மாற்றங்கள் முடக்கப்பட்டுள்ளன',
                    en: 'mutations disabled during preview',
                  })}
                  )
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleChangePreviewOffice('')}
                className="px-3 py-1 bg-[#0B1F3A] text-white font-semibold rounded hover:bg-[#14325B] cursor-pointer"
              >
                {pickLang(lang, {
                  si: 'පෙරදසුනෙන් ඉවත් වන්න',
                  ta: 'முன்னோட்டத்திலிருந்து வெளியேறு',
                  en: 'Exit Preview Mode',
                })}
              </button>
            </div>
          )}

          <main
            key={`${activeModule}-${refreshKey}-${previewInstId ?? 'admin'}`}
            className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto"
          >
            {activeModule === 'dashboard' && (
              <DashboardView
                lang={lang}
                user={effectiveUser}
                selectedYearId={selectedYearId}
                selectedMonth={selectedMonth}
                onNavigate={setActiveModule}
              />
            )}
            {activeModule === 'institutions' && (
              <InstitutionsModule lang={lang} user={effectiveUser} />
            )}
            {activeModule === 'bank-reconciliation' && (
              <BankReconciliationModule
                lang={lang}
                user={effectiveUser}
                years={years}
                selectedYearId={selectedYearId}
                selectedMonth={selectedMonth}
              />
            )}
            {activeModule === 'cash-requirements' && (
              <CashManagementModule
                lang={lang}
                user={effectiveUser}
                years={years}
                selectedYearId={selectedYearId}
                selectedMonth={selectedMonth}
              />
            )}
            {activeModule === 'annual-budgets' && (
              <BudgetsAndVotesModule
                lang={lang}
                user={effectiveUser}
                years={years}
                selectedYearId={selectedYearId}
                initialTab="budgets"
              />
            )}
            {activeModule === 'votes' && (
              <BudgetsAndVotesModule
                lang={lang}
                user={effectiveUser}
                years={years}
                selectedYearId={selectedYearId}
                initialTab="votes"
              />
            )}
            {activeModule === 'monthly-accounts' && (
              <MonthlyAccountsModule
                lang={lang}
                user={effectiveUser}
                years={years}
                selectedYearId={selectedYearId}
                selectedMonth={selectedMonth}
              />
            )}
            {activeModule === 'revenue-remittances' && (
              <RevenueRemittanceModule
                lang={lang}
                user={effectiveUser}
                years={years}
                selectedYearId={selectedYearId}
                selectedMonth={selectedMonth}
              />
            )}
            {activeModule === 'advance-b-accounts' && (
              <AdvanceBAccountModule
                lang={lang}
                user={effectiveUser}
                years={years}
                selectedYearId={selectedYearId}
                selectedMonth={selectedMonth}
              />
            )}
            {activeModule === 'reports' && (
              <ReportsModule
                lang={lang}
                user={effectiveUser}
                years={years}
                selectedYearId={selectedYearId}
              />
            )}
            {activeModule === 'month-end' && (
              <MonthEndModule
                lang={lang}
                user={effectiveUser}
                years={years}
                selectedYearId={selectedYearId}
                selectedMonth={selectedMonth}
                onMonthEndCompleted={(nextMonth) => {
                  setSelectedMonth(nextMonth);
                  void loadYears();
                }}
                onYearEndCompleted={(nextYearId) => {
                  setSelectedYearId(nextYearId);
                  setSelectedMonth(1);
                  void loadYears();
                }}
              />
            )}
            {(activeModule === 'notifications' ||
              activeModule === 'cms' ||
              activeModule === 'users' ||
              activeModule === 'audit' ||
              activeModule === 'settings') && (
              <AdminGovernanceModule
                lang={lang}
                user={effectiveUser}
                section={activeModule}
                years={years}
                onRefreshYears={loadYears}
              />
            )}
          </main>
        </div>
      </div>

      {/* Username & Password Settings Modal for Authenticated Users */}
      {showCredsModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4 shadow-xl relative">
            <button
              type="button"
              onClick={() => setShowCredsModal(false)}
              className="absolute right-3 top-3 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-sm font-semibold text-[#0B1F3A]">
              <KeyRound className="w-4 h-4 text-[#B47B09]" />
              <span>
                {pickLang(lang, {
                  si: 'පරිශීලක නාමය සහ මුරපදය සකසන්න',
                  ta: 'பயனர் பெயர் மற்றும் கடவுச்சொல் அமைப்புகள்',
                  en: 'Username & Password Credentials',
                })}
              </span>
            </div>
            <p className="text-xs text-slate-600">
              {pickLang(lang, {
                si: 'Google පිවිසුමට අමතරව Username සහ Password මඟින්ද පද්ධතියට පිවිසීමට මෙය සකසා ගත හැකිය.',
                ta: 'Google உள்நுழைவுடன் கூடுதலாக பயனர் பெயர் மற்றும் கடவுச்சொல் மூலம் உள்நுழைய இதை அமைக்கவும்.',
                en: 'Set a local username and password to sign in with credentials in addition to Google Sign-In.',
              })}
            </p>
            {credsMsg && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800">
                {credsMsg}
              </div>
            )}
            {credsErr && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">
                {credsErr}
              </div>
            )}
            <form onSubmit={handleSaveCredentials} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Username</label>
                <input
                  required
                  value={credsForm.username}
                  onChange={(e) => setCredsForm({ ...credsForm, username: e.target.value })}
                  placeholder="e.g. upfms.admin"
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
              {user.hasPassword && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {pickLang(lang, {
                      si: 'වත්මන් මුරපදය',
                      ta: 'தற்போதைய கடவுச்சொல்',
                      en: 'Current Password',
                    })}
                  </label>
                  <input
                    type="password"
                    value={credsForm.currentPassword}
                    onChange={(e) =>
                      setCredsForm({ ...credsForm, currentPassword: e.target.value })
                    }
                    placeholder="Required only if changing password"
                    className="w-full px-3 py-2 border border-slate-300 rounded"
                  />
                </div>
              )}
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {pickLang(lang, {
                    si: 'නව මුරපදය (අවම අක්ෂර 8)',
                    ta: 'புதிய கடவுச்சொல் (குறைந்தது 8)',
                    en: 'New Password (min 8 chars)',
                  })}
                </label>
                <input
                  type="password"
                  minLength={8}
                  required={!user.hasPassword}
                  value={credsForm.newPassword}
                  onChange={(e) => setCredsForm({ ...credsForm, newPassword: e.target.value })}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 bg-[#0B1F3A] text-white font-semibold rounded hover:bg-[#14325B] cursor-pointer"
              >
                {t.portal.save}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

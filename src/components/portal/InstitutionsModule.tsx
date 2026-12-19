import React, { useCallback, useEffect, useState } from 'react';
import { Building2, Landmark, Plus, Save, Search, SlidersHorizontal, Upload } from 'lucide-react';
import * as XLSX from 'xlsx';
import { authFetch } from '../../lib/firebase.ts';
import {
  ALL_REPORT_REQUIREMENT_KEYS,
  REPORT_REQUIREMENT_OPTIONS,
  normalizeRequiredReports,
} from '../../lib/reportRequirements.ts';
import { pickLang, translations, type Lang } from '../../i18n/translations.ts';
import type { AuthUser, InstitutionCategory, InstitutionRecord } from '../../types/upfms.ts';
import { StatusIndicator } from '../StatusBadge.tsx';

interface InstitutionsModuleProps {
  lang: Lang;
  user: AuthUser;
}

export const InstitutionsModule: React.FC<InstitutionsModuleProps> = ({ lang, user }) => {
  const t = translations[lang];
  const [institutions, setInstitutions] = useState<InstitutionRecord[]>([]);
  const [categories, setCategories] = useState<InstitutionCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [districtFilter, setDistrictFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');

  const [viewMode, setViewMode] = useState<'registry' | 'reports-config'>('registry');
  const [configDraft, setConfigDraft] = useState<Record<number, string[]>>({});
  const [savingConfig, setSavingConfig] = useState(false);
  const [reportsEditTarget, setReportsEditTarget] = useState<InstitutionRecord | null>(null);
  const [editReportsDraft, setEditReportsDraft] = useState<string[]>([]);
  const [savingSingleReports, setSavingSingleReports] = useState(false);

  const [showAddForm, setShowAddForm] = useState(false);
  const [selectedInst, setSelectedInst] = useState<InstitutionRecord | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // New institution form state
  const [form, setForm] = useState({
    institutionCode: '',
    nameEn: '',
    nameSi: '',
    nameTa: '',
    categoryId: '',
    institutionType: 'Provincial Council',
    parentDepartmentEn: '',
    parentDepartmentSi: '',
    parentDepartmentTa: '',
    district: 'Badulla',
    divisionalSecretariat: '',
    addressEn: '',
    addressSi: '',
    addressTa: '',
    telephone: '',
    email: '',
    headOfInstitution: '',
    accountOfficerName: '',
    accountOfficerContact: '',
    bankName: 'Bank of Ceylon',
    bankBranch: 'Badulla',
    bankAccountNumber: '',
    requiredReports: [...ALL_REPORT_REQUIREMENT_KEYS] as string[],
  });

  // New bank account modal state
  const [bankForm, setBankForm] = useState({
    bankName: 'Bank of Ceylon',
    branchName: '',
    accountNumber: '',
    accountTitle: '',
    accountType: 'Official Current Account',
  });

  const loadInstitutions = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (districtFilter !== 'all') params.set('district', districtFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (categoryFilter !== 'all') params.set('categoryId', categoryFilter);
      if (search.trim()) params.set('search', search.trim());

      const res = await authFetch(`/api/institutions?${params.toString()}`);
      if (!res.ok) throw new Error('Failed to load institutions');
      const json = await res.json();
      const list: InstitutionRecord[] = json.institutions || [];
      setInstitutions(list);
      setCategories(json.categories || []);
      const nextDraft: Record<number, string[]> = {};
      for (const inst of list) {
        nextDraft[inst.id] = normalizeRequiredReports(inst.requiredReports);
      }
      setConfigDraft(nextDraft);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error loading registry');
    } finally {
      setLoading(false);
    }
  }, [districtFilter, statusFilter, categoryFilter, search]);

  useEffect(() => {
    void loadInstitutions();
  }, [loadInstitutions]);

  async function handleCreateInstitution(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const res = await authFetch('/api/institutions', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          categoryId: Number(form.categoryId || categories[0]?.id),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to add institution');
      setShowAddForm(false);
      setForm((prev) => ({
        ...prev,
        institutionCode: '',
        nameEn: '',
        nameSi: '',
        nameTa: '',
        divisionalSecretariat: '',
        headOfInstitution: '',
        accountOfficerName: '',
        email: '',
        bankAccountNumber: '',
        requiredReports: [...ALL_REPORT_REQUIREMENT_KEYS],
      }));
      setMessage(
        pickLang(lang, {
          si: 'නව ආයතනය සාර්ථකව ලියාපදිංචි කරන ලදී.',
          ta: 'புதிய நிறுவனம் வெற்றிகரமாக பதிவு செய்யப்பட்டது.',
          en: 'Institution registered successfully.',
        }),
      );
      await loadInstitutions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create institution');
    }
  }

  function toggleDraftKey(instId: number, reportKey: string) {
    setConfigDraft((prev) => {
      const current = prev[instId] ?? [...ALL_REPORT_REQUIREMENT_KEYS];
      const next = current.includes(reportKey)
        ? current.filter((k) => k !== reportKey)
        : [...current, reportKey];
      return { ...prev, [instId]: next };
    });
  }

  function setColumnForAll(reportKey: string, checked: boolean) {
    setConfigDraft((prev) => {
      const next: Record<number, string[]> = { ...prev };
      for (const inst of institutions) {
        const current = next[inst.id] ?? normalizeRequiredReports(inst.requiredReports);
        if (checked) {
          next[inst.id] = current.includes(reportKey) ? current : [...current, reportKey];
        } else {
          next[inst.id] = current.filter((k) => k !== reportKey);
        }
      }
      return next;
    });
  }

  async function handleSaveBulkReportConfig() {
    setSavingConfig(true);
    setError('');
    setMessage('');
    try {
      const updates = institutions.map((inst) => ({
        institutionId: inst.id,
        requiredReports: normalizeRequiredReports(configDraft[inst.id] ?? inst.requiredReports),
      }));
      const res = await authFetch('/api/institutions/required-reports/bulk', {
        method: 'PUT',
        body: JSON.stringify({ updates }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save report requirements');
      setMessage(
        pickLang(lang, {
          si: `ආයතන ${json.updatedCount ?? updates.length} ක අපේක්ෂිත වාර්තා සැකසුම් සාර්ථකව සුරකින ලදී.`,
          ta: `${json.updatedCount ?? updates.length} நிறுவனங்களின் எதிர்பார்க்கப்படும் அறிக்கை அமைப்புகள் சேமிக்கப்பட்டன.`,
          en: `Saved expected report settings for ${json.updatedCount ?? updates.length} institution(s).`,
        }),
      );
      await loadInstitutions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save report requirements');
    } finally {
      setSavingConfig(false);
    }
  }

  async function handleSaveSingleReports(e: React.FormEvent) {
    e.preventDefault();
    if (!reportsEditTarget) return;
    setSavingSingleReports(true);
    setError('');
    setMessage('');
    try {
      const res = await authFetch(`/api/institutions/${reportsEditTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          requiredReports: normalizeRequiredReports(editReportsDraft),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update expected reports');
      setReportsEditTarget(null);
      setMessage(
        pickLang(lang, {
          si: 'ආයතනයේ අපේක්ෂිත වාර්තා යාවත්කාලීන කරන ලදී.',
          ta: 'நிறுவனத்தின் எதிர்பார்க்கப்படும் அறிக்கைகள் புதுப்பிக்கப்பட்டன.',
          en: 'Institution expected reports updated successfully.',
        }),
      );
      await loadInstitutions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update expected reports');
    } finally {
      setSavingSingleReports(false);
    }
  }

  async function handleToggleStatus(inst: InstitutionRecord, nextStatus: string) {
    setError('');
    try {
      const res = await authFetch(`/api/institutions/${inst.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      if (!res.ok) throw new Error('Failed to update status');
      await loadInstitutions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status update failed');
    }
  }

  async function handleImportSpreadsheet(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setMessage('');
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf);
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
      const mapped = rows.map((r) => ({
        institutionCode: r['institutionCode'] || r['Code'] || r['Institution Code'] || '',
        nameEn: r['nameEn'] || r['Name (English)'] || r['Name'] || '',
        nameSi: r['nameSi'] || r['Name (Sinhala)'] || r['nameEn'] || '',
        nameTa: r['nameTa'] || r['Name (Tamil)'] || r['nameEn'] || '',
        district: r['district'] || r['District'] || 'Badulla',
        divisionalSecretariat: r['divisionalSecretariat'] || r['DS Division'] || '',
        telephone: r['telephone'] || r['Telephone'] || '',
        email: r['email'] || r['Email'] || '',
        headOfInstitution: r['headOfInstitution'] || r['Head'] || '',
        accountOfficerName: r['accountOfficerName'] || r['Account Officer'] || '',
      }));

      const res = await authFetch('/api/institutions/import', {
        method: 'POST',
        body: JSON.stringify({ rows: mapped }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Import failed');
      setMessage(
        pickLang(lang, {
          si: `ආයතන ${json.importedCount} ක් ආයාත කරන ලදී.`,
          ta: `${json.importedCount} நிறுவனங்கள் இறக்குமதி செய்யப்பட்டன.`,
          en: `Imported ${json.importedCount} institutions.`,
        }),
      );
      await loadInstitutions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    }
  }

  async function handleAddBankAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedInst) return;
    setError('');
    try {
      const res = await authFetch(`/api/institutions/${selectedInst.id}/bank-accounts`, {
        method: 'POST',
        body: JSON.stringify(bankForm),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to add bank account');
      setBankForm({
        bankName: 'Bank of Ceylon',
        branchName: '',
        accountNumber: '',
        accountTitle: '',
        accountType: 'Official Current Account',
      });
      setSelectedInst(null);
      setMessage(
        pickLang(lang, {
          si: 'බැංකු ගිණුම එක් කරන ලදී.',
          ta: 'வங்கிக் கணக்கு வெற்றிகரமாக பதிவு செய்யப்பட்டது.',
          en: 'Bank account registered successfully.',
        }),
      );
      await loadInstitutions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add bank account');
    }
  }

  const isSuperAdmin = user.primaryRole === 'super_admin';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#0B1F3A]">{t.portal.institutions}</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {pickLang(lang, {
              si: 'ඌව පළාත් සභා ආයතන සහ සහභාගී රාජ්‍ය ආයතන ලේඛනය',
              ta: 'ஊவா மாகாண சபை மற்றும் பங்கேற்கும் அரச நிறுவனங்களின் முழுமையான பதிவேடு',
              en: 'Comprehensive registry of Uva Provincial Council & participating institutions',
            })}
          </p>
        </div>

        {isSuperAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex bg-slate-100 p-1 rounded border border-slate-200">
              <button
                type="button"
                onClick={() => setViewMode('registry')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                  viewMode === 'registry' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
                }`}
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>
                  {pickLang(lang, {
                    si: 'ආයතන ලේඛනය',
                    ta: 'பதிவேடு',
                    en: 'Registry',
                  })}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAddForm(false);
                  setViewMode('reports-config');
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                  viewMode === 'reports-config'
                    ? 'bg-white text-[#0B1F3A] shadow-sm'
                    : 'text-slate-600'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>
                  {pickLang(lang, {
                    si: 'අපේක්ෂිත වාර්තා සැකසීම',
                    ta: 'அறிக்கை அமைப்பு',
                    en: 'Expected Reports',
                  })}
                </span>
              </button>
            </div>
            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer">
              <Upload className="w-3.5 h-3.5 text-[#0B1F3A]" />
              <span>
                {pickLang(lang, {
                  si: 'Excel/CSV ආයාත කරන්න',
                  ta: 'Excel/CSV இறக்குமதி செய்',
                  en: 'Import Excel / CSV',
                })}
              </span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleImportSpreadsheet}
                className="hidden"
              />
            </label>
            <button
              type="button"
              onClick={() => {
                setViewMode('registry');
                setShowAddForm((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>
                {pickLang(lang, {
                  si: 'නව ආයතනයක් එක් කරන්න',
                  ta: 'புதிய நிறுவனத்தை பதிவு செய்',
                  en: 'Register Institution',
                })}
              </span>
            </button>
          </div>
        )}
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

      {/* Register Institution Form */}
      {showAddForm && isSuperAdmin && (
        <form
          onSubmit={handleCreateInstitution}
          className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
        >
          <h2 className="text-base font-semibold text-[#0B1F3A]">
            {pickLang(lang, {
              si: 'නව ආයතන ලියාපදිංචිය',
              ta: 'புதிய நிறுவனப் பதிவு',
              en: 'New Institution Registration',
            })}
          </h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Institution ID / Code *
              </label>
              <input
                required
                value={form.institutionCode}
                onChange={(e) => setForm({ ...form, institutionCode: e.target.value })}
                placeholder="UVA-XX-011"
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Official Name (Sinhala) *
              </label>
              <input
                required
                value={form.nameSi}
                onChange={(e) => setForm({ ...form, nameSi: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Official Name (Tamil)
              </label>
              <input
                value={form.nameTa}
                onChange={(e) => setForm({ ...form, nameTa: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Official Name (English) *
              </label>
              <input
                required
                value={form.nameEn}
                onChange={(e) => setForm({ ...form, nameEn: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category *</label>
              <select
                value={form.categoryId || categories[0]?.id || ''}
                onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm bg-white"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {pickLang(lang, { si: c.nameSi, ta: c.nameTa, en: c.nameEn })}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">District *</label>
              <select
                value={form.district}
                onChange={(e) => setForm({ ...form, district: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm bg-white"
              >
                <option value="Badulla">Badulla</option>
                <option value="Monaragala">Monaragala</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Divisional Secretariat
              </label>
              <input
                value={form.divisionalSecretariat}
                onChange={(e) => setForm({ ...form, divisionalSecretariat: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Head of Institution
              </label>
              <input
                value={form.headOfInstitution}
                onChange={(e) => setForm({ ...form, headOfInstitution: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Account Responsible Officer
              </label>
              <input
                value={form.accountOfficerName}
                onChange={(e) => setForm({ ...form, accountOfficerName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Official Email / Telephone
              </label>
              <input
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="office@uva.gov.lk"
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Initial Bank Account Number
              </label>
              <input
                value={form.bankAccountNumber}
                onChange={(e) => setForm({ ...form, bankAccountNumber: e.target.value })}
                placeholder="007011..."
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100">
            <div className="text-xs font-semibold text-[#0B1F3A] mb-2">
              {pickLang(lang, {
                si: 'මෙම ආයතනයෙන් අපේක්ෂිත වාර්තා තෝරන්න',
                ta: 'இந்த நிறுவனத்திடம் எதிர்பார்க்கப்படும் அறிக்கைகளைத் தேர்ந்தெடுக்கவும்',
                en: 'Expected Reports Required from This Institution',
              })}
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {REPORT_REQUIREMENT_OPTIONS.map((opt) => {
                const checked = form.requiredReports.includes(opt.key);
                return (
                  <label
                    key={opt.key}
                    className={`flex items-center gap-2 px-3 py-2 rounded border text-xs cursor-pointer ${
                      checked
                        ? 'bg-sky-50 border-sky-200 text-[#0B1F3A] font-medium'
                        : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setForm((prev) => ({
                          ...prev,
                          requiredReports: checked
                            ? prev.requiredReports.filter((k) => k !== opt.key)
                            : [...prev.requiredReports, opt.key],
                        }))
                      }
                    />
                    <span>
                      {pickLang(lang, { si: opt.labelSi, ta: opt.labelTa, en: opt.labelEn })}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-4 py-2 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50"
            >
              {t.portal.cancel}
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B]"
            >
              {t.portal.save}
            </button>
          </div>
        </form>
      )}

      {/* Filter Bar */}
      {user.primaryRole !== 'institution_user' && (
        <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.portal.searchPlaceholder}
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded bg-white"
          >
            <option value="all">
              {pickLang(lang, { si: 'සියලු වර්ග', ta: 'அனைத்து வகைகளும்', en: 'All Categories' })}
            </option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {pickLang(lang, { si: c.nameSi, ta: c.nameTa, en: c.nameEn })}
              </option>
            ))}
          </select>
          <select
            value={districtFilter}
            onChange={(e) => setDistrictFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded bg-white"
          >
            <option value="all">{t.portal.allDistricts}</option>
            <option value="Badulla">Badulla</option>
            <option value="Monaragala">Monaragala</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded bg-white"
          >
            <option value="all">{t.portal.allStatuses}</option>
            <option value="active">{t.statuses.active}</option>
            <option value="inactive">{t.statuses.inactive}</option>
            <option value="archived">{t.statuses.archived}</option>
          </select>
        </div>
      )}

      {/* Registry Table vs Expected Reports Matrix */}
      {viewMode === 'reports-config' && isSuperAdmin ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
            <div>
              <h2 className="text-sm font-semibold text-[#0B1F3A]">
                {pickLang(lang, {
                  si: 'ආයතන අනුව අපේක්ෂිත වාර්තා සැකසීම',
                  ta: 'நிறுவன வாரியாக எதிர்பார்க்கப்படும் அறிக்கை அமைப்பு',
                  en: 'Per-Institution Expected Reports Matrix',
                })}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {pickLang(lang, {
                  si: 'ප්‍රගති ප්‍රතිශත සහ සිහිකැඳවීම් ගණනය කරනු ලබන්නේ මෙහි ලකුණු කරන ලද ආයතන සඳහා පමණි.',
                  ta: 'முன்னேற்ற சதவீதங்கள் மற்றும் நினைவூட்டல்கள் இங்கு தேர்ந்தெடுக்கப்பட்ட நிறுவனங்களுக்கு மட்டுமே கணக்கிடப்படும்.',
                  en: 'Compliance percentages and overdue reminders only include institutions checked for each report.',
                })}
              </p>
            </div>
            <button
              type="button"
              disabled={savingConfig || institutions.length === 0}
              onClick={handleSaveBulkReportConfig}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>
                {savingConfig
                  ? pickLang(lang, { si: 'සුරකිමින්...', ta: 'சேமிக்கிறது...', en: 'Saving...' })
                  : pickLang(lang, {
                      si: 'වාර්තා සැකසුම් සුරකින්න',
                      ta: 'அமைப்புகளைச் சேமி',
                      en: 'Save Report Requirements',
                    })}
              </span>
            </button>
          </div>

          <div className="overflow-x-auto">
            {loading ? (
              <div className="p-6 text-sm text-slate-500">{t.portal.loading}</div>
            ) : institutions.length === 0 ? (
              <div className="p-6 text-sm text-slate-500">{t.portal.noRecords}</div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="py-3 px-4 sticky left-0 bg-slate-50 min-w-[230px]">
                      {pickLang(lang, { si: 'ආයතනය', ta: 'நிறுவனம்', en: 'Institution' })}
                    </th>
                    {REPORT_REQUIREMENT_OPTIONS.map((opt) => {
                      const allChecked =
                        institutions.length > 0 &&
                        institutions.every((inst) =>
                          (configDraft[inst.id] ?? normalizeRequiredReports(inst.requiredReports)).includes(
                            opt.key,
                          ),
                        );
                      return (
                        <th key={opt.key} className="py-3 px-2 text-center min-w-[115px]">
                          <div className="font-semibold text-[#0B1F3A]">
                            {pickLang(lang, { si: opt.shortSi, ta: opt.shortTa, en: opt.shortEn })}
                          </div>
                          <div className="mt-1 flex items-center justify-center gap-1 text-[10px] font-normal">
                            <button
                              type="button"
                              onClick={() => setColumnForAll(opt.key, !allChecked)}
                              className="text-sky-700 hover:underline cursor-pointer"
                            >
                              {allChecked
                                ? pickLang(lang, { si: 'ඉවත් කරන්න', ta: 'நீக்கு', en: 'Clear All' })
                                : pickLang(lang, { si: 'සියල්ල', ta: 'அனைத்தும்', en: 'Select All' })}
                            </button>
                          </div>
                        </th>
                      );
                    })}
                    <th className="py-3 px-3 text-center whitespace-nowrap">
                      {pickLang(lang, { si: 'ගණන', ta: 'எண்ணிக்கை', en: 'Count' })}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {institutions.map((inst) => {
                    const rowKeys =
                      configDraft[inst.id] ?? normalizeRequiredReports(inst.requiredReports);
                    return (
                      <tr key={inst.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 sticky left-0 bg-white">
                          <div className="font-medium text-slate-900">
                            {pickLang(lang, { si: inst.nameSi, ta: inst.nameTa, en: inst.nameEn })}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono-num">
                            {inst.institutionCode} · {inst.district}
                          </div>
                        </td>
                        {REPORT_REQUIREMENT_OPTIONS.map((opt) => {
                          const checked = rowKeys.includes(opt.key);
                          return (
                            <td key={opt.key} className="py-2.5 px-2 text-center">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleDraftKey(inst.id, opt.key)}
                                aria-label={`${inst.institutionCode} ${opt.labelEn}`}
                                className="w-4 h-4 accent-[#0B1F3A] cursor-pointer"
                              />
                            </td>
                          );
                        })}
                        <td className="py-2.5 px-3 text-center font-mono-num font-semibold text-[#0B1F3A]">
                          {rowKeys.length}/{ALL_REPORT_REQUIREMENT_KEYS.length}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : (
      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        {loading ? (
          <div className="p-6 text-sm text-slate-500">{t.portal.loading}</div>
        ) : institutions.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">{t.portal.noRecords}</div>
        ) : (
          <table className="w-full text-left border-collapse text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'කේතය', ta: 'குறியீடு', en: 'Code' })}
                </th>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'ආයතනය', ta: 'நிறுவனம்', en: 'Institution' })}
                </th>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'දිස්ත්‍රික්කය', ta: 'மாவட்டம்', en: 'District' })}
                </th>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'ගිණුම් නිලධාරී', ta: 'கணக்கு அதிகாரி', en: 'Account Officer' })}
                </th>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'අපේක්ෂිත වාර්තා', ta: 'எதிர்பார்க்கும் அறிக்கைகள்', en: 'Expected Reports' })}
                </th>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'බැංකු ගිණුම්', ta: 'வங்கிக் கணக்குகள்', en: 'Bank Accounts' })}
                </th>
                <th className="py-3 px-4">
                  {pickLang(lang, { si: 'තත්ත්වය', ta: 'நிலை', en: 'Status' })}
                </th>
                <th className="py-3 px-4 text-right">
                  {pickLang(lang, { si: 'ක්‍රියා', ta: 'நடவடிக்கைகள்', en: 'Actions' })}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {institutions.map((inst) => {
                const reqKeys = normalizeRequiredReports(inst.requiredReports);
                const reqSummary = REPORT_REQUIREMENT_OPTIONS.filter((o) =>
                  reqKeys.includes(o.key),
                )
                  .map((o) => pickLang(lang, { si: o.shortSi, ta: o.shortTa, en: o.shortEn }))
                  .join(', ');
                return (
                <tr key={inst.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4 font-mono-num text-xs font-semibold text-[#0B1F3A] whitespace-nowrap">
                    {inst.institutionCode}
                  </td>
                  <td className="py-3 px-4">
                    <div className="font-medium text-slate-900">
                      {pickLang(lang, { si: inst.nameSi, ta: inst.nameTa, en: inst.nameEn })}
                    </div>
                    <div className="text-xs text-slate-500">
                      {pickLang(lang, {
                        si: inst.categoryNameSi,
                        ta: inst.categoryNameTa,
                        en: inst.categoryNameEn,
                      })}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                    {inst.district} · {inst.divisionalSecretariat}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-700">
                    <div>{inst.accountOfficerName || '—'}</div>
                    <div className="text-slate-500 font-mono-num">{inst.accountOfficerContact}</div>
                  </td>
                  <td className="py-3 px-4 text-xs">
                    <div className="flex items-center gap-2">
                      <span
                        title={reqSummary || pickLang(lang, { si: 'වාර්තා අවශ්‍ය නොවේ', ta: 'அறிக்கை தேவையில்லை', en: 'No reports required' })}
                        className="font-mono-num font-semibold text-[#0B1F3A] bg-slate-100 border border-slate-200 px-2 py-0.5 rounded"
                      >
                        {reqKeys.length}/{ALL_REPORT_REQUIREMENT_KEYS.length}
                      </span>
                      {isSuperAdmin && (
                        <button
                          type="button"
                          onClick={() => {
                            setReportsEditTarget(inst);
                            setEditReportsDraft(reqKeys);
                          }}
                          className="text-[11px] font-medium text-sky-700 hover:underline cursor-pointer"
                        >
                          {pickLang(lang, { si: 'සකසන්න', ta: 'திருத்து', en: 'Edit' })}
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-xs">
                    {inst.bankAccounts && inst.bankAccounts.length > 0 ? (
                      inst.bankAccounts.map((b) => (
                        <div key={b.id} className="font-mono-num text-slate-700">
                          {b.bankName} · {b.accountNumber}
                        </div>
                      ))
                    ) : (
                      <span className="text-slate-400">
                        {pickLang(lang, { si: 'නැත', ta: 'இல்லை', en: 'None' })}
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4">
                    <StatusIndicator status={inst.status} lang={lang} />
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                    <button
                      type="button"
                      onClick={() => setSelectedInst(inst)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                    >
                      <Landmark className="w-3 h-3 text-[#B47B09]" />
                      <span>
                        {pickLang(lang, {
                          si: '+ බැංකු ගිණුම',
                          ta: '+ வங்கிக் கணக்கு',
                          en: '+ Bank Acct',
                        })}
                      </span>
                    </button>
                    {isSuperAdmin && inst.status === 'active' && (
                      <button
                        type="button"
                        onClick={() => handleToggleStatus(inst, 'inactive')}
                        className="px-2.5 py-1 text-xs font-medium text-rose-700 border border-rose-200 rounded hover:bg-rose-50 cursor-pointer"
                      >
                        {pickLang(lang, { si: 'අක්‍රීය කරන්න', ta: 'செயலற்றதாக்கு', en: 'Deactivate' })}
                      </button>
                    )}
                    {isSuperAdmin && inst.status !== 'active' && (
                      <button
                        type="button"
                        onClick={() => handleToggleStatus(inst, 'active')}
                        className="px-2.5 py-1 text-xs font-medium text-emerald-700 border border-emerald-200 rounded hover:bg-emerald-50 cursor-pointer"
                      >
                        {pickLang(lang, { si: 'සක්‍රීය කරන්න', ta: 'செயல்படுத்து', en: 'Activate' })}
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
      )}

      {/* Add Bank Account Modal */}
      {selectedInst && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleAddBankAccount}
            className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <Building2 className="w-5 h-5 text-[#0B1F3A]" />
              <h3 className="text-base font-semibold text-[#0B1F3A]">
                {pickLang(lang, {
                  si: 'නිල බැංකු ගිණුම එක් කරන්න',
                  ta: 'உத்தியோகபூர்வ வங்கிக் கணக்கைச் சேர்',
                  en: 'Add Official Bank Account',
                })}
              </h3>
            </div>
            <p className="text-xs text-slate-600">
              {selectedInst.institutionCode} ·{' '}
              {pickLang(lang, {
                si: selectedInst.nameSi,
                ta: selectedInst.nameTa,
                en: selectedInst.nameEn,
              })}
            </p>
            <div className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Bank Name *</label>
                <input
                  required
                  value={bankForm.bankName}
                  onChange={(e) => setBankForm({ ...bankForm, bankName: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Branch *</label>
                <input
                  required
                  value={bankForm.branchName}
                  onChange={(e) => setBankForm({ ...bankForm, branchName: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Account Number *
                </label>
                <input
                  required
                  value={bankForm.accountNumber}
                  onChange={(e) => setBankForm({ ...bankForm, accountNumber: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Account Title *
                </label>
                <input
                  required
                  value={bankForm.accountTitle}
                  onChange={(e) => setBankForm({ ...bankForm, accountTitle: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSelectedInst(null)}
                className="px-4 py-2 text-xs font-medium border border-slate-300 rounded"
              >
                {t.portal.cancel}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded"
              >
                {t.portal.save}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Single-Institution Expected Reports Edit Modal */}
      {reportsEditTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveSingleReports}
            className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-5 h-5 text-[#0B1F3A]" />
              <h3 className="text-base font-semibold text-[#0B1F3A]">
                {pickLang(lang, {
                  si: 'අපේක්ෂිත වාර්තා සැකසීම',
                  ta: 'எதிர்பார்க்கப்படும் அறிக்கைகள்',
                  en: 'Configure Expected Reports',
                })}
              </h3>
            </div>
            <p className="text-xs text-slate-600">
              {reportsEditTarget.institutionCode} ·{' '}
              {pickLang(lang, {
                si: reportsEditTarget.nameSi,
                ta: reportsEditTarget.nameTa,
                en: reportsEditTarget.nameEn,
              })}
            </p>
            <div className="space-y-2">
              {REPORT_REQUIREMENT_OPTIONS.map((opt) => {
                const checked = editReportsDraft.includes(opt.key);
                return (
                  <label
                    key={opt.key}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded border text-xs cursor-pointer ${
                      checked
                        ? 'bg-sky-50 border-sky-200 text-[#0B1F3A] font-medium'
                        : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setEditReportsDraft((prev) =>
                          checked ? prev.filter((k) => k !== opt.key) : [...prev, opt.key],
                        )
                      }
                      className="w-4 h-4 accent-[#0B1F3A]"
                    />
                    <span>
                      {pickLang(lang, { si: opt.labelSi, ta: opt.labelTa, en: opt.labelEn })}
                    </span>
                  </label>
                );
              })}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReportsEditTarget(null)}
                className="px-4 py-2 text-xs font-medium border border-slate-300 rounded cursor-pointer"
              >
                {t.portal.cancel}
              </button>
              <button
                type="submit"
                disabled={savingSingleReports}
                className="px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded disabled:opacity-50 cursor-pointer"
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

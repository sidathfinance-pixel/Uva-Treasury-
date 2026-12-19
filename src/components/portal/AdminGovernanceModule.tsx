import React, { useCallback, useEffect, useState } from 'react';
import {
  BellRing,
  Check,
  Download,
  FileText,
  FileUp,
  Plus,
  ShieldAlert,
  Trash2,
  Unlock,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';
import { pickLang, translations, type Lang } from '../../i18n/translations.ts';
import type { AuthUser, FinancialYear, InstitutionRecord, PublicCircular, PublicNotice } from '../../types/upfms.ts';

interface AdminGovernanceProps {
  lang: Lang;
  user: AuthUser;
  section: 'notifications' | 'cms' | 'users' | 'audit' | 'settings';
  years: FinancialYear[];
  onRefreshYears: () => void;
}

interface ManagedUserRow {
  id: number;
  username?: string | null;
  uid?: string | null;
  email: string;
  fullName: string;
  designation: string;
  telephone?: string;
  institutionId: number | null;
  requestedInstitutionId?: number | null;
  requestedRole?: string;
  registrationNote?: string;
  approvalStatus?: string;
  hasPassword?: boolean;
  failedLoginAttempts?: number;
  lockedUntil?: string | null;
  institutionCode: string | null;
  institutionNameEn: string | null;
  institutionNameSi?: string | null;
  institutionNameTa?: string | null;
  primaryRole: string;
  customPermissions: string[];
  isActive: boolean;
  lastLoginAt: string | null;
}

interface LoginActivityRow {
  id: number;
  email: string;
  ipAddress: string;
  userAgent: string;
  status: string;
  createdAt: string;
}

interface AuditRow {
  id: number;
  userEmail: string;
  institutionNameEn: string | null;
  institutionNameSi?: string | null;
  institutionNameTa?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  previousValues: unknown;
  newValues: unknown;
  createdAt: string;
}

interface NotifRow {
  id: number;
  type: string;
  titleEn: string;
  titleSi: string;
  titleTa?: string;
  messageEn: string;
  messageSi: string;
  messageTa?: string;
  isRead: boolean;
  createdAt: string;
}

export const AdminGovernanceModule: React.FC<AdminGovernanceProps> = ({
  lang,
  user,
  section,
  years,
  onRefreshYears,
}) => {
  const t = translations[lang];
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Notifications
  const [notifs, setNotifs] = useState<NotifRow[]>([]);
  const [reminderTitle, setReminderTitle] = useState('');
  const [reminderBody, setReminderBody] = useState('');

  // CMS
  const [circulars, setCirculars] = useState<PublicCircular[]>([]);
  const [notices, setNotices] = useState<PublicNotice[]>([]);
  const [newCircular, setNewCircular] = useState({
    circularNumber: '',
    titleEn: '',
    titleSi: '',
    titleTa: '',
    summaryEn: '',
    summarySi: '',
    summaryTa: '',
    category: 'Financial',
    documentId: null as number | null,
    documentFilename: '',
  });
  const [uploadingCircularPdf, setUploadingCircularPdf] = useState(false);
  const [updatingCircularId, setUpdatingCircularId] = useState<number | null>(null);
  const [newNotice, setNewNotice] = useState({
    titleEn: '',
    titleSi: '',
    titleTa: '',
    bodyEn: '',
    bodySi: '',
    bodyTa: '',
    priority: 'normal',
  });

  // Users & Permissions
  const [managedUsers, setManagedUsers] = useState<ManagedUserRow[]>([]);
  const [recentLogins, setRecentLogins] = useState<LoginActivityRow[]>([]);
  const [reviewDrafts, setReviewDrafts] = useState<
    Record<number, { role: string; institutionId: string }>
  >({});
  const [institutions, setInstitutions] = useState<InstitutionRecord[]>([]);
  const [permissionsList, setPermissionsList] = useState<
    Array<{ code: string; nameEn: string; nameSi: string; nameTa?: string }>
  >([]);
  const [newUser, setNewUser] = useState({
    email: '',
    username: '',
    password: '',
    fullName: '',
    designation: '',
    primaryRole: 'institution_user',
    institutionId: '',
    customPermissions: [] as string[],
  });

  // Audit Logs
  const [auditRows, setAuditRows] = useState<AuditRow[]>([]);

  // Settings & Financial Years
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [newYearCode, setNewYearCode] = useState('');

  const loadSectionData = useCallback(async () => {
    setError('');
    try {
      if (section === 'notifications') {
        const res = await authFetch('/api/notifications');
        if (res.ok) setNotifs((await res.json()).notifications || []);
      } else if (section === 'cms') {
        const res = await authFetch('/api/cms');
        if (res.ok) {
          const j = await res.json();
          setCirculars(j.circulars || []);
          setNotices(j.notices || []);
        }
      } else if (section === 'users') {
        const [uRes, iRes] = await Promise.all([
          authFetch('/api/auth/users'),
          authFetch('/api/institutions'),
        ]);
        if (uRes.ok) {
          const j = await uRes.json();
          const uList: ManagedUserRow[] = j.users || [];
          setManagedUsers(uList);
          setPermissionsList(j.permissions || []);
          setRecentLogins(j.recentLogins || []);
          setReviewDrafts((prev) => {
            const next = { ...prev };
            for (const row of uList) {
              if (!next[row.id]) {
                next[row.id] = {
                  role:
                    row.requestedRole === 'financial_officer'
                      ? 'financial_officer'
                      : 'institution_user',
                  institutionId: row.requestedInstitutionId
                    ? String(row.requestedInstitutionId)
                    : '',
                };
              }
            }
            return next;
          });
        }
        if (iRes.ok) {
          setInstitutions((await iRes.json()).institutions || []);
        }
      } else if (section === 'audit') {
        const res = await authFetch('/api/audit-logs');
        if (res.ok) setAuditRows((await res.json()).auditLogs || []);
      } else if (section === 'settings') {
        const res = await authFetch('/api/settings');
        if (res.ok) {
          const rows: Array<{ settingKey: string; settingValue: string }> =
            (await res.json()).settings || [];
          setSettings(Object.fromEntries(rows.map((r) => [r.settingKey, r.settingValue])));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load data');
    }
  }, [section]);

  useEffect(() => {
    void loadSectionData();
  }, [loadSectionData]);

  async function markNotifRead(id: number) {
    await authFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
    await loadSectionData();
  }

  async function sendBroadcastReminder(e: React.FormEvent) {
    e.preventDefault();
    setMessage('');
    const res = await authFetch('/api/notifications/remind', {
      method: 'POST',
      body: JSON.stringify({
        titleEn: reminderTitle,
        titleSi: reminderTitle,
        titleTa: reminderTitle,
        messageEn: reminderBody,
        messageSi: reminderBody,
        messageTa: reminderBody,
      }),
    });
    if (res.ok) {
      setReminderTitle('');
      setReminderBody('');
      setMessage(
        pickLang(lang, {
          si: 'සක්‍රිය ආයතන සියල්ලටම නිල සිහිකැඳවීම යවන ලදී.',
          ta: 'அனைத்து செயற்படும் நிறுவனங்களுக்கும் நினைவூட்டல் அனுப்பப்பட்டது.',
          en: 'Broadcast reminder sent to all active institutions.',
        }),
      );
      await loadSectionData();
    }
  }

  async function handleUploadNewCircularPdf(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setUploadingCircularPdf(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('moduleType', 'cms_circular');
      fd.append('isPublic', 'true');
      const res = await authFetch('/api/documents/upload', { method: 'POST', body: fd });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'PDF upload failed');
      setNewCircular((prev) => ({
        ...prev,
        documentId: json.document.id,
        documentFilename: json.document.originalFilename,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF upload failed');
    } finally {
      setUploadingCircularPdf(false);
    }
  }

  async function handleAttachCircularPdf(
    circularId: number,
    e: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setMessage('');
    setUpdatingCircularId(circularId);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('moduleType', 'cms_circular');
      fd.append('isPublic', 'true');
      const upRes = await authFetch('/api/documents/upload', { method: 'POST', body: fd });
      const upJson = await upRes.json();
      if (!upRes.ok) throw new Error(upJson.error || 'PDF upload failed');

      const patchRes = await authFetch(`/api/cms/circulars/${circularId}`, {
        method: 'PATCH',
        body: JSON.stringify({ documentId: upJson.document.id }),
      });
      const patchJson = await patchRes.json();
      if (!patchRes.ok) throw new Error(patchJson.error || 'Failed to link PDF to circular');

      setMessage(
        pickLang(lang, {
          si: 'චක්‍රලේඛයට PDF ගොනුව සාර්ථකව සම්බන්ධ කරන ලදී.',
          ta: 'சுற்றறிக்கைக்கு PDF கோப்பு வெற்றிகரமாக இணைக்கப்பட்டது.',
          en: 'PDF attached to circular successfully.',
        }),
      );
      await loadSectionData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to attach PDF');
    } finally {
      setUpdatingCircularId(null);
    }
  }

  async function handlePublishCircular(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const res = await authFetch('/api/cms/circulars', {
      method: 'POST',
      body: JSON.stringify(newCircular),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || 'Failed to publish circular');
      return;
    }
    setNewCircular({
      circularNumber: '',
      titleEn: '',
      titleSi: '',
      titleTa: '',
      summaryEn: '',
      summarySi: '',
      summaryTa: '',
      category: 'Financial',
      documentId: null,
      documentFilename: '',
    });
    setMessage(
      pickLang(lang, {
        si: 'චක්‍රලේඛය මහජන වෙබ් අඩවියේ ප්‍රකාශයට පත් කරන ලදී.',
        ta: 'சுற்றறிக்கை பொது இணையதளத்தில் வெளியிடப்பட்டது.',
        en: 'Circular published to Public Website.',
      }),
    );
    await loadSectionData();
  }

  async function handlePublishNotice(e: React.FormEvent) {
    e.preventDefault();
    const res = await authFetch('/api/cms/notices', {
      method: 'POST',
      body: JSON.stringify(newNotice),
    });
    if (res.ok) {
      setNewNotice({
        titleEn: '',
        titleSi: '',
        titleTa: '',
        bodyEn: '',
        bodySi: '',
        bodyTa: '',
        priority: 'normal',
      });
      setMessage(
        pickLang(lang, {
          si: 'දැන්වීම මහජන වෙබ් අඩවියේ ප්‍රකාශයට පත් කරන ලදී.',
          ta: 'அறிவித்தல் பொது இணையதளத்தில் வெளியிடப்பட்டது.',
          en: 'Notice published to Public Website.',
        }),
      );
      await loadSectionData();
    }
  }

  async function handleDeleteCms(type: 'circulars' | 'notices', id: number) {
    await authFetch(`/api/cms/${type}/${id}`, { method: 'DELETE' });
    await loadSectionData();
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    const res = await authFetch('/api/auth/users', {
      method: 'POST',
      body: JSON.stringify({
        ...newUser,
        institutionId:
          newUser.primaryRole === 'institution_user' && newUser.institutionId
            ? Number(newUser.institutionId)
            : null,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || 'Failed to add user');
      return;
    }
    setNewUser({
      email: '',
      username: '',
      password: '',
      fullName: '',
      designation: '',
      primaryRole: 'institution_user',
      institutionId: '',
      customPermissions: [],
    });
    setMessage('User account created and approved. They can now sign in with Google or Username/Password.');
    await loadSectionData();
  }

  async function handleReviewPendingUser(u: ManagedUserRow, decision: 'approve' | 'reject') {
    setError('');
    setMessage('');
    const draft = reviewDrafts[u.id] || {
      role: u.requestedRole === 'financial_officer' ? 'financial_officer' : 'institution_user',
      institutionId: u.requestedInstitutionId ? String(u.requestedInstitutionId) : '',
    };
    const res = await authFetch(`/api/auth/users/${u.id}/review`, {
      method: 'POST',
      body: JSON.stringify({
        decision,
        primaryRole: draft.role,
        institutionId:
          draft.role === 'institution_user' && draft.institutionId
            ? Number(draft.institutionId)
            : null,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(json.error || 'Failed to review registration request.');
      return;
    }
    setMessage(
      decision === 'approve'
        ? pickLang(lang, {
            si: `${u.fullName || u.email} ගිණුම අනුමත කර "${draft.role}" ගණය පවරන ලදී.`,
            ta: `${u.fullName || u.email} கணக்கு அங்கீகரிக்கப்பட்டது.`,
            en: `Approved ${u.fullName || u.email} and assigned role ${draft.role}.`,
          })
        : pickLang(lang, {
            si: `${u.fullName || u.email} ප්‍රවේශ ඉල්ලීම ප්‍රතික්ෂේප කරන ලදී.`,
            ta: `${u.fullName || u.email} அணுகல் கோரிக்கை நிராகரிக்கப்பட்டது.`,
            en: `Declined access request for ${u.fullName || u.email}.`,
          }),
    );
    await loadSectionData();
  }

  async function handleUnlockUser(u: ManagedUserRow) {
    const res = await authFetch(`/api/auth/users/${u.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ unlockAccount: true }),
    });
    if (res.ok) {
      setMessage(`Reset failed attempts & unlocked ${u.email}.`);
      await loadSectionData();
    }
  }

  async function handleUpdateUserRole(
    u: ManagedUserRow,
    primaryRole: string,
    institutionId: number | null,
    isActive: boolean,
  ) {
    const res = await authFetch(`/api/auth/users/${u.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ primaryRole, institutionId, isActive }),
    });
    if (res.ok) {
      setMessage(`Updated role/status for ${u.email}.`);
      await loadSectionData();
    }
  }

  async function handleCreateYear(e: React.FormEvent) {
    e.preventDefault();
    if (!newYearCode.trim()) return;
    const res = await authFetch('/api/financial-years', {
      method: 'POST',
      body: JSON.stringify({ yearCode: newYearCode.trim() }),
    });
    if (res.ok) {
      setNewYearCode('');
      onRefreshYears();
      setMessage('Financial year added.');
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    const res = await authFetch('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ settings }),
    });
    if (res.ok) setMessage('System settings updated.');
  }

  return (
    <div className="space-y-6">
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

      {/* NOTIFICATIONS SECTION */}
      {section === 'notifications' && (
        <div className="space-y-6">
          <h1 className="text-xl font-semibold text-[#0B1F3A]">{t.portal.notifications}</h1>
          {user.primaryRole !== 'institution_user' && (
            <form
              onSubmit={sendBroadcastReminder}
              className="bg-white border border-slate-200 rounded-lg p-5 space-y-3"
            >
              <div className="text-sm font-semibold text-[#0B1F3A] flex items-center gap-2">
                <BellRing className="w-4 h-4 text-[#B47B09]" />
                <span>
                  {pickLang(lang, {
                    si: 'සියලුම ආයතන වෙත නිල සිහිකැඳවීමක් යවන්න',
                    ta: 'அனைத்து செயற்படும் நிறுவனங்களுக்கும் காலக்கெடு நினைவூட்டல் அனுப்பு',
                    en: 'Broadcast Deadline Reminder to All Active Institutions',
                  })}
                </span>
              </div>
              <div className="grid sm:grid-cols-2 gap-3 text-sm">
                <input
                  required
                  placeholder={pickLang(lang, {
                    si: 'සිහිකැඳවීමේ මාතෘකාව',
                    ta: 'நினைவூட்டல் தலைப்பு',
                    en: 'Reminder Title',
                  })}
                  value={reminderTitle}
                  onChange={(e) => setReminderTitle(e.target.value)}
                  className="px-3 py-2 border border-slate-300 rounded"
                />
                <input
                  required
                  placeholder={pickLang(lang, {
                    si: 'පණිවිඩය / උපදෙස්',
                    ta: 'செய்தி / அறிவுறுத்தல்கள்',
                    en: 'Message / Instructions',
                  })}
                  value={reminderBody}
                  onChange={(e) => setReminderBody(e.target.value)}
                  className="px-3 py-2 border border-slate-300 rounded"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded"
              >
                {pickLang(lang, {
                  si: 'පොදු සිහිකැඳවීම යවන්න',
                  ta: 'நினைவூட்டலை அனுப்பு',
                  en: 'Send Broadcast Reminder',
                })}
              </button>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
            {notifs.length === 0 ? (
              <div className="p-6 text-sm text-slate-500">{t.portal.noRecords}</div>
            ) : (
              notifs.map((n) => (
                <div
                  key={n.id}
                  className={`p-4 flex items-start justify-between gap-4 ${
                    n.isRead ? 'bg-white' : 'bg-amber-50/40'
                  }`}
                >
                  <div>
                    <div className="text-sm font-semibold text-[#0B1F3A]">
                      {pickLang(lang, { si: n.titleSi, ta: n.titleTa, en: n.titleEn })}
                    </div>
                    <p className="text-xs text-slate-600 mt-1">
                      {pickLang(lang, { si: n.messageSi, ta: n.messageTa, en: n.messageEn })}
                    </p>
                    <div className="text-[11px] text-slate-400 font-mono-num mt-1">
                      {new Date(n.createdAt).toLocaleString()}
                    </div>
                  </div>
                  {!n.isRead && (
                    <button
                      type="button"
                      onClick={() => markNotifRead(n.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-slate-300 rounded hover:bg-slate-50 shrink-0"
                    >
                      <Check className="w-3 h-3" />
                      <span>{pickLang(lang, { si: 'කියවූවා', ta: 'வாசிக்கப்பட்டது', en: 'Read' })}</span>
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* CMS SECTION */}
      {section === 'cms' && (
        <div className="space-y-6">
          <h1 className="text-xl font-semibold text-[#0B1F3A]">{t.portal.cms}</h1>
          <div className="grid lg:grid-cols-2 gap-6">
            <form
              onSubmit={handlePublishCircular}
              className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-sm"
            >
              <h2 className="text-base font-semibold text-[#0B1F3A]">
                {pickLang(lang, {
                  si: 'නිල චක්‍රලේඛයක් පළ කරන්න',
                  ta: 'உத்தியோகபூர்வ சுற்றறிக்கையை வெளியிடு',
                  en: 'Publish Official Circular',
                })}
              </h2>
              <div className="grid grid-cols-2 gap-3">
                <input
                  required
                  placeholder="Circular No. (e.g. UPFMS/2026/15)"
                  value={newCircular.circularNumber}
                  onChange={(e) =>
                    setNewCircular({ ...newCircular, circularNumber: e.target.value })
                  }
                  className="px-3 py-2 border border-slate-300 rounded font-mono-num"
                />
                <input
                  required
                  placeholder="Category"
                  value={newCircular.category}
                  onChange={(e) => setNewCircular({ ...newCircular, category: e.target.value })}
                  className="px-3 py-2 border border-slate-300 rounded"
                />
              </div>
              <input
                required
                placeholder="Title (English)"
                value={newCircular.titleEn}
                onChange={(e) => setNewCircular({ ...newCircular, titleEn: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
              <input
                required
                placeholder="Title (Sinhala)"
                value={newCircular.titleSi}
                onChange={(e) => setNewCircular({ ...newCircular, titleSi: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
              <input
                required
                placeholder="Title (Tamil)"
                value={newCircular.titleTa}
                onChange={(e) => setNewCircular({ ...newCircular, titleTa: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
              <textarea
                required
                rows={2}
                placeholder="Summary (English)"
                value={newCircular.summaryEn}
                onChange={(e) => setNewCircular({ ...newCircular, summaryEn: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
              <textarea
                required
                rows={2}
                placeholder="Summary (Sinhala)"
                value={newCircular.summarySi}
                onChange={(e) => setNewCircular({ ...newCircular, summarySi: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
              <textarea
                required
                rows={2}
                placeholder="Summary (Tamil)"
                value={newCircular.summaryTa}
                onChange={(e) => setNewCircular({ ...newCircular, summaryTa: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-slate-50 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer">
                  <FileUp className="w-4 h-4 text-[#0B1F3A]" />
                  <span>
                    {uploadingCircularPdf
                      ? pickLang(lang, { si: 'PDF උඩුගත වෙමින්...', ta: 'PDF பதிவேற்றுகிறது...', en: 'Uploading PDF...' })
                      : newCircular.documentFilename ||
                        pickLang(lang, {
                          si: 'චක්‍රලේඛ PDF ගොනුව එක් කරන්න (විකල්ප)',
                          ta: 'சுற்றறிக்கை PDF கோப்பை இணைக்கவும்',
                          en: 'Attach Circular PDF (Optional)',
                        })}
                  </span>
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    onChange={handleUploadNewCircularPdf}
                    className="hidden"
                  />
                </label>
                {newCircular.documentId && (
                  <button
                    type="button"
                    onClick={() =>
                      setNewCircular((prev) => ({
                        ...prev,
                        documentId: null,
                        documentFilename: '',
                      }))
                    }
                    className="text-xs text-rose-600 hover:underline cursor-pointer"
                  >
                    {pickLang(lang, { si: 'PDF ඉවත් කරන්න', ta: 'PDF நீக்கு', en: 'Clear PDF' })}
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={uploadingCircularPdf}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer disabled:opacity-60"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>
                  {pickLang(lang, {
                    si: 'චක්‍රලේඛය පළ කරන්න',
                    ta: 'சுற்றறிக்கையை வெளியிடு',
                    en: 'Publish Circular',
                  })}
                </span>
              </button>
            </form>

            <form
              onSubmit={handlePublishNotice}
              className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-sm"
            >
              <h2 className="text-base font-semibold text-[#0B1F3A]">
                {pickLang(lang, {
                  si: 'මහජන දැන්වීමක් පළ කරන්න',
                  ta: 'பொது அறிவித்தலை வெளியிடு',
                  en: 'Publish Public Notice',
                })}
              </h2>
              <select
                value={newNotice.priority}
                onChange={(e) => setNewNotice({ ...newNotice, priority: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                <option value="normal">
                  {pickLang(lang, { si: 'සාමාන්‍ය ප්‍රමුඛතාව', ta: 'சாதாரண முன்னுரிமை', en: 'Normal Priority' })}
                </option>
                <option value="urgent">
                  {pickLang(lang, { si: 'හදිසි දැන්වීම', ta: 'அவசர அறிவித்தல்', en: 'Urgent Notice' })}
                </option>
              </select>
              <input
                required
                placeholder="Title (English)"
                value={newNotice.titleEn}
                onChange={(e) => setNewNotice({ ...newNotice, titleEn: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
              <input
                required
                placeholder="Title (Sinhala)"
                value={newNotice.titleSi}
                onChange={(e) => setNewNotice({ ...newNotice, titleSi: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
              <input
                required
                placeholder="Title (Tamil)"
                value={newNotice.titleTa}
                onChange={(e) => setNewNotice({ ...newNotice, titleTa: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
              <textarea
                required
                rows={2}
                placeholder="Body (English)"
                value={newNotice.bodyEn}
                onChange={(e) => setNewNotice({ ...newNotice, bodyEn: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
              <textarea
                required
                rows={2}
                placeholder="Body (Sinhala)"
                value={newNotice.bodySi}
                onChange={(e) => setNewNotice({ ...newNotice, bodySi: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
              <textarea
                required
                rows={2}
                placeholder="Body (Tamil)"
                value={newNotice.bodyTa}
                onChange={(e) => setNewNotice({ ...newNotice, bodyTa: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>
                  {pickLang(lang, {
                    si: 'දැන්වීම පළ කරන්න',
                    ta: 'அறிவித்தலை வெளியிடு',
                    en: 'Publish Notice',
                  })}
                </span>
              </button>
            </form>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-semibold text-[#0B1F3A]">
              {pickLang(lang, {
                si: `පළ කළ චක්‍රලේඛ (${circulars.length}) සහ දැන්වීම් (${notices.length})`,
                ta: `வெளியிடப்பட்ட சுற்றறிக்கைகள் (${circulars.length}) & அறிவித்தல்கள் (${notices.length})`,
                en: `Published Circulars (${circulars.length}) & Notices (${notices.length})`,
              })}
            </h3>
            <div className="divide-y divide-slate-200 text-xs">
              {circulars.map((c) => (
                <div key={`c-${c.id}`} className="py-2.5 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-num font-semibold">{c.circularNumber}</span> ·{' '}
                    <span>{pickLang(lang, { si: c.titleSi, ta: c.titleTa, en: c.titleEn })}</span>
                    {c.documentId && (
                      <a
                        href={`/api/public/circulars/${c.id}/download`}
                        download={c.documentFilename || `${c.circularNumber}.pdf`}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-medium hover:bg-emerald-100"
                      >
                        <FileText className="w-3 h-3" />
                        <span>{c.documentFilename || 'PDF'}</span>
                        <Download className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    {user.primaryRole === 'super_admin' && (
                      <label className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded bg-white text-slate-700 hover:bg-slate-50 cursor-pointer">
                        <FileUp className="w-3 h-3 text-[#0B1F3A]" />
                        <span>
                          {updatingCircularId === c.id
                            ? pickLang(lang, { si: 'උඩුගත වෙමින්...', ta: 'ஏற்றுகிறது...', en: 'Uploading...' })
                            : c.documentId
                            ? pickLang(lang, { si: 'PDF මාරු කරන්න', ta: 'PDF மாற்று', en: 'Replace PDF' })
                            : pickLang(lang, { si: 'PDF එක් කරන්න', ta: 'PDF சேர்', en: 'Attach PDF' })}
                        </span>
                        <input
                          type="file"
                          accept=".pdf,application/pdf"
                          onChange={(e) => handleAttachCircularPdf(c.id, e)}
                          className="hidden"
                        />
                      </label>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteCms('circulars', c.id)}
                      className="text-rose-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />{' '}
                      {pickLang(lang, { si: 'ඉවත් කරන්න', ta: 'நீக்கு', en: 'Remove' })}
                    </button>
                  </div>
                </div>
              ))}
              {notices.map((n) => (
                <div key={`n-${n.id}`} className="py-2.5 flex items-center justify-between gap-4">
                  <div>
                    <span className="font-semibold text-[#B47B09]">[Notice]</span>{' '}
                    <span>{pickLang(lang, { si: n.titleSi, ta: n.titleTa, en: n.titleEn })}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteCms('notices', n.id)}
                    className="text-rose-600 hover:underline inline-flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />{' '}
                    {pickLang(lang, { si: 'ඉවත් කරන්න', ta: 'நீக்கு', en: 'Remove' })}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* USERS & PERMISSIONS SECTION */}
      {section === 'users' && (
        <div className="space-y-6">
          <h1 className="text-xl font-semibold text-[#0B1F3A]">{t.portal.users}</h1>

          {/* Pending Registration & Access Requests Panel */}
          {managedUsers.some((u) => u.approvalStatus === 'pending' || u.primaryRole === 'pending') && (
            <div className="bg-amber-50 border border-amber-300 rounded-lg p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-amber-950">
                  <ShieldAlert className="w-4 h-4 text-amber-700" />
                  <span>
                    {pickLang(lang, {
                      si: 'අනුමැතිය බලාපොරොත්තු වන නව පරිශීලක ඉල්ලීම් (Super Admin Review)',
                      ta: 'ஒப்புதலுக்காகக் காத்திருக்கும் புதிய பயனர் கோரிக்கைகள்',
                      en: 'Pending User Registration & Role Assignment Requests',
                    })}
                  </span>
                </div>
                <span className="font-mono-num text-xs font-bold px-2 py-0.5 rounded bg-amber-200 text-amber-950">
                  {
                    managedUsers.filter(
                      (u) => u.approvalStatus === 'pending' || u.primaryRole === 'pending',
                    ).length
                  }
                </span>
              </div>

              <div className="space-y-3">
                {managedUsers
                  .filter((u) => u.approvalStatus === 'pending' || u.primaryRole === 'pending')
                  .map((u) => {
                    const draft = reviewDrafts[u.id] || {
                      role: u.requestedRole === 'financial_officer' ? 'financial_officer' : 'institution_user',
                      institutionId: u.requestedInstitutionId ? String(u.requestedInstitutionId) : '',
                    };
                    const reqInst = u.requestedInstitutionId
                      ? institutions.find((i) => i.id === u.requestedInstitutionId)
                      : null;

                    return (
                      <div
                        key={`pending-${u.id}`}
                        className="bg-white border border-amber-200 rounded-md p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="font-semibold text-sm text-[#0B1F3A] flex flex-wrap items-center gap-2">
                            <span>{u.fullName || u.email}</span>
                            {u.username && (
                              <span className="font-mono-num text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                                @{u.username}
                              </span>
                            )}
                            <span
                              className={`text-[11px] px-1.5 py-0.5 rounded font-medium ${
                                u.approvalStatus === 'rejected'
                                  ? 'bg-rose-100 text-rose-800'
                                  : 'bg-amber-100 text-amber-900'
                              }`}
                            >
                              {u.approvalStatus === 'rejected' ? 'Declined' : 'Pending Review'}
                            </span>
                          </div>
                          <div className="text-slate-600 font-mono-num">
                            {u.email}
                            {u.designation ? ` · ${u.designation}` : ''}
                            {u.telephone ? ` · ${u.telephone}` : ''}
                          </div>
                          <div className="text-slate-600">
                            Requested Role: <strong>{u.requestedRole || 'institution_user'}</strong>
                            {reqInst && (
                              <>
                                {' · '}Requested Office:{' '}
                                <strong>
                                  {reqInst.institutionCode} -{' '}
                                  {pickLang(lang, {
                                    si: reqInst.nameSi,
                                    ta: reqInst.nameTa,
                                    en: reqInst.nameEn,
                                  })}
                                </strong>
                              </>
                            )}
                          </div>
                          {u.registrationNote && (
                            <div className="text-slate-500 italic">Note: {u.registrationNote}</div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <select
                            value={draft.role}
                            onChange={(e) =>
                              setReviewDrafts((prev) => ({
                                ...prev,
                                [u.id]: { ...draft, role: e.target.value },
                              }))
                            }
                            className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                          >
                            <option value="institution_user">Institution User</option>
                            <option value="financial_officer">Financial Officer</option>
                            <option value="super_admin">Super Admin</option>
                          </select>

                          {draft.role === 'institution_user' && (
                            <select
                              value={draft.institutionId}
                              onChange={(e) =>
                                setReviewDrafts((prev) => ({
                                  ...prev,
                                  [u.id]: { ...draft, institutionId: e.target.value },
                                }))
                              }
                              className="px-2.5 py-1.5 border border-slate-300 rounded bg-white max-w-[220px]"
                            >
                              <option value="">-- Assign Institution --</option>
                              {institutions.map((i) => (
                                <option key={i.id} value={i.id}>
                                  {i.institutionCode} -{' '}
                                  {pickLang(lang, { si: i.nameSi, ta: i.nameTa, en: i.nameEn })}
                                </option>
                              ))}
                            </select>
                          )}

                          <button
                            type="button"
                            onClick={() => handleReviewPendingUser(u, 'approve')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>
                              {pickLang(lang, { si: 'අනුමත කරන්න', ta: 'அங்கீகரி', en: 'Approve' })}
                            </span>
                          </button>

                          {u.approvalStatus !== 'rejected' && (
                            <button
                              type="button"
                              onClick={() => handleReviewPendingUser(u, 'reject')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold rounded cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>
                                {pickLang(lang, { si: 'ප්‍රතික්ෂේප', ta: 'நிராகரி', en: 'Decline' })}
                              </span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          <form
            onSubmit={handleCreateUser}
            className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-sm"
          >
            <div className="flex items-center gap-2 font-semibold text-[#0B1F3A]">
              <UserPlus className="w-4 h-4 text-[#B47B09]" />
              <span>
                {pickLang(lang, {
                  si: 'නව පරිශීලක ගිණුමක් සාදන්න (Google හෝ Username/Password)',
                  ta: 'புதிய பயனர் கணக்கை உருவாக்கு (Google / Username)',
                  en: 'Provision Authorized User Account (Google & Optional Username/Password)',
                })}
              </span>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <input
                required
                type="email"
                placeholder="Official Email *"
                value={newUser.email}
                onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                className="px-3 py-2 border border-slate-300 rounded"
              />
              <input
                required
                placeholder="Full Name *"
                value={newUser.fullName}
                onChange={(e) => setNewUser({ ...newUser, fullName: e.target.value })}
                className="px-3 py-2 border border-slate-300 rounded"
              />
              <input
                placeholder="Username (Optional, 3-32 chars)"
                value={newUser.username}
                onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
                className="px-3 py-2 border border-slate-300 rounded"
              />
              <input
                type="password"
                minLength={8}
                placeholder="Initial Password (Optional, min 8 chars)"
                value={newUser.password}
                onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                className="px-3 py-2 border border-slate-300 rounded"
              />
              <select
                value={newUser.primaryRole}
                onChange={(e) => setNewUser({ ...newUser, primaryRole: e.target.value })}
                className="px-3 py-2 border border-slate-300 rounded bg-white"
              >
                <option value="institution_user">Institution User</option>
                <option value="financial_officer">Financial Management Officer</option>
                <option value="super_admin">Super Administrator</option>
              </select>
              {newUser.primaryRole === 'institution_user' && (
                <select
                  required
                  value={newUser.institutionId}
                  onChange={(e) => setNewUser({ ...newUser, institutionId: e.target.value })}
                  className="px-3 py-2 border border-slate-300 rounded bg-white"
                >
                  <option value="">
                    {pickLang(lang, {
                      si: '-- ආයතනය තෝරන්න --',
                      ta: '-- நிறுவனத்தைத் தெரிவு செய்க --',
                      en: '-- Assign Institution --',
                    })}
                  </option>
                  {institutions.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.institutionCode} - {pickLang(lang, { si: i.nameSi, ta: i.nameTa, en: i.nameEn })}
                    </option>
                  ))}
                </select>
              )}
            </div>
            {newUser.primaryRole === 'financial_officer' && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                <div className="text-xs font-semibold text-slate-700 mb-2">
                  Configurable Officer Permissions (leave unchecked for full FMO set):
                </div>
                <div className="grid sm:grid-cols-3 gap-2 text-xs">
                  {permissionsList
                    .filter((p) => !['manage_users', 'manage_institutions', 'submit_institutional_data'].includes(p.code))
                    .map((p) => (
                      <label key={p.code} className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={newUser.customPermissions.includes(p.code)}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...newUser.customPermissions, p.code]
                              : newUser.customPermissions.filter((x) => x !== p.code);
                            setNewUser({ ...newUser, customPermissions: next });
                          }}
                        />
                        <span>{pickLang(lang, { si: p.nameSi, ta: p.nameTa, en: p.nameEn })}</span>
                      </label>
                    ))}
                </div>
              </div>
            )}
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded cursor-pointer"
            >
              Create User Account
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-4">User & Auth</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Assigned Institution</th>
                  <th className="py-3 px-4">Status & Security</th>
                  <th className="py-3 px-4">Last Login</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {managedUsers.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">
                        {u.fullName || u.email}{' '}
                        {u.username && (
                          <span className="font-mono-num text-[11px] font-normal text-slate-500">
                            (@{u.username})
                          </span>
                        )}
                      </div>
                      <div className="text-slate-500 font-mono-num">{u.email}</div>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {u.hasPassword && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                            Password
                          </span>
                        )}
                        {u.uid && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-50 text-sky-700">
                            Google
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <select
                        value={u.primaryRole}
                        onChange={(e) =>
                          handleUpdateUserRole(u, e.target.value, u.institutionId, u.isActive)
                        }
                        className="px-2 py-1 border border-slate-300 rounded bg-white"
                      >
                        <option value="super_admin">Super Admin</option>
                        <option value="financial_officer">Financial Officer</option>
                        <option value="institution_user">Institution User</option>
                        <option value="pending">Pending</option>
                      </select>
                    </td>
                    <td className="py-3 px-4">
                      {u.primaryRole === 'institution_user' ? (
                        <select
                          value={u.institutionId || ''}
                          onChange={(e) =>
                            handleUpdateUserRole(
                              u,
                              u.primaryRole,
                              e.target.value ? Number(e.target.value) : null,
                              u.isActive,
                            )
                          }
                          className="px-2 py-1 border border-slate-300 rounded bg-white max-w-[220px]"
                        >
                          <option value="">-- Select --</option>
                          {institutions.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.institutionCode} - {pickLang(lang, { si: i.nameSi, ta: i.nameTa, en: i.nameEn })}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-slate-400">Provincial Scope</span>
                      )}
                    </td>
                    <td className="py-3 px-4 space-y-1">
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateUserRole(u, u.primaryRole, u.institutionId, !u.isActive)
                        }
                        className={`px-2 py-1 rounded font-semibold cursor-pointer ${
                          u.isActive
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {u.isActive ? 'Active' : 'Disabled'}
                      </button>
                      {((u.failedLoginAttempts ?? 0) > 0 || u.lockedUntil) && (
                        <div>
                          <button
                            type="button"
                            onClick={() => handleUnlockUser(u)}
                            className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 cursor-pointer"
                          >
                            <Unlock className="w-3 h-3" />
                            <span>Reset ({u.failedLoginAttempts ?? 0} fails)</span>
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono-num text-slate-500">
                      {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Recent Login & Suspicious Activity Monitor */}
          {recentLogins.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <h2 className="text-sm font-semibold text-[#0B1F3A]">
                {pickLang(lang, {
                  si: 'මෑත පිවිසුම් සහ සැක කටයුතු ආරක්ෂක සිදුවීම්',
                  ta: 'சமீபத்திய உள்நுழைவு & சந்தேகத்திற்கிடமான பாதுகாப்பு நிகழ்வுகள்',
                  en: 'Recent Login & Suspicious Security Challenge Activity',
                })}
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2 px-3">Timestamp</th>
                      <th className="py-2 px-3">Account</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3">IP Address</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {recentLogins.slice(0, 15).map((l) => (
                      <tr key={l.id}>
                        <td className="py-2 px-3 font-mono-num text-slate-500 whitespace-nowrap">
                          {new Date(l.createdAt).toLocaleString()}
                        </td>
                        <td className="py-2 px-3 font-mono-num text-slate-800">{l.email}</td>
                        <td className="py-2 px-3">
                          <span
                            className={`px-2 py-0.5 rounded font-semibold text-[11px] ${
                              l.status === 'suspicious_challenge'
                                ? 'bg-amber-100 text-amber-900'
                                : l.status === 'denied'
                                ? 'bg-rose-100 text-rose-800'
                                : l.status === 'step_up_verified'
                                ? 'bg-sky-100 text-sky-800'
                                : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {l.status}
                          </span>
                        </td>
                        <td className="py-2 px-3 font-mono-num text-slate-500">
                          {l.ipAddress || '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* AUDIT TRAIL SECTION */}
      {section === 'audit' && (
        <div className="space-y-4">
          <h1 className="text-xl font-semibold text-[#0B1F3A]">{t.portal.audit}</h1>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-3">Timestamp</th>
                  <th className="py-3 px-3">User</th>
                  <th className="py-3 px-3">Action</th>
                  <th className="py-3 px-3">Entity</th>
                  <th className="py-3 px-3">Changes / Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {auditRows.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 font-mono-num whitespace-nowrap text-slate-600">
                      {new Date(a.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 font-mono-num text-slate-800">{a.userEmail}</td>
                    <td className="py-2.5 px-3 font-mono-num font-semibold text-[#0B1F3A]">
                      {a.action}
                    </td>
                    <td className="py-2.5 px-3 font-mono-num text-slate-600">
                      {a.entityType} #{a.entityId}
                    </td>
                    <td className="py-2.5 px-3 font-mono-num text-[11px] text-slate-600 max-w-md truncate">
                      {JSON.stringify(a.newValues ?? a.previousValues ?? {})}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SYSTEM SETTINGS SECTION */}
      {section === 'settings' && (
        <div className="space-y-6">
          <h1 className="text-xl font-semibold text-[#0B1F3A]">{t.portal.settings}</h1>
          <div className="grid lg:grid-cols-2 gap-6">
            <form
              onSubmit={handleSaveSettings}
              className="bg-white border border-slate-200 rounded-lg p-6 space-y-4 text-sm"
            >
              <h2 className="text-base font-semibold text-[#0B1F3A]">
                {pickLang(lang, {
                  si: 'පොදු වින්‍යාසය',
                  ta: 'பொது உள்ளமைவு',
                  en: 'General Configuration',
                })}
              </h2>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Institution Name (Sinhala)
                </label>
                <input
                  value={settings['institution_name_si'] || ''}
                  onChange={(e) =>
                    setSettings({ ...settings, institution_name_si: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Institution Name (Tamil)
                </label>
                <input
                  value={settings['institution_name_ta'] || ''}
                  onChange={(e) =>
                    setSettings({ ...settings, institution_name_ta: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Institution Name (English)
                </label>
                <input
                  value={settings['institution_name_en'] || ''}
                  onChange={(e) =>
                    setSettings({ ...settings, institution_name_en: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {pickLang(lang, {
                    si: 'පෙරනිමි ද්වාර භාෂාව',
                    ta: 'இயல்புநிலை மொழி',
                    en: 'Default Portal Language',
                  })}
                </label>
                <select
                  value={settings['default_language'] || 'si'}
                  onChange={(e) =>
                    setSettings({ ...settings, default_language: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                >
                  <option value="si">Sinhala (සිංහල)</option>
                  <option value="ta">Tamil (தமிழ்)</option>
                  <option value="en">English</option>
                </select>
              </div>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded"
              >
                {t.portal.save}
              </button>
            </form>

            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4 text-sm">
              <h2 className="text-base font-semibold text-[#0B1F3A]">
                {pickLang(lang, {
                  si: 'මූල්‍ය වර්ෂ',
                  ta: 'நிதியாண்டுகள்',
                  en: 'Financial Years',
                })}
              </h2>
              <form onSubmit={handleCreateYear} className="flex gap-2">
                <input
                  required
                  placeholder="e.g. 2027"
                  value={newYearCode}
                  onChange={(e) => setNewYearCode(e.target.value)}
                  className="flex-1 px-3 py-2 border border-slate-300 rounded font-mono-num"
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded"
                >
                  {pickLang(lang, { si: 'වර්ෂය එක් කරන්න', ta: 'ஆண்டைச் சேர்', en: 'Add Year' })}
                </button>
              </form>
              <div className="divide-y divide-slate-200 text-xs">
                {years.map((y) => (
                  <div key={y.id} className="py-2.5 flex items-center justify-between">
                    <span className="font-mono-num font-semibold text-[#0B1F3A]">
                      {y.yearCode} · {pickLang(lang, { si: y.labelSi, ta: y.labelTa, en: y.labelEn })}
                    </span>
                    <span className={y.isActive ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                      {y.isActive
                        ? pickLang(lang, { si: 'සක්‍රිය', ta: 'செயற்படும்', en: 'Active' })
                        : y.isClosed
                        ? pickLang(lang, { si: 'වසා ඇත (ඓතිහාසික)', ta: 'மூடப்பட்டது (வரலாறு)', en: 'Closed (Historical)' })
                        : pickLang(lang, { si: 'විවෘත', ta: 'திறந்த', en: 'Open' })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

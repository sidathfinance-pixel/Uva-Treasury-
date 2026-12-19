import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  CheckCircle2,
  Download,
  Edit3,
  FileCheck2,
  FileUp,
  Plus,
  Printer,
  Trash2,
  XCircle,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';
import { formatLkr, fromCents, toCents, validateFr66Items } from '../../lib/financial.ts';
import { pickLang, translations, type Lang } from '../../i18n/translations.ts';
import type { AuthUser, FinancialYear, InstitutionRecord } from '../../types/upfms.ts';
import { StatusIndicator } from '../StatusBadge.tsx';

export interface VoteAllocationRow {
  id: number;
  institutionId: number;
  institutionCode: string;
  institutionNameEn: string;
  institutionNameSi: string;
  institutionNameTa?: string;
  financialYearId: number;
  yearCode: string;
  voteNumber: string;
  voteDescriptionEn: string;
  voteDescriptionSi: string;
  voteDescriptionTa?: string;
  expenditureCode: string;
  originalAllocation: string;
  additionalAllocation: string;
  revisedAllocation: string;
  amountReleased: string;
  expenditureRecorded: string;
  remainingBalance: string;
  utilizationPercent: number;
}

interface Fr66ItemRecord {
  id: number;
  direction: 'from' | 'to';
  voteAllocationId: number;
  voteNumber: string;
  expenditureCode: string;
  amount: string;
  remarks: string;
  voteDescriptionEn: string;
  voteDescriptionSi: string;
  voteDescriptionTa?: string;
  remainingBalance: string;
}

interface Fr66TransferRecord {
  id: number;
  requestNumber: string;
  institutionId: number;
  institutionCode: string;
  institutionNameEn: string;
  institutionNameSi: string;
  institutionNameTa?: string;
  financialYearId: number;
  yearCode: string;
  totalTransferAmount: string;
  transferMode: 'one_to_one' | 'one_to_many' | 'many_to_one' | 'many_to_many';
  justification: string;
  status: string;
  feasibilityComments: string;
  feasibilityCheckedAt: string | null;
  fr66DocumentId: number | null;
  fr66DocumentName: string | null;
  supportingDocumentId: number | null;
  supportingDocumentName: string | null;
  documentReference: string;
  documentsSubmittedAt: string | null;
  finalReviewComments: string;
  approvedAt: string | null;
  executedToVotes: boolean;
  createdAt: string;
  fromItems: Fr66ItemRecord[];
  toItems: Fr66ItemRecord[];
}

interface DraftLine {
  voteAllocationId: string;
  amount: string;
  remarks: string;
}

interface Fr66TransferPanelProps {
  lang: Lang;
  user: AuthUser;
  years: FinancialYear[];
  selectedYearId: number | null;
  institutions: InstitutionRecord[];
  votes: VoteAllocationRow[];
  isOfficerOrAdmin: boolean;
  onVotesUpdated: () => Promise<void>;
}

function getTransferModeLabel(mode: string, lang: Lang): string {
  switch (mode) {
    case 'one_to_many':
      return pickLang(lang, { si: '1 → බහු වැය ශීර්ෂ', ta: '1 → பல வாக்குகள்', en: '1 → Many Votes' });
    case 'many_to_one':
      return pickLang(lang, { si: 'බහු → 1 වැය ශීර්ෂයකට', ta: 'பல → 1 வாக்கு', en: 'Many → 1 Vote' });
    case 'many_to_many':
      return pickLang(lang, { si: 'බහු → බහු වැය ශීර්ෂ', ta: 'பல → பல வாக்குகள்', en: 'Many → Many Votes' });
    default:
      return pickLang(lang, { si: '1 → 1 වැය ශීර්ෂ', ta: '1 → 1 வாக்கு', en: '1 → 1 Vote' });
  }
}

export const Fr66TransferPanel: React.FC<Fr66TransferPanelProps> = ({
  lang,
  user,
  years,
  selectedYearId,
  institutions,
  votes,
  isOfficerOrAdmin,
  onVotesUpdated,
}) => {
  const t = translations[lang];
  const [transfers, setTransfers] = useState<Fr66TransferRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Create / Edit Form State
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formInstId, setFormInstId] = useState(user.institutionId ? String(user.institutionId) : '');
  const [formFyId, setFormFyId] = useState(selectedYearId ? String(selectedYearId) : '');
  const [justification, setJustification] = useState('');
  const [fromLines, setFromLines] = useState<DraftLine[]>([{ voteAllocationId: '', amount: '', remarks: '' }]);
  const [toLines, setToLines] = useState<DraftLine[]>([{ voteAllocationId: '', amount: '', remarks: '' }]);
  const [submitting, setSubmitting] = useState(false);

  // Stage 1: Accounting Officer Feasibility Modal
  const [feasibilityTarget, setFeasibilityTarget] = useState<Fr66TransferRecord | null>(null);
  const [feasibilityComments, setFeasibilityComments] = useState('');

  // Stage 2: Submit Standard FR 66 Documents Modal
  const [docsTarget, setDocsTarget] = useState<Fr66TransferRecord | null>(null);
  const [documentReference, setDocumentReference] = useState('');
  const [fr66File, setFr66File] = useState<File | null>(null);
  const [supportingFile, setSupportingFile] = useState<File | null>(null);

  // Stage 3: Final Review & Execute Modal
  const [reviewTarget, setReviewTarget] = useState<Fr66TransferRecord | null>(null);
  const [finalReviewComments, setFinalReviewComments] = useState('');

  // Printable Standard FR 66 Schedule Modal
  const [printTarget, setPrintTarget] = useState<Fr66TransferRecord | null>(null);

  useEffect(() => {
    if (selectedYearId) {
      setFormFyId(String(selectedYearId));
    } else if (years.length > 0 && !formFyId) {
      setFormFyId(String(years[0].id));
    }
  }, [selectedYearId, years, formFyId]);

  useEffect(() => {
    if (!formInstId) {
      if (user.institutionId) {
        setFormInstId(String(user.institutionId));
      } else if (institutions.length > 0) {
        setFormInstId(String(institutions[0].id));
      }
    }
  }, [user.institutionId, institutions, formInstId]);

  const loadTransfers = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (selectedYearId) params.set('financialYearId', String(selectedYearId));
      if (statusFilter !== 'all') params.set('status', statusFilter);
      const res = await authFetch(`/api/fr66-transfers?${params.toString()}`);
      if (res.ok) {
        const json = await res.json();
        setTransfers(json.transfers || []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load FR 66 transfers');
    } finally {
      setLoading(false);
    }
  }, [selectedYearId, statusFilter]);

  useEffect(() => {
    void loadTransfers();
  }, [loadTransfers]);

  // Available votes for the currently selected institution & FY in the builder
  const eligibleVotes = useMemo(() => {
    const instId = Number(formInstId);
    const fyId = Number(formFyId);
    return votes.filter(
      (v) => (!instId || v.institutionId === instId) && (!fyId || v.financialYearId === fyId),
    );
  }, [votes, formInstId, formFyId]);

  const liveValidation = useMemo(() => {
    return validateFr66Items(
      fromLines.map((l) => ({
        voteAllocationId: Number(l.voteAllocationId || 0),
        amount: l.amount || '0',
        remarks: l.remarks,
      })),
      toLines.map((l) => ({
        voteAllocationId: Number(l.voteAllocationId || 0),
        amount: l.amount || '0',
        remarks: l.remarks,
      })),
    );
  }, [fromLines, toLines]);

  const liveTotals = useMemo(() => {
    const sumSide = (lines: DraftLine[]) => {
      let cents = 0;
      for (const l of lines) {
        try {
          if (l.amount.trim()) cents += toCents(l.amount);
        } catch {
          // ignore partial input while typing
        }
      }
      return cents;
    };
    const fromCentsSum = sumSide(fromLines);
    const toCentsSum = sumSide(toLines);
    return {
      fromTotal: fromCents(fromCentsSum),
      toTotal: fromCents(toCentsSum),
      diff: fromCents(fromCentsSum - toCentsSum),
      balanced: fromCentsSum > 0 && fromCentsSum === toCentsSum,
    };
  }, [fromLines, toLines]);

  function openNewRequestForm() {
    setEditingId(null);
    setError('');
    setMessage('');
    const instId = user.institutionId
      ? String(user.institutionId)
      : institutions[0]?.id
      ? String(institutions[0].id)
      : '';
    setFormInstId(instId);
    setFormFyId(selectedYearId ? String(selectedYearId) : years[0]?.id ? String(years[0].id) : '');
    setJustification('');
    setFromLines([{ voteAllocationId: '', amount: '', remarks: '' }]);
    setToLines([{ voteAllocationId: '', amount: '', remarks: '' }]);
    setShowForm(true);
  }

  function openEditForm(req: Fr66TransferRecord) {
    setEditingId(req.id);
    setError('');
    setMessage('');
    setFormInstId(String(req.institutionId));
    setFormFyId(String(req.financialYearId));
    setJustification(req.justification);
    setFromLines(
      req.fromItems.map((it) => ({
        voteAllocationId: String(it.voteAllocationId),
        amount: it.amount,
        remarks: it.remarks || '',
      })),
    );
    setToLines(
      req.toItems.map((it) => ({
        voteAllocationId: String(it.voteAllocationId),
        amount: it.amount,
        remarks: it.remarks || '',
      })),
    );
    setShowForm(true);
  }

  async function handleSaveTransfer(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');

    if (!liveValidation.valid) {
      setError(liveValidation.error || 'Please check From and To vote lines.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        institutionId: Number(formInstId),
        financialYearId: Number(formFyId),
        justification,
        fromItems: fromLines.map((l) => ({
          voteAllocationId: Number(l.voteAllocationId),
          amount: l.amount,
          remarks: l.remarks,
        })),
        toItems: toLines.map((l) => ({
          voteAllocationId: Number(l.voteAllocationId),
          amount: l.amount,
          remarks: l.remarks,
        })),
      };

      const url = editingId ? `/api/fr66-transfers/${editingId}` : '/api/fr66-transfers';
      const method = editingId ? 'PUT' : 'POST';
      const res = await authFetch(url, {
        method,
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save FR 66 transfer request');

      setShowForm(false);
      setEditingId(null);
      setMessage(
        pickLang(lang, {
          si: 'FR 66 වැය ශීර්ෂ මාරු ඉල්ලීම ගණකාධිකාරී නිලධාරී ශක්‍යතා පරීක්ෂාව සඳහා යොමු කරන ලදී.',
          ta: 'FR 66 நிதி மாற்றக் கோரிக்கை கணக்கீட்டு உத்தியோகத்தரின் சாத்தியக்கூறு சரிபார்ப்புக்கு அனுப்பப்பட்டது.',
          en: 'FR 66 transfer request submitted for Accounting Officer feasibility check.',
        }),
      );
      await loadTransfers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save FR 66 request');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleFeasibilityDecision(decision: 'feasible' | 'not_feasible') {
    if (!feasibilityTarget) return;
    setError('');
    setSubmitting(true);
    try {
      const res = await authFetch(`/api/fr66-transfers/${feasibilityTarget.id}/feasibility`, {
        method: 'POST',
        body: JSON.stringify({ decision, feasibilityComments }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save feasibility decision');

      setFeasibilityTarget(null);
      setFeasibilityComments('');
      setMessage(
        decision === 'feasible'
          ? pickLang(lang, {
              si: 'මෙම FR 66 මාරු කිරීම සිදු කළ හැකි බව තහවුරු කරන ලදී. ආයතනයට දැන් සම්මත FR 66 ලේඛන ඉදිරිපත් කළ හැක.',
              ta: 'இந்த FR 66 மாற்றம் செய்யக்கூடியது என உறுதிப்படுத்தப்பட்டது. நிறுவனம் இப்போது நியம FR 66 ஆவணங்களைச் சமர்ப்பிக்கலாம்.',
              en: 'Marked as Feasible (Can Be Done). The office may now submit standard FR 66 documents.',
            })
          : pickLang(lang, {
              si: 'මෙම FR 66 ඉල්ලීම සංශෝධනය සඳහා ආපසු යවන ලදී.',
              ta: 'இந்த FR 66 கோரிக்கை திருத்தத்திற்காகத் திருப்பி அனுப்பப்பட்டது.',
              en: 'Marked as Not Feasible. Office notified to revise and resubmit.',
            }),
      );
      await loadTransfers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Feasibility update failed');
    } finally {
      setSubmitting(false);
    }
  }

  async function uploadPrivateDocument(file: File, institutionId: number): Promise<number> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('moduleType', 'fr66_transfer');
    formData.append('institutionId', String(institutionId));

    const res = await authFetch('/api/documents/upload', {
      method: 'POST',
      body: formData,
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Document upload failed');
    return Number(json.document.id);
  }

  async function handleSubmitFr66Documents(e: React.FormEvent) {
    e.preventDefault();
    if (!docsTarget) return;
    if (!fr66File) {
      setError(
        pickLang(lang, {
          si: 'කරුණාකර අත්සන් කළ සම්මත FR 66 ලේඛනය තෝරන්න.',
          ta: 'தயவுசெய்து கையொப்பமிடப்பட்ட நியம FR 66 ஆவணத்தைத் தேர்ந்தெடுக்கவும்.',
          en: 'Please attach the signed standard FR 66 document (PDF/XLSX/Image).',
        }),
      );
      return;
    }

    setError('');
    setSubmitting(true);
    try {
      const fr66DocumentId = await uploadPrivateDocument(fr66File, docsTarget.institutionId);
      const supportingDocumentId = supportingFile
        ? await uploadPrivateDocument(supportingFile, docsTarget.institutionId)
        : null;

      const res = await authFetch(`/api/fr66-transfers/${docsTarget.id}/submit-documents`, {
        method: 'POST',
        body: JSON.stringify({
          fr66DocumentId,
          supportingDocumentId,
          documentReference,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to submit FR 66 documents');

      setDocsTarget(null);
      setDocumentReference('');
      setFr66File(null);
      setSupportingFile(null);
      setMessage(
        pickLang(lang, {
          si: 'සම්මත FR 66 ලේඛන අවසන් අනුමැතිය සඳහා සාර්ථකව ඉදිරිපත් කරන ලදී.',
          ta: 'நியம FR 66 ஆவணங்கள் இறுதி அனுமதிக்காக வெற்றிகரமாகச் சமர்ப்பிக்கப்பட்டன.',
          en: 'Standard FR 66 documents submitted for final approval.',
        }),
      );
      await loadTransfers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Document submission failed');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleFinalReview(decision: 'approved' | 'returned_for_correction' | 'rejected') {
    if (!reviewTarget) return;
    setError('');
    setSubmitting(true);
    try {
      const res = await authFetch(`/api/fr66-transfers/${reviewTarget.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, finalReviewComments }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Final FR 66 review failed');

      setReviewTarget(null);
      setFinalReviewComments('');
      setMessage(
        decision === 'approved'
          ? pickLang(lang, {
              si: 'FR 66 මාරු කිරීම අනුමත කර සියලුම වැය ශීර්ෂ ශේෂයන් යාවත්කාලීන කරන ලදී.',
              ta: 'FR 66 மாற்றம் அங்கீகரிக்கப்பட்டு அனைத்து வாக்கு இருப்புகளும் புதுப்பிக்கப்பட்டன.',
              en: 'FR 66 transfer approved and vote balances updated.',
            })
          : pickLang(lang, {
              si: 'FR 66 අවසන් සමාලෝචන තීරණය සටහන් කරන ලදී.',
              ta: 'FR 66 இறுதி மீளாய்வு முடிவு சேமிக்கப்பட்டது.',
              en: 'FR 66 review decision recorded.',
            }),
      );
      await Promise.all([loadTransfers(), onVotesUpdated()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Final review failed');
    } finally {
      setSubmitting(false);
    }
  }

  async function downloadPrivateDoc(docId: number, fallbackName: string) {
    const res = await authFetch(`/api/documents/${docId}/download`);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fallbackName;
    a.click();
    URL.revokeObjectURL(url);
  }

  const pendingCheckCount = transfers.filter((r) => r.status === 'pending_feasibility').length;
  const readyForDocsCount = transfers.filter((r) => r.status === 'feasible').length;
  const docsSubmittedCount = transfers.filter((r) => r.status === 'documents_submitted').length;
  const approvedCount = transfers.filter((r) => r.status === 'approved').length;

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <ArrowRightLeft className="w-5 h-5 text-[#B47B09]" />
            <h2 className="text-base font-semibold text-[#0B1F3A]">
              {pickLang(lang, {
                si: 'FR 66 වැය ශීර්ෂ මාරු (Virement) ඉල්ලීම් කළමනාකරණය',
                ta: 'FR 66 வாக்குப்பண நிதி மாற்றக் (Virement) கோரிக்கைகள்',
                en: 'FR 66 Vote Transfer (Virement) Requests',
              })}
            </h2>
          </div>
          <p className="text-xs text-slate-600 mt-1 max-w-3xl">
            {pickLang(lang, {
              si: '1→බහු, බහු→1 හෝ බහු→බහු වැය ශීර්ෂ මාරු ඉල්ලීම් ඉදිරිපත් කරන්න → ගණකාධිකාරී නිලධාරී ශක්‍යතා පරීක්ෂාව (කළ හැකි/නොහැකි) → සංශෝධනය හෝ සම්මත FR 66 ලේඛන උඩුගත කර අනුමැතිය ලබාගන්න.',
              ta: '1→பல, பல→1 அல்லது பல→பல வாக்கு மாற்றங்களைக் கோருங்கள் → கணக்கீட்டு அதிகாரி சாத்தியக்கூறு சரிபார்ப்பு → திருத்தம் அல்லது நியம FR 66 ஆவணங்களைச் சமர்ப்பித்து இறுதி அனுமதி பெறுங்கள்.',
              en: 'Submit 1→Many, Many→1, or Many→Many vote transfers → Accounting Officer feasibility check (Can/Cannot be done) → Revise if needed, or upload signed standard FR 66 documents for final approval.',
            })}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/api/public/templates/TPL-FR66/download"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-300 text-slate-700 rounded hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {pickLang(lang, {
                si: 'FR 66 ආකෘතිය',
                ta: 'FR 66 படிவம்',
                en: 'FR 66 Template',
              })}
            </span>
          </a>
          <button
            type="button"
            onClick={() => (showForm ? setShowForm(false) : openNewRequestForm())}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#B47B09] text-white rounded hover:bg-[#996707] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>
              {pickLang(lang, {
                si: 'නව FR 66 ඉල්ලීමක්',
                ta: 'புதிய FR 66 கோரிக்கை',
                en: 'New FR 66 Transfer Request',
              })}
            </span>
          </button>
        </div>
      </div>

      {/* Stage Summary Metrics & Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 flex-1">
          <div className="p-2.5 bg-amber-50/70 border border-amber-200 rounded">
            <div className="text-[11px] text-amber-800">
              {pickLang(lang, { si: 'ශක්‍යතා පරීක්ෂාවට', ta: 'சரிபார்ப்பு நிலுவை', en: 'Pending Officer Check' })}
            </div>
            <div className="text-base font-bold text-amber-900 font-mono-num">{pendingCheckCount}</div>
          </div>
          <div className="p-2.5 bg-teal-50/70 border border-teal-200 rounded">
            <div className="text-[11px] text-teal-800">
              {pickLang(lang, { si: 'FR 66 ලේඛන අපේක්ෂිත', ta: 'FR 66 ஆவணம் தேவை', en: 'Cleared · Docs Due' })}
            </div>
            <div className="text-base font-bold text-teal-900 font-mono-num">{readyForDocsCount}</div>
          </div>
          <div className="p-2.5 bg-sky-50/70 border border-sky-200 rounded">
            <div className="text-[11px] text-sky-800">
              {pickLang(lang, { si: 'අවසන් අනුමැතියට', ta: 'இறுதி அனுமதிக்கு', en: 'Docs Submitted' })}
            </div>
            <div className="text-base font-bold text-sky-900 font-mono-num">{docsSubmittedCount}</div>
          </div>
          <div className="p-2.5 bg-emerald-50/70 border border-emerald-200 rounded">
            <div className="text-[11px] text-emerald-800">
              {pickLang(lang, { si: 'අනුමත / ක්‍රියාත්මක', ta: 'அங்கீகரிக்கப்பட்டவை', en: 'Approved & Executed' })}
            </div>
            <div className="text-base font-bold text-emerald-900 font-mono-num">{approvedCount}</div>
          </div>
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-xs border border-slate-300 rounded bg-white"
        >
          <option value="all">{t.portal.allStatuses}</option>
          <option value="pending_feasibility">{t.statuses.pending_feasibility}</option>
          <option value="feasible">{t.statuses.feasible}</option>
          <option value="not_feasible">{t.statuses.not_feasible}</option>
          <option value="documents_submitted">{t.statuses.documents_submitted}</option>
          <option value="approved">{t.statuses.approved}</option>
          <option value="returned_for_correction">{t.statuses.returned_for_correction}</option>
          <option value="rejected">{t.statuses.rejected}</option>
        </select>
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

      {/* Multi-Vote FR 66 Builder Form (1->N, N->1, N->M) */}
      {showForm && (
        <form
          onSubmit={handleSaveTransfer}
          className="bg-slate-50 border border-slate-300 rounded-lg p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#0B1F3A]">
              {editingId
                ? pickLang(lang, {
                    si: 'FR 66 ඉල්ලීම සංශෝධනය කර නැවත ඉදිරිපත් කිරීම',
                    ta: 'FR 66 கோரிக்கையைத் திருத்தி மீண்டும் சமர்ப்பி',
                    en: 'Modify & Resubmit FR 66 Transfer Request',
                  })
                : pickLang(lang, {
                    si: 'නව FR 66 වැය ශීර්ෂ මාරු ඉල්ලීම (1→බහු / බහු→1 / බහු→බහු)',
                    ta: 'புதிய FR 66 நிதி மாற்றக் கோரிக்கை (1→பல / பல→1 / பல→பல)',
                    en: 'New FR 66 Transfer Request (1→Many / Many→1 / Many→Many)',
                  })}
            </h3>
            <span className="text-xs font-semibold text-[#0B1F3A] bg-white border border-slate-300 px-2.5 py-1 rounded">
              {getTransferModeLabel(liveValidation.transferMode, lang)}
            </span>
          </div>

          <div className="grid sm:grid-cols-2 gap-3 text-xs">
            {user.primaryRole !== 'institution_user' && !editingId && (
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {pickLang(lang, { si: 'ආයතනය', ta: 'நிறுவனம்', en: 'Institution' })}
                </label>
                <select
                  value={formInstId}
                  onChange={(e) => {
                    setFormInstId(e.target.value);
                    setFromLines([{ voteAllocationId: '', amount: '', remarks: '' }]);
                    setToLines([{ voteAllocationId: '', amount: '', remarks: '' }]);
                  }}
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

            {!editingId && (
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {t.portal.financialYear}
                </label>
                <select
                  value={formFyId}
                  onChange={(e) => {
                    setFormFyId(e.target.value);
                    setFromLines([{ voteAllocationId: '', amount: '', remarks: '' }]);
                    setToLines([{ voteAllocationId: '', amount: '', remarks: '' }]);
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                >
                  {years.map((y) => (
                    <option key={y.id} value={y.id}>
                      {y.yearCode}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {eligibleVotes.length < 2 && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded text-xs text-amber-800">
              {pickLang(lang, {
                si: 'FR 66 මාරු කිරීමක් සඳහා තෝරාගත් ආයතනයට අවම වශයෙන් වැය ශීර්ෂ 2ක් තිබිය යුතුය.',
                ta: 'FR 66 மாற்றத்திற்குத் தேர்ந்தெடுக்கப்பட்ட நிறுவனத்தில் குறைந்தது 2 வாக்கு ஒதுக்கீடுகள் இருக்க வேண்டும்.',
                en: 'At least 2 vote allocations are required in the selected institution and financial year to perform an FR 66 transfer.',
              })}
            </div>
          )}

          {/* Side-by-side FROM and TO Builders */}
          <div className="grid lg:grid-cols-2 gap-4">
            {/* FROM VOTES */}
            <div className="bg-white border border-rose-200 rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-rose-800 uppercase tracking-wide">
                  {pickLang(lang, {
                    si: 'ලබා දෙන වැය ශීර්ෂ (From Votes -)',
                    ta: 'நிதி வழங்கும் வாக்குகள் (From Votes -)',
                    en: 'Source Votes (Transfer From -)',
                  })}
                </h4>
                <button
                  type="button"
                  onClick={() =>
                    setFromLines([...fromLines, { voteAllocationId: '', amount: '', remarks: '' }])
                  }
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#0B1F3A] hover:underline cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{pickLang(lang, { si: 'වැය ශීර්ෂයක් එක් කරන්න', ta: 'வாக்கு சேர்க்க', en: 'Add From Vote' })}</span>
                </button>
              </div>

              <div className="space-y-2.5">
                {fromLines.map((line, idx) => {
                  const selectedVote = eligibleVotes.find(
                    (v) => String(v.id) === line.voteAllocationId,
                  );
                  return (
                    <div key={idx} className="p-2.5 bg-rose-50/40 border border-rose-100 rounded space-y-2 text-xs">
                      <div className="flex items-center gap-2">
                        <select
                          required
                          value={line.voteAllocationId}
                          onChange={(e) => {
                            const next = [...fromLines];
                            next[idx] = { ...next[idx], voteAllocationId: e.target.value };
                            setFromLines(next);
                          }}
                          className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                        >
                          <option value="">
                            {pickLang(lang, {
                              si: '-- වැය ශීර්ෂය තෝරන්න --',
                              ta: '-- வாக்கைத் தேர்ந்தெடுக்கவும் --',
                              en: '-- Select Source Vote --',
                            })}
                          </option>
                          {eligibleVotes.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.voteNumber} ({v.expenditureCode}) · Avail: {formatLkr(v.remainingBalance)}
                            </option>
                          ))}
                        </select>
                        {fromLines.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setFromLines(fromLines.filter((_, i) => i !== idx))}
                            className="p-1.5 text-rose-700 hover:bg-rose-100 rounded cursor-pointer"
                            title="Remove line"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {selectedVote && (
                        <div className="text-[11px] text-slate-600 flex justify-between">
                          <span className="truncate max-w-[230px]">
                            {pickLang(lang, {
                              si: selectedVote.voteDescriptionSi,
                              ta: selectedVote.voteDescriptionTa,
                              en: selectedVote.voteDescriptionEn,
                            })}
                          </span>
                          <span className="font-mono-num font-semibold text-emerald-700">
                            {pickLang(lang, { si: 'ශේෂය', ta: 'இருப்பு', en: 'Avail' })}:{' '}
                            {formatLkr(selectedVote.remainingBalance)}
                          </span>
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2">
                        <input
                          required
                          type="number"
                          step="0.01"
                          min="0.01"
                          placeholder={pickLang(lang, { si: 'මුදල (LKR)', ta: 'தொகை (LKR)', en: 'Amount (LKR)' })}
                          value={line.amount}
                          onChange={(e) => {
                            const next = [...fromLines];
                            next[idx] = { ...next[idx], amount: e.target.value };
                            setFromLines(next);
                          }}
                          className="px-2.5 py-1.5 border border-slate-300 rounded bg-white font-mono-num"
                        />
                        <input
                          placeholder={pickLang(lang, { si: 'සටහන් (විකල්ප)', ta: 'குறிப்பு', en: 'Remarks (optional)' })}
                          value={line.remarks}
                          onChange={(e) => {
                            const next = [...fromLines];
                            next[idx] = { ...next[idx], remarks: e.target.value };
                            setFromLines(next);
                          }}
                          className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="pt-2 border-t border-rose-100 flex justify-between text-xs font-semibold">
                <span className="text-slate-600">
                  {pickLang(lang, { si: 'මුළු ලබා දෙන මුදල', ta: 'மொத்த வழங்கல்', en: 'Total Transfer Out' })}
                </span>
                <span className="font-mono-num text-rose-800">{formatLkr(liveTotals.fromTotal)}</span>
              </div>
            </div>

            {/* TO VOTES */}
            <div className="bg-white border border-emerald-200 rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-emerald-800 uppercase tracking-wide">
                  {pickLang(lang, {
                    si: 'ලබා ගන්නා වැය ශීර්ෂ (To Votes +)',
                    ta: 'நிதி பெறும் வாக்குகள் (To Votes +)',
                    en: 'Destination Votes (Transfer To +)',
                  })}
                </h4>
                <button
                  type="button"
                  onClick={() =>
                    setToLines([...toLines, { voteAllocationId: '', amount: '', remarks: '' }])
                  }
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#0B1F3A] hover:underline cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{pickLang(lang, { si: 'වැය ශීර්ෂයක් එක් කරන්න', ta: 'வாக்கு சேர்க்க', en: 'Add To Vote' })}</span>
                </button>
              </div>

              <div className="space-y-2.5">
                {toLines.map((line, idx) => {
                  const selectedVote = eligibleVotes.find(
                    (v) => String(v.id) === line.voteAllocationId,
                  );
                  return (
                    <div key={idx} className="p-2.5 bg-emerald-50/40 border border-emerald-100 rounded space-y-2 text-xs">
                      <div className="flex items-center gap-2">
                        <select
                          required
                          value={line.voteAllocationId}
                          onChange={(e) => {
                            const next = [...toLines];
                            next[idx] = { ...next[idx], voteAllocationId: e.target.value };
                            setToLines(next);
                          }}
                          className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                        >
                          <option value="">
                            {pickLang(lang, {
                              si: '-- වැය ශීර්ෂය තෝරන්න --',
                              ta: '-- வாக்கைத் தேர்ந்தெடுக்கவும் --',
                              en: '-- Select Destination Vote --',
                            })}
                          </option>
                          {eligibleVotes.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.voteNumber} ({v.expenditureCode}) · Bal: {formatLkr(v.remainingBalance)}
                            </option>
                          ))}
                        </select>
                        {toLines.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setToLines(toLines.filter((_, i) => i !== idx))}
                            className="p-1.5 text-rose-700 hover:bg-rose-100 rounded cursor-pointer"
                            title="Remove line"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {selectedVote && (
                        <div className="text-[11px] text-slate-600 flex justify-between">
                          <span className="truncate max-w-[230px]">
                            {pickLang(lang, {
                              si: selectedVote.voteDescriptionSi,
                              ta: selectedVote.voteDescriptionTa,
                              en: selectedVote.voteDescriptionEn,
                            })}
                          </span>
                          <span className="font-mono-num text-slate-700">
                            {pickLang(lang, { si: 'වත්මන් ශේෂය', ta: 'தற்போதைய இருப்பு', en: 'Cur Bal' })}:{' '}
                            {formatLkr(selectedVote.remainingBalance)}
                          </span>
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2">
                        <input
                          required
                          type="number"
                          step="0.01"
                          min="0.01"
                          placeholder={pickLang(lang, { si: 'මුදල (LKR)', ta: 'தொகை (LKR)', en: 'Amount (LKR)' })}
                          value={line.amount}
                          onChange={(e) => {
                            const next = [...toLines];
                            next[idx] = { ...next[idx], amount: e.target.value };
                            setToLines(next);
                          }}
                          className="px-2.5 py-1.5 border border-slate-300 rounded bg-white font-mono-num"
                        />
                        <input
                          placeholder={pickLang(lang, { si: 'සටහන් (විකල්ප)', ta: 'குறிப்பு', en: 'Remarks (optional)' })}
                          value={line.remarks}
                          onChange={(e) => {
                            const next = [...toLines];
                            next[idx] = { ...next[idx], remarks: e.target.value };
                            setToLines(next);
                          }}
                          className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="pt-2 border-t border-emerald-100 flex justify-between text-xs font-semibold">
                <span className="text-slate-600">
                  {pickLang(lang, { si: 'මුළු ලබා ගන්නා මුදල', ta: 'மொத்த பெறுகை', en: 'Total Transfer In' })}
                </span>
                <span className="font-mono-num text-emerald-800">{formatLkr(liveTotals.toTotal)}</span>
              </div>
            </div>
          </div>

          {/* Balance Indicator */}
          <div
            className={`p-3 rounded border text-xs flex flex-wrap items-center justify-between gap-2 ${
              liveTotals.balanced && liveValidation.valid
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <div className="font-medium">
              {liveValidation.valid
                ? pickLang(lang, {
                    si: 'ලබා දෙන මුදල සහ ලබා ගන්නා මුදල සමාන වේ (සමතුලිතයි).',
                    ta: 'வழங்கும் தொகையும் பெறும் தொகையும் சமமாக உள்ளன.',
                    en: 'From and To totals are balanced and ready for Accounting Officer check.',
                  })
                : liveValidation.error ||
                  pickLang(lang, {
                    si: 'ලබා දෙන මුළු මුදල සහ ලබා ගන්නා මුළු මුදල සමාන විය යුතුය.',
                    ta: 'மொத்த வழங்கல் தொகையும் பெறுகைத் தொகையும் சமமாக இருக்க வேண்டும்.',
                    en: 'Total Transfer Out must equal Total Transfer In.',
                  })}
            </div>
            <div className="font-mono-num font-bold">
              {pickLang(lang, { si: 'වෙනස', ta: 'வேறுபாடு', en: 'Difference' })}: {formatLkr(liveTotals.diff)}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {pickLang(lang, {
                si: 'FR 66 මාරු කිරීම සඳහා හේතුව / සාධාරණීකරණය',
                ta: 'FR 66 மாற்றத்திற்கான காரணம் / நியாயப்படுத்தல்',
                en: 'Justification for FR 66 Virement',
              })}
            </label>
            <textarea
              required
              rows={2}
              value={justification}
              onChange={(e) => setJustification(e.target.value)}
              placeholder={pickLang(lang, {
                si: 'වැය ශීර්ෂ අතර මුදල් මාරු කිරීමේ අවශ්‍යතාව සහ ඉතිරිවීම් පිළිබඳ විස්තර...',
                ta: 'வாக்குகளுக்கு இடையே நிதி மாற்றுவதற்கான தேவை மற்றும் சேமிப்பு விபரங்கள்...',
                en: 'Explain source savings and urgent expenditure requirement on destination vote(s)...',
              })}
              className="w-full px-3 py-2 border border-slate-300 rounded text-xs bg-white"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                setEditingId(null);
              }}
              className="px-4 py-2 text-xs border border-slate-300 rounded bg-white cursor-pointer"
            >
              {t.portal.cancel}
            </button>
            <button
              type="submit"
              disabled={submitting || !liveValidation.valid}
              className="px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded disabled:opacity-50 cursor-pointer"
            >
              {editingId
                ? pickLang(lang, {
                    si: 'සංශෝධනය කර නැවත යවන්න',
                    ta: 'திருத்தி மீண்டும் அனுப்பு',
                    en: 'Save Revision & Resubmit',
                  })
                : pickLang(lang, {
                    si: 'ශක්‍යතා පරීක්ෂාවට ඉදිරිපත් කරන්න',
                    ta: 'சாத்தியக்கூறு சரிபார்ப்புக்குச் சமர்ப்பி',
                    en: 'Submit for Feasibility Check',
                  })}
            </button>
          </div>
        </form>
      )}

      {/* FR 66 Transfers List */}
      {loading ? (
        <div className="py-6 text-center text-xs text-slate-500">{t.portal.loading}</div>
      ) : transfers.length === 0 ? (
        <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded">
          {pickLang(lang, {
            si: 'FR 66 වැය ශීර්ෂ මාරු ඉල්ලීම් තවම නොමැත.',
            ta: 'FR 66 வாக்கு மாற்றக் கோரிக்கைகள் எதுவுமில்லை.',
            en: 'No FR 66 transfer requests found.',
          })}
        </div>
      ) : (
        <div className="space-y-3">
          {transfers.map((req) => (
            <div key={req.id} className="border border-slate-200 rounded-lg p-4 space-y-3 hover:border-slate-300">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-[#0B1F3A] font-mono-num">
                      {req.requestNumber}
                    </span>
                    <span className="text-xs font-medium text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                      {getTransferModeLabel(req.transferMode, lang)}
                    </span>
                    <StatusIndicator status={req.status} lang={lang} />
                  </div>
                  <div className="text-xs text-slate-600 mt-1">
                    <span className="font-semibold text-slate-800">{req.institutionCode}</span> ·{' '}
                    {pickLang(lang, {
                      si: req.institutionNameSi,
                      ta: req.institutionNameTa,
                      en: req.institutionNameEn,
                    })}{' '}
                    · FY {req.yearCode}
                  </div>
                </div>

                <div className="text-right">
                  <div className="text-[11px] text-slate-500">
                    {pickLang(lang, { si: 'මුළු මාරු මුදල', ta: 'மொத்த மாற்றத் தொகை', en: 'Total Virement' })}
                  </div>
                  <div className="text-sm font-bold text-[#0B1F3A] font-mono-num">
                    {formatLkr(req.totalTransferAmount)}
                  </div>
                </div>
              </div>

              {/* From -> To Matrix */}
              <div className="grid md:grid-cols-2 gap-3 text-xs">
                <div className="p-3 bg-rose-50/50 border border-rose-100 rounded space-y-1.5">
                  <div className="font-semibold text-rose-900">
                    {pickLang(lang, { si: 'ලබා දෙන වැය ශීර්ෂ (-)', ta: 'வழங்கும் வாக்குகள் (-)', en: 'From Votes (-)' })}
                  </div>
                  {req.fromItems.map((it) => (
                    <div key={it.id} className="flex justify-between gap-2 text-slate-700">
                      <span>
                        <span className="font-mono-num font-semibold text-rose-800">
                          {it.voteNumber}
                        </span>{' '}
                        ({it.expenditureCode})
                        {it.remarks ? ` · ${it.remarks}` : ''}
                      </span>
                      <span className="font-mono-num font-semibold text-rose-800 shrink-0">
                        -{formatLkr(it.amount, false)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="p-3 bg-emerald-50/50 border border-emerald-100 rounded space-y-1.5">
                  <div className="font-semibold text-emerald-900">
                    {pickLang(lang, { si: 'ලබා ගන්නා වැය ශීර්ෂ (+)', ta: 'பெறும் வாக்குகள் (+)', en: 'To Votes (+)' })}
                  </div>
                  {req.toItems.map((it) => (
                    <div key={it.id} className="flex justify-between gap-2 text-slate-700">
                      <span>
                        <span className="font-mono-num font-semibold text-emerald-800">
                          {it.voteNumber}
                        </span>{' '}
                        ({it.expenditureCode})
                        {it.remarks ? ` · ${it.remarks}` : ''}
                      </span>
                      <span className="font-mono-num font-semibold text-emerald-800 shrink-0">
                        +{formatLkr(it.amount, false)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="text-xs text-slate-600">
                <span className="font-semibold text-slate-700">
                  {pickLang(lang, { si: 'හේතුව', ta: 'காரணம்', en: 'Justification' })}:
                </span>{' '}
                {req.justification}
              </div>

              {/* Officer Comments & Attached Docs */}
              {(req.feasibilityComments || req.finalReviewComments || req.fr66DocumentId) && (
                <div className="space-y-1.5 text-xs bg-slate-50 border border-slate-200 rounded p-3">
                  {req.feasibilityComments && (
                    <div className="text-slate-700">
                      <span className="font-semibold text-[#0B1F3A]">
                        {pickLang(lang, {
                          si: 'ගණකාධිකාරී නිලධාරී සටහන',
                          ta: 'கணக்கீட்டு உத்தியோகத்தர் குறிப்பு',
                          en: 'Accounting Officer Pre-Check',
                        })}
                        :
                      </span>{' '}
                      {req.feasibilityComments}
                    </div>
                  )}
                  {req.finalReviewComments && (
                    <div className="text-slate-700">
                      <span className="font-semibold text-[#0B1F3A]">
                        {pickLang(lang, {
                          si: 'අවසන් සමාලෝචන සටහන',
                          ta: 'இறுதி மீளாய்வு குறிப்பு',
                          en: 'Final Review Note',
                        })}
                        :
                      </span>{' '}
                      {req.finalReviewComments}
                    </div>
                  )}
                  {req.fr66DocumentId && (
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      {req.documentReference && (
                        <span className="font-mono-num text-slate-600">
                          FR 66 Ref: <strong>{req.documentReference}</strong>
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          downloadPrivateDoc(req.fr66DocumentId!, req.fr66DocumentName || `${req.requestNumber}_FR66.pdf`)
                        }
                        className="inline-flex items-center gap-1 text-sky-700 hover:underline font-medium cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{req.fr66DocumentName || 'Signed FR 66 Document'}</span>
                      </button>
                      {req.supportingDocumentId && (
                        <button
                          type="button"
                          onClick={() =>
                            downloadPrivateDoc(
                              req.supportingDocumentId!,
                              req.supportingDocumentName || `${req.requestNumber}_Annex.pdf`,
                            )
                          }
                          className="inline-flex items-center gap-1 text-slate-700 hover:underline font-medium cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>{req.supportingDocumentName || 'Supporting Schedule'}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Workflow Action Buttons */}
              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                {(req.status === 'feasible' ||
                  req.status === 'documents_submitted' ||
                  req.status === 'approved') && (
                  <button
                    type="button"
                    onClick={() => setPrintTarget(req)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium border border-slate-300 text-slate-700 rounded hover:bg-slate-50 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>
                      {pickLang(lang, {
                        si: 'සම්මත FR 66 ආකෘතිය මුද්‍රණය',
                        ta: 'FR 66 படிவம் அச்சிடு',
                        en: 'Print Standard FR 66 Sheet',
                      })}
                    </span>
                  </button>
                )}

                {(req.status === 'not_feasible' ||
                  req.status === 'returned_for_correction' ||
                  req.status === 'pending_feasibility') && (
                  <button
                    type="button"
                    onClick={() => openEditForm(req)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold border border-orange-300 text-orange-800 bg-orange-50 rounded hover:bg-orange-100 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>
                      {pickLang(lang, {
                        si: 'සංශෝධනය කර නැවත යවන්න',
                        ta: 'திருத்தி மீண்டும் அனுப்பு',
                        en: 'Modify & Resubmit',
                      })}
                    </span>
                  </button>
                )}

                {(req.status === 'feasible' || req.status === 'returned_for_correction') && (
                  <button
                    type="button"
                    onClick={() => {
                      setDocsTarget(req);
                      setDocumentReference(req.documentReference || '');
                      setFr66File(null);
                      setSupportingFile(null);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-teal-700 text-white rounded hover:bg-teal-800 cursor-pointer"
                  >
                    <FileUp className="w-3.5 h-3.5" />
                    <span>
                      {pickLang(lang, {
                        si: 'සම්මත FR 66 ලේඛන ඉදිරිපත් කරන්න',
                        ta: 'நியம FR 66 ஆவணங்களைச் சமர்ப்பி',
                        en: 'Submit Standard FR 66 Docs',
                      })}
                    </span>
                  </button>
                )}

                {isOfficerOrAdmin && req.status === 'pending_feasibility' && (
                  <button
                    type="button"
                    onClick={() => {
                      setFeasibilityTarget(req);
                      setFeasibilityComments('');
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer"
                  >
                    <FileCheck2 className="w-3.5 h-3.5" />
                    <span>
                      {pickLang(lang, {
                        si: 'ශක්‍යතාව පරීක්ෂා කරන්න (කළ හැකි/නොහැකි)',
                        ta: 'சாத்தியக்கூறு சரிபார் (செய்யலாம்/முடியாது)',
                        en: 'Officer Feasibility Check',
                      })}
                    </span>
                  </button>
                )}

                {isOfficerOrAdmin && req.status === 'documents_submitted' && (
                  <button
                    type="button"
                    onClick={() => {
                      setReviewTarget(req);
                      setFinalReviewComments('');
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      {pickLang(lang, {
                        si: 'අවසන් අනුමැතිය සහ ක්‍රියාත්මක කිරීම',
                        ta: 'இறுதி அனுமதி & செயலாக்கம்',
                        en: 'Final Approval & Execute',
                      })}
                    </span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* MODAL 1: Accounting Officer Feasibility Check */}
      {feasibilityTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-6 space-y-4">
            <h3 className="text-base font-semibold text-[#0B1F3A]">
              {pickLang(lang, {
                si: 'ගණකාධිකාරී නිලධාරී FR 66 ශක්‍යතා පරීක්ෂාව',
                ta: 'கணக்கீட்டு உத்தியோகத்தர் FR 66 சாத்தியக்கூறு சரிபார்ப்பு',
                en: 'Accounting Officer FR 66 Feasibility Check',
              })}{' '}
              · {feasibilityTarget.requestNumber}
            </h3>
            <div className="text-xs text-slate-600 space-y-1 bg-slate-50 p-3 rounded border border-slate-200">
              <div>
                <strong>{feasibilityTarget.institutionCode}</strong> ·{' '}
                {getTransferModeLabel(feasibilityTarget.transferMode, lang)} ·{' '}
                <strong className="font-mono-num">
                  {formatLkr(feasibilityTarget.totalTransferAmount)}
                </strong>
              </div>
              <div>{feasibilityTarget.justification}</div>
            </div>
            <textarea
              rows={3}
              value={feasibilityComments}
              onChange={(e) => setFeasibilityComments(e.target.value)}
              placeholder={pickLang(lang, {
                si: 'නිලධාරී නිරීක්ෂණ / සංශෝධන උපදෙස් (සිදු කළ නොහැකි නම් අනිවාර්යයි)...',
                ta: 'உத்தியோகத்தர் கருத்துக்கள் / திருத்த அறிவுறுத்தல்கள்...',
                en: 'Officer remarks or revision instructions (required if Cannot Be Done)...',
              })}
              className="w-full px-3 py-2 border border-slate-300 rounded text-xs"
            />
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setFeasibilityTarget(null)}
                className="px-3 py-2 text-xs border border-slate-300 rounded cursor-pointer"
              >
                {t.portal.cancel}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleFeasibilityDecision('not_feasible')}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold bg-orange-600 text-white rounded hover:bg-orange-700 cursor-pointer"
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>
                  {pickLang(lang, {
                    si: 'සිදු කළ නොහැක (සංශෝධනයට)',
                    ta: 'செய்ய முடியாது (திருத்தம் தேவை)',
                    en: 'Cannot Be Done (Not Feasible)',
                  })}
                </span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleFeasibilityDecision('feasible')}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold bg-teal-700 text-white rounded hover:bg-teal-800 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>
                  {pickLang(lang, {
                    si: 'සිදු කළ හැක (FR 66 ලේඛන ඉල්ලන්න)',
                    ta: 'செய்ய முடியும் (FR 66 ஆவணம் சமர்ப்பிக்க)',
                    en: 'Can Be Done (Feasible)',
                  })}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: Institution Submit Standard FR 66 Documents */}
      {docsTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitFr66Documents}
            className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-6 space-y-4"
          >
            <h3 className="text-base font-semibold text-[#0B1F3A]">
              {pickLang(lang, {
                si: 'සම්මත FR 66 ලේඛන ඉදිරිපත් කිරීම',
                ta: 'நியம FR 66 ஆவணங்களைச் சமர்ப்பித்தல்',
                en: 'Submit Standard FR 66 Documents',
              })}{' '}
              · {docsTarget.requestNumber}
            </h3>
            <p className="text-xs text-slate-600">
              {pickLang(lang, {
                si: 'ගණකාධිකාරී නිලධාරී විසින් මාරු කිරීම කළ හැකි බව අනුමත කර ඇත. කරුණාකර අත්සන් කළ සම්මත FR 66 අයදුම්පත උඩුගත කරන්න.',
                ta: 'கணக்கீட்டு உத்தியோகத்தர் இந்த மாற்றம் செய்யக்கூடியது என உறுதிப்படுத்தியுள்ளார். கையொப்பமிடப்பட்ட நியம FR 66 ஆவணத்தைப் பதிவேற்றவும்.',
                en: 'Officer pre-check cleared. Upload the signed standard FR 66 application (PDF/XLSX/Image) for final approval.',
              })}
            </p>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {pickLang(lang, {
                    si: 'FR 66 ලේඛන / අධිකාරී යොමු අංකය',
                    ta: 'FR 66 ஆவண / அதிகாரக் குறிப்பு இலக்கம்',
                    en: 'FR 66 Application / Authority Reference #',
                  })}
                </label>
                <input
                  required
                  value={documentReference}
                  onChange={(e) => setDocumentReference(e.target.value)}
                  placeholder="e.g. UVA/INST/FR66/2026/08"
                  className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {pickLang(lang, {
                    si: 'අත්සන් කළ සම්මත FR 66 ආකෘති පත්‍රය (අනිවාර්යයි)',
                    ta: 'கையொப்பமிடப்பட்ட நியம FR 66 ஆவணம் (கட்டாயம்)',
                    en: 'Signed Standard FR 66 Application (Required: PDF/XLSX/JPG/PNG)',
                  })}
                </label>
                <input
                  required
                  type="file"
                  accept=".pdf,.xlsx,.xls,.jpg,.jpeg,.png"
                  onChange={(e) => setFr66File(e.target.files?.[0] || null)}
                  className="w-full px-3 py-2 border border-slate-300 rounded bg-slate-50"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {pickLang(lang, {
                    si: 'සහායක උපලේඛනය / ඇමුණුම (විකල්ප)',
                    ta: 'துணை அட்டவணை / இணைப்பு (விருப்பத்தேர்வு)',
                    en: 'Supporting Schedule / Justification Annex (Optional)',
                  })}
                </label>
                <input
                  type="file"
                  accept=".pdf,.xlsx,.xls,.jpg,.jpeg,.png"
                  onChange={(e) => setSupportingFile(e.target.files?.[0] || null)}
                  className="w-full px-3 py-2 border border-slate-300 rounded bg-slate-50"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDocsTarget(null)}
                className="px-4 py-2 text-xs border border-slate-300 rounded cursor-pointer"
              >
                {t.portal.cancel}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded hover:bg-teal-800 cursor-pointer"
              >
                {t.portal.submit}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 3: Final Approval & Atomic Vote Execution */}
      {reviewTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-6 space-y-4">
            <h3 className="text-base font-semibold text-[#0B1F3A]">
              {pickLang(lang, {
                si: 'FR 66 අවසන් අනුමැතිය සහ වැය ශීර්ෂ යාවත්කාලීන කිරීම',
                ta: 'FR 66 இறுதி அனுமதி மற்றும் வாக்கு இருப்பு புதுப்பிப்பு',
                en: 'Final FR 66 Approval & Vote Ledger Execution',
              })}{' '}
              · {reviewTarget.requestNumber}
            </h3>
            <div className="text-xs bg-slate-50 border border-slate-200 rounded p-3 space-y-1.5">
              <div>
                <strong>{reviewTarget.institutionCode}</strong> ·{' '}
                <strong className="font-mono-num">{formatLkr(reviewTarget.totalTransferAmount)}</strong>
              </div>
              {reviewTarget.fr66DocumentId && (
                <button
                  type="button"
                  onClick={() =>
                    downloadPrivateDoc(
                      reviewTarget.fr66DocumentId!,
                      reviewTarget.fr66DocumentName || `${reviewTarget.requestNumber}_FR66.pdf`,
                    )
                  }
                  className="inline-flex items-center gap-1 text-sky-700 hover:underline font-semibold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {pickLang(lang, { si: 'FR 66 ලේඛනය පරීක්ෂා කරන්න', ta: 'FR 66 ஆவணத்தைப் பார்வையிடு', en: 'Inspect Uploaded FR 66 Document' })}
                  </span>
                </button>
              )}
              <p className="text-emerald-800 pt-1">
                {pickLang(lang, {
                  si: 'අනුමත කළ විගස සියලුම From සහ To වැය ශීර්ෂ ප්‍රතිපාදන ස්වයංක්‍රීයව යාවත්කාලීන වේ.',
                  ta: 'அங்கீகரிக்கப்பட்டவுடன் அனைத்து From மற்றும் To வாக்கு ஒதுக்கீடுகளும் தானாகவே புதுப்பிக்கப்படும்.',
                  en: 'Approving atomically posts virement_out / virement_in entries and updates all vote remaining balances.',
                })}
              </p>
            </div>

            <textarea
              rows={3}
              value={finalReviewComments}
              onChange={(e) => setFinalReviewComments(e.target.value)}
              placeholder={pickLang(lang, {
                si: 'අවසන් අනුමැති / ආපසු යැවීමේ සටහන්...',
                ta: 'இறுதி அனுமதி / திருப்பி அனுப்புவதற்கான குறிப்புகள்...',
                en: 'Final approval remarks (required if returning or rejecting)...',
              })}
              className="w-full px-3 py-2 border border-slate-300 rounded text-xs"
            />
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="px-3 py-2 text-xs border border-slate-300 rounded cursor-pointer"
              >
                {t.portal.cancel}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleFinalReview('rejected')}
                className="px-3 py-2 text-xs font-semibold bg-rose-700 text-white rounded cursor-pointer"
              >
                {pickLang(lang, { si: 'ප්‍රතික්ෂේප කරන්න', ta: 'நிராகரி', en: 'Reject' })}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleFinalReview('returned_for_correction')}
                className="px-3 py-2 text-xs font-semibold bg-orange-600 text-white rounded cursor-pointer"
              >
                {t.portal.returnCorrection}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleFinalReview('approved')}
                className="px-3 py-2 text-xs font-semibold bg-emerald-700 text-white rounded cursor-pointer"
              >
                {pickLang(lang, {
                  si: 'අනුමත කර ක්‍රියාත්මක කරන්න',
                  ta: 'அங்கீகரித்து செயலாக்கு',
                  en: 'Approve & Execute Virement',
                })}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: Printable Standard FR 66 Virement Application Sheet */}
      {printTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-300 rounded-lg max-w-3xl w-full p-8 space-y-5 my-8">
            <div className="flex items-center justify-between border-b border-slate-300 pb-4 no-print">
              <span className="text-xs font-semibold text-slate-600">
                {pickLang(lang, {
                  si: 'සම්මත FR 66 මුද්‍රණ ආකෘතිය',
                  ta: 'நியம FR 66 அச்சுப் படிவம்',
                  en: 'Standard FR 66 Printable Application',
                })}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-[#0B1F3A] text-white rounded cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{t.portal.printReport}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPrintTarget(null)}
                  className="px-3 py-1.5 text-xs border border-slate-300 rounded cursor-pointer"
                >
                  {t.portal.cancel}
                </button>
              </div>
            </div>

            <div className="text-center border-b border-slate-300 pb-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                {t.officialUnitName} · {t.provincialCouncil}
              </div>
              <h2 className="text-lg font-bold text-[#0B1F3A] mt-1">
                FINANCIAL REGULATION 66 — VIREMENT APPLICATION SCHEDULE
              </h2>
              <div className="text-xs font-mono-num text-slate-600 mt-1">
                Ref: {printTarget.requestNumber} · Financial Year: {printTarget.yearCode} · Pattern:{' '}
                {getTransferModeLabel(printTarget.transferMode, 'en')}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-slate-500">Institution:</span>{' '}
                <strong>
                  {printTarget.institutionCode} — {printTarget.institutionNameEn}
                </strong>
              </div>
              <div className="sm:text-right font-mono-num">
                <span className="text-slate-500">Total Transfer Amount:</span>{' '}
                <strong>{formatLkr(printTarget.totalTransferAmount)}</strong>
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <div className="font-bold text-[#0B1F3A] mb-1">
                  A. Votes From Which Funds Are To Be Transferred (Savings / Reductions)
                </div>
                <table className="w-full border border-slate-300 border-collapse">
                  <thead className="bg-slate-100">
                    <tr>
                      <th className="border border-slate-300 p-2 text-left">Vote Number</th>
                      <th className="border border-slate-300 p-2 text-left">Object Code</th>
                      <th className="border border-slate-300 p-2 text-left">Description / Remarks</th>
                      <th className="border border-slate-300 p-2 text-right">Amount (LKR)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {printTarget.fromItems.map((it) => (
                      <tr key={it.id}>
                        <td className="border border-slate-300 p-2 font-mono-num">{it.voteNumber}</td>
                        <td className="border border-slate-300 p-2 font-mono-num">{it.expenditureCode}</td>
                        <td className="border border-slate-300 p-2">
                          {it.voteDescriptionEn}
                          {it.remarks ? ` (${it.remarks})` : ''}
                        </td>
                        <td className="border border-slate-300 p-2 text-right font-mono-num font-semibold">
                          {formatLkr(it.amount, false)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div>
                <div className="font-bold text-[#0B1F3A] mb-1">
                  B. Votes To Which Funds Are To Be Transferred (Additions)
                </div>
                <table className="w-full border border-slate-300 border-collapse">
                  <thead className="bg-slate-100">
                    <tr>
                      <th className="border border-slate-300 p-2 text-left">Vote Number</th>
                      <th className="border border-slate-300 p-2 text-left">Object Code</th>
                      <th className="border border-slate-300 p-2 text-left">Description / Remarks</th>
                      <th className="border border-slate-300 p-2 text-right">Amount (LKR)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {printTarget.toItems.map((it) => (
                      <tr key={it.id}>
                        <td className="border border-slate-300 p-2 font-mono-num">{it.voteNumber}</td>
                        <td className="border border-slate-300 p-2 font-mono-num">{it.expenditureCode}</td>
                        <td className="border border-slate-300 p-2">
                          {it.voteDescriptionEn}
                          {it.remarks ? ` (${it.remarks})` : ''}
                        </td>
                        <td className="border border-slate-300 p-2 text-right font-mono-num font-semibold">
                          {formatLkr(it.amount, false)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="text-xs space-y-1 border border-slate-200 rounded p-3 bg-slate-50">
              <div>
                <strong>Justification:</strong> {printTarget.justification}
              </div>
              {printTarget.feasibilityComments && (
                <div>
                  <strong>Accounting Officer Pre-Check Clearance:</strong>{' '}
                  {printTarget.feasibilityComments}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-8 pt-6 text-xs text-center">
              <div className="border-t border-slate-400 pt-2">
                Head of Institution / Accountant Signature &amp; Official Seal
              </div>
              <div className="border-t border-slate-400 pt-2">
                Provincial Treasury / Accounting Officer Approval &amp; Date
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

import React, { useCallback, useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  BarChart3,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileUp,
  Plus,
  Receipt,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';
import { addMoney, formatLkr } from '../../lib/financial.ts';
import { pickLang, translations, type Lang } from '../../i18n/translations.ts';
import type { AuthUser, FinancialYear, InstitutionRecord } from '../../types/upfms.ts';
import { StatusIndicator } from '../StatusBadge.tsx';
import { Fr66TransferPanel } from './Fr66TransferPanel.tsx';

interface BudgetItem {
  id: number;
  voteNumber: string;
  expenditureCategory: string;
  expenditureCode: string;
  descriptionEn: string;
  descriptionSi: string;
  descriptionTa?: string;
  previousYearAllocation: string;
  proposedAllocation: string;
  approvedAllocation: string;
  justification: string;
}

interface AnnualBudgetRecord {
  id: number;
  institutionId: number;
  institutionCode: string;
  institutionNameEn: string;
  institutionNameSi: string;
  institutionNameTa?: string;
  financialYearId: number;
  yearCode: string;
  totalPreviousAllocation: string;
  totalProposedAllocation: string;
  totalApprovedAllocation: string;
  status: string;
  justification: string;
  documentId: number | null;
  documentFilename: string | null;
  recommendations: string;
  items: BudgetItem[];
}

interface VoteRecord {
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

interface BudgetsAndVotesProps {
  lang: Lang;
  user: AuthUser;
  years: FinancialYear[];
  selectedYearId: number | null;
  initialTab?: 'budgets' | 'votes';
}

export const BudgetsAndVotesModule: React.FC<BudgetsAndVotesProps> = ({
  lang,
  user,
  years,
  selectedYearId,
  initialTab = 'budgets',
}) => {
  const t = translations[lang];
  const [tab, setTab] = useState<'budgets' | 'votes'>(initialTab);
  const [budgets, setBudgets] = useState<AnnualBudgetRecord[]>([]);
  const [votes, setVotes] = useState<VoteRecord[]>([]);
  const [institutions, setInstitutions] = useState<InstitutionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // Budget Form
  const [showBudgetForm, setShowBudgetForm] = useState(false);
  const [budgetInstId, setBudgetInstId] = useState(user.institutionId ? String(user.institutionId) : '');
  const [budgetFyId, setBudgetFyId] = useState(selectedYearId ? String(selectedYearId) : '');
  const [budgetJustification, setBudgetJustification] = useState('');
  const [budgetDocId, setBudgetDocId] = useState<number | null>(null);
  const [budgetDocFilename, setBudgetDocFilename] = useState('');
  const [uploadingBudgetDoc, setUploadingBudgetDoc] = useState(false);
  const [budgetItems, setBudgetItems] = useState([
    {
      voteNumber: '400-01-01',
      expenditureCategory: 'Recurrent',
      expenditureCode: '1001',
      descriptionEn: 'Personal Emoluments',
      descriptionSi: 'පෞද්ගලික පඩිනඩි',
      descriptionTa: 'ஆளணி வேதனம்',
      previousYearAllocation: '15000000.00',
      proposedAllocation: '16500000.00',
      justification: 'Annual salary increments',
    },
  ]);

  // Review Budget Modal
  const [reviewBudget, setReviewBudget] = useState<AnnualBudgetRecord | null>(null);
  const [recommendations, setRecommendations] = useState('');

  // Vote Modals
  const [showNewVoteForm, setShowNewVoteForm] = useState(false);
  const [newVote, setNewVote] = useState({
    institutionId: user.institutionId ? String(user.institutionId) : '',
    financialYearId: selectedYearId ? String(selectedYearId) : '',
    voteNumber: '',
    expenditureCode: '',
    voteDescriptionEn: '',
    voteDescriptionSi: '',
    voteDescriptionTa: '',
    originalAllocation: '',
    amountReleased: '0.00',
  });

  const [adjustVoteTarget, setAdjustVoteTarget] = useState<VoteRecord | null>(null);
  const [adjustForm, setAdjustForm] = useState({
    adjustmentType: 'additional',
    amount: '',
    referenceNumber: '',
    reason: '',
  });

  const [expVoteTarget, setExpVoteTarget] = useState<VoteRecord | null>(null);
  const [expForm, setExpForm] = useState({
    month: '11',
    amount: '',
    voucherNumber: '',
    description: '',
  });

  // AI Provincial Budget Excel Upload & Auto-Import State
  interface AiAnalyzedRow {
    rowKey: string;
    institutionId: number | null;
    matchedInstitutionCode: string;
    institutionHint: string;
    voteNumber: string;
    expenditureCode: string;
    expenditureCategory: 'Recurrent' | 'Capital';
    voteDescriptionEn: string;
    voteDescriptionSi: string;
    voteDescriptionTa: string;
    originalAllocation: string;
    additionalAllocation: string;
    confidence: string;
  }

  const [showAiExcelImport, setShowAiExcelImport] = useState(false);
  const [aiTargetFyId, setAiTargetFyId] = useState<string>(
    selectedYearId ? String(selectedYearId) : '',
  );
  const [aiAnalyzing, setAiAnalyzing] = useState(false);
  const [aiCommitting, setAiCommitting] = useState(false);
  const [aiFilename, setAiFilename] = useState('');
  const [aiSummary, setAiSummary] = useState<{
    en: string;
    si: string;
    ta: string;
    detectedYear: string;
    sheets: string[];
  } | null>(null);
  const [aiRows, setAiRows] = useState<AiAnalyzedRow[]>([]);
  const [aiCreateApprovedBudgets, setAiCreateApprovedBudgets] = useState(true);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (selectedYearId) {
      setBudgetFyId(String(selectedYearId));
      setAiTargetFyId(String(selectedYearId));
      setNewVote((v) => ({ ...v, financialYearId: String(selectedYearId) }));
    }
  }, [selectedYearId]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [bRes, vRes, iRes] = await Promise.all([
        authFetch('/api/annual-budgets'),
        authFetch(
          `/api/votes${selectedYearId ? `?financialYearId=${selectedYearId}` : ''}`,
        ),
        authFetch('/api/institutions'),
      ]);
      if (bRes.ok) {
        const bJson = await bRes.json();
        setBudgets(bJson.budgets || []);
      }
      if (vRes.ok) {
        const vJson = await vRes.json();
        setVotes(vJson.votes || []);
      }
      if (iRes.ok) {
        const iJson = await iRes.json();
        const list: InstitutionRecord[] = iJson.institutions || [];
        setInstitutions(list);
        if (list.length > 0 && !budgetInstId) {
          const defId = String(user.institutionId || list[0].id);
          setBudgetInstId(defId);
          setNewVote((v) => ({ ...v, institutionId: defId }));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load data');
    } finally {
      setLoading(false);
    }
  }, [selectedYearId, budgetInstId, user.institutionId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleUploadBudgetDoc(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setUploadingBudgetDoc(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('moduleType', 'annual_budget');
      if (budgetInstId) fd.append('institutionId', budgetInstId);
      const res = await authFetch('/api/documents/upload', { method: 'POST', body: fd });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Upload failed');
      setBudgetDocId(json.document.id);
      setBudgetDocFilename(json.document.originalFilename);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Budget document upload failed');
    } finally {
      setUploadingBudgetDoc(false);
    }
  }

  async function handleDownloadDocument(docId: number, filename: string) {
    setError('');
    try {
      const res = await authFetch(`/api/documents/${docId}/download`);
      if (!res.ok) throw new Error('Download failed');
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
      setError(err instanceof Error ? err.message : 'Unable to download document');
    }
  }

  async function handleSubmitBudget(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const res = await authFetch('/api/annual-budgets', {
        method: 'POST',
        body: JSON.stringify({
          institutionId: Number(budgetInstId),
          financialYearId: Number(budgetFyId || years[0]?.id),
          justification: budgetJustification,
          documentId: budgetDocId,
          items: budgetItems,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to submit annual budget');
      setShowBudgetForm(false);
      setBudgetDocId(null);
      setBudgetDocFilename('');
      setMessage(
        pickLang(lang, {
          si: 'වාර්ෂික අයවැය සාර්ථකව ඉදිරිපත් කරන ලදී.',
          ta: 'வருடாந்த வரவு செலவுத் திட்டம் சமர்ப்பிக்கப்பட்டது.',
          en: 'Annual budget submitted.',
        }),
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Budget submission error');
    }
  }

  async function handleReviewBudget(status: 'under_review' | 'approved' | 'returned_for_correction') {
    if (!reviewBudget) return;
    setError('');
    try {
      const res = await authFetch(`/api/annual-budgets/${reviewBudget.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ status, recommendations }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Review failed');
      setReviewBudget(null);
      setMessage(
        pickLang(lang, {
          si: 'අයවැය සමාලෝචනය සටහන් කරන ලදී.',
          ta: 'வரவு செலவுத் திட்ட மீளாய்வு சேமிக்கப்பட்டது.',
          en: 'Budget review saved.',
        }),
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Budget review error');
    }
  }

  async function handleCreateVote(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const res = await authFetch('/api/votes', {
        method: 'POST',
        body: JSON.stringify({
          ...newVote,
          institutionId: Number(newVote.institutionId),
          financialYearId: Number(newVote.financialYearId || years[0]?.id),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to create vote');
      setShowNewVoteForm(false);
      setMessage(
        pickLang(lang, {
          si: 'වැය ශීර්ෂය එක් කරන ලදී.',
          ta: 'வாக்குப்பண ஒதுக்கீடு உருவாக்கப்பட்டது.',
          en: 'Vote allocation created.',
        }),
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create vote');
    }
  }

  async function handleAdjustVote(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustVoteTarget) return;
    setError('');
    try {
      const res = await authFetch(`/api/votes/${adjustVoteTarget.id}/adjust`, {
        method: 'POST',
        body: JSON.stringify(adjustForm),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Adjustment failed');
      setAdjustVoteTarget(null);
      setAdjustForm({ adjustmentType: 'additional', amount: '', referenceNumber: '', reason: '' });
      setMessage(
        pickLang(lang, {
          si: 'වැය ශීර්ෂ සංශෝධනය සටහන් කරන ලදී.',
          ta: 'வாக்குப்பண திருத்தம் பதிவு செய்யப்பட்டது.',
          en: 'Vote adjustment recorded.',
        }),
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Adjustment error');
    }
  }

  async function handleRecordExpenditure(e: React.FormEvent) {
    e.preventDefault();
    if (!expVoteTarget) return;
    setError('');
    try {
      const res = await authFetch(`/api/votes/${expVoteTarget.id}/expenditure`, {
        method: 'POST',
        body: JSON.stringify({
          month: Number(expForm.month),
          amount: expForm.amount,
          voucherNumber: expForm.voucherNumber,
          description: expForm.description,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Expenditure failed');
      setExpVoteTarget(null);
      setExpForm({ month: '11', amount: '', voucherNumber: '', description: '' });
      setMessage(
        pickLang(lang, {
          si: 'වියදම් වවුචරය සටහන් කරන ලදී.',
          ta: 'செலவினம் பதிவு செய்யப்பட்டது.',
          en: 'Expenditure recorded.',
        }),
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Expenditure error');
    }
  }

  function handleDownloadSampleExcel() {
    const sampleInsts = institutions.slice(0, 3);
    const i1 = sampleInsts[0];
    const i2 = sampleInsts[1] || sampleInsts[0];
    const rows = [
      {
        InstitutionCode: i1?.institutionCode || 'UPC-001',
        InstitutionName: i1?.nameEn || 'Office of the Chief Secretary - Uva Province',
        VoteNumber: '400-01-01',
        ExpenditureCode: '1001',
        Category: 'Recurrent',
        Description: 'Personal Emoluments & Salaries',
        OriginalAllocation_LKR: 24500000,
        AdditionalAllocation_LKR: 1200000,
      },
      {
        InstitutionCode: i1?.institutionCode || 'UPC-001',
        InstitutionName: i1?.nameEn || 'Office of the Chief Secretary - Uva Province',
        VoteNumber: '400-01-02',
        ExpenditureCode: '1201',
        Category: 'Recurrent',
        Description: 'Stationery, Office Supplies & Utilities',
        OriginalAllocation_LKR: 3800000,
        AdditionalAllocation_LKR: 0,
      },
      {
        InstitutionCode: i2?.institutionCode || 'UPC-002',
        InstitutionName: i2?.nameEn || 'Provincial Treasury - Uva Province',
        VoteNumber: '402-02-01',
        ExpenditureCode: '2102',
        Category: 'Capital',
        Description: 'Machinery, Office Equipment & IT Infrastructure',
        OriginalAllocation_LKR: 8500000,
        AdditionalAllocation_LKR: 500000,
      },
    ];
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Provincial_Budget');
    XLSX.writeFile(wb, 'Uva_Provincial_Budget_Sample.xlsx');
  }

  async function handleAnalyzeBudgetExcel(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setMessage('');
    setAiAnalyzing(true);
    setAiFilename(file.name);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await authFetch('/api/budgets/analyze-excel', {
        method: 'POST',
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to analyze Excel file');

      setAiSummary({
        en: json.summaryNoteEn || '',
        si: json.summaryNoteSi || '',
        ta: json.summaryNoteTa || '',
        detectedYear: json.detectedYear || '',
        sheets: json.sheetNames || [],
      });
      setAiRows(json.allocations || []);
      if (json.detectedYear) {
        const matchedFy = years.find((y) => y.yearCode === String(json.detectedYear).trim());
        if (matchedFy) setAiTargetFyId(String(matchedFy.id));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI Excel analysis failed');
      setAiRows([]);
      setAiSummary(null);
    } finally {
      setAiAnalyzing(false);
      e.target.value = '';
    }
  }

  async function handleCommitAiExcelImport() {
    if (aiRows.length === 0) return;
    const unmatchedIdx = aiRows.findIndex((r) => !r.institutionId);
    if (unmatchedIdx >= 0) {
      setError(
        pickLang(lang, {
          si: `පේළි අංක ${unmatchedIdx + 1} සඳහා අදාළ ආයතනය තෝරන්න.`,
          ta: `வரிசை ${unmatchedIdx + 1} க்கான நிறுவனத்தைத் தேர்ந்தெடுக்கவும்.`,
          en: `Please select a matching institution for row #${unmatchedIdx + 1} before importing.`,
        }),
      );
      return;
    }

    setError('');
    setMessage('');
    setAiCommitting(true);
    try {
      const targetFy = Number(aiTargetFyId || selectedYearId || years[0]?.id);
      const res = await authFetch('/api/budgets/commit-excel-import', {
        method: 'POST',
        body: JSON.stringify({
          financialYearId: targetFy,
          createApprovedBudgets: aiCreateApprovedBudgets,
          sourceFilename: aiFilename,
          items: aiRows,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to auto-import budgets and votes');

      setMessage(
        pickLang(lang, {
          si: `පළාත් අයවැය Excel විශ්ලේෂණය සාර්ථකයි! නව වැය ශීර්ෂ ${json.createdVotes}, යාවත්කාලීන කළ වැය ශීර්ෂ ${json.updatedVotes} සහ අනුමත අයවැය ${json.syncedBudgets} ස්වයංක්‍රීයව ඇතුළත් කරන ලදී (මුළු මුදල: ${formatLkr(json.totalRevisedLkr)}).`,
          ta: `மாகாண வரவு செலவு Excel இறக்குமதி வெற்றி! புதிய வாக்குகள்: ${json.createdVotes}, புதுப்பிக்கப்பட்டவை: ${json.updatedVotes}, அங்கீகரிக்கப்பட்ட வரவு செலவுகள்: ${json.syncedBudgets} (மொத்தம்: ${formatLkr(json.totalRevisedLkr)}).`,
          en: `AI Budget import completed! Created ${json.createdVotes} votes, updated ${json.updatedVotes} votes, and synced ${json.syncedBudgets} approved institutional budgets (Total: ${formatLkr(json.totalRevisedLkr)}).`,
        }),
      );
      setShowAiExcelImport(false);
      setAiRows([]);
      setAiSummary(null);
      setAiFilename('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Auto-import commit failed');
    } finally {
      setAiCommitting(false);
    }
  }

  const isOfficerOrAdmin =
    user.primaryRole === 'super_admin' || user.primaryRole === 'financial_officer';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex bg-slate-100 p-1 rounded border border-slate-200">
          <button
            type="button"
            onClick={() => setTab('budgets')}
            className={`px-4 py-1.5 text-xs font-semibold rounded ${
              tab === 'budgets' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
            }`}
          >
            {t.portal.annualBudget}
          </button>
          <button
            type="button"
            onClick={() => setTab('votes')}
            className={`px-4 py-1.5 text-xs font-semibold rounded ${
              tab === 'votes' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
            }`}
          >
            {t.portal.votes}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isOfficerOrAdmin && (
            <button
              type="button"
              onClick={() => setShowAiExcelImport((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-200" />
              <span>
                {pickLang(lang, {
                  si: 'පළාත් අයවැය Excel AI ආයාත කිරීම',
                  ta: 'மாகாண வரவு செலவு Excel AI பதிவேற்றம்',
                  en: 'AI Budget Excel Import',
                })}
              </span>
            </button>
          )}

          {tab === 'budgets' ? (
            <button
              type="button"
              onClick={() => setShowBudgetForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>
                {pickLang(lang, {
                  si: 'වාර්ෂික අයවැය ඉදිරිපත් කරන්න',
                  ta: 'வருடாந்த வரவு செலவுத் திட்டத்தைச் சமர்ப்பி',
                  en: 'Submit Annual Budget',
                })}
              </span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  document.getElementById('fr66-transfers')?.scrollIntoView({ behavior: 'smooth' });
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#B47B09] text-white rounded hover:bg-[#996707] cursor-pointer"
              >
                <span>
                  {pickLang(lang, {
                    si: 'FR 66 වැය ශීර්ෂ මාරු ඉල්ලීම්',
                    ta: 'FR 66 நிதி மாற்றக் கோரிக்கைகள்',
                    en: 'FR 66 Transfer Requests',
                  })}
                </span>
              </button>
              {isOfficerOrAdmin && (
                <button
                  type="button"
                  onClick={() => setShowNewVoteForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>
                    {pickLang(lang, {
                      si: 'නව වැය ශීර්ෂයක්',
                      ta: 'வாக்குப்பண ஒதுக்கீட்டைச் சேர்',
                      en: 'Add Vote Allocation',
                    })}
                  </span>
                </button>
              )}
            </>
          )}
        </div>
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

      {/* AI PROVINCIAL BUDGET EXCEL ANALYZER & AUTO-IMPORT PANEL */}
      {showAiExcelImport && isOfficerOrAdmin && (
        <div className="bg-white border-2 border-emerald-200 rounded-lg p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-base font-semibold text-[#0B1F3A] flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-emerald-700" />
                <span>
                  {pickLang(lang, {
                    si: 'පළාත් අයවැය Excel ගොනුව AI ඔස්සේ විශ්ලේෂණය කර ස්වයංක්‍රීයව ඇතුළත් කිරීම',
                    ta: 'மாகாண வரவு செலவு Excel கோப்பை AI மூலம் பகுப்பாய்வு செய்து தானாக உள்ளிடல்',
                    en: 'AI Provincial Budget Excel Analyzer & Auto-Import',
                  })}
                </span>
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                {pickLang(lang, {
                  si: 'පළාත් අයවැය ඇතුළත් .xlsx/.xls/.csv ගොනුව උඩුගත කළ පසු AI මගින් ආයතන, වැය ශීර්ෂ (Votes) සහ මුදල් ප්‍රතිපාදන ස්වයංක්‍රීයව හඳුනාගෙන පද්ධතියට ඇතුළත් කිරීමට සූදානම් කරයි.',
                  ta: 'மாகாண வரவு செலவு .xlsx/.xls/.csv கோப்பைப் பதிவேற்றினால் AI மூலம் நிறுவனங்கள், வாக்குப்பணங்கள் மற்றும் நிதி ஒதுக்கீடுகள் தானாகப் பிரித்தெடுக்கப்படும்.',
                  en: 'Upload the Provincial Budget Excel workbook. Gemini AI extracts Vote numbers, expenditure codes, LKR allocations, and automatically matches them to Uva institutions for review and one-click import.',
                })}
              </p>
            </div>

            <button
              type="button"
              onClick={handleDownloadSampleExcel}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#0B1F3A]" />
              <span>
                {pickLang(lang, {
                  si: 'නියැදි අයවැය Excel (.xlsx)',
                  ta: 'மாதிரி வரவு செலவு Excel (.xlsx)',
                  en: 'Sample Budget Template (.xlsx)',
                })}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-end gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t.portal.financialYear}
              </label>
              <select
                value={aiTargetFyId}
                onChange={(e) => setAiTargetFyId(e.target.value)}
                className="px-3 py-2 text-sm border border-slate-300 rounded bg-white font-mono-num"
              >
                {years.map((y) => (
                  <option key={y.id} value={y.id}>
                    FY {y.yearCode} {y.isClosed ? '(Closed)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer">
              <FileUp className="w-4 h-4 text-amber-300" />
              <span>
                {aiAnalyzing
                  ? pickLang(lang, {
                      si: 'AI මගින් Excel විශ්ලේෂණය වෙමින්...',
                      ta: 'AI Excel ஐ பகுப்பாய்வு செய்கிறது...',
                      en: 'Analyzing Excel with AI...',
                    })
                  : aiFilename ||
                    pickLang(lang, {
                      si: 'පළාත් අයවැය Excel තෝරන්න (.xlsx/.xls/.csv)',
                      ta: 'மாகாண வரவு செலவு Excel ஐத் தேர்ந்தெடுக்கவும்',
                      en: 'Upload Provincial Budget Excel (.xlsx/.xls/.csv)',
                    })}
              </span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                disabled={aiAnalyzing}
                onChange={handleAnalyzeBudgetExcel}
                className="hidden"
              />
            </label>

            {aiRows.length > 0 && (
              <span className="text-xs font-mono-num text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded">
                {aiRows.length}{' '}
                {pickLang(lang, { si: 'වැය ශීර්ෂ හඳුනාගන්නා ලදී', ta: 'வாக்குப்பணங்கள் கண்டறியப்பட்டன', en: 'votes extracted' })} ·{' '}
                {formatLkr(
                  addMoney(...aiRows.map((r) => addMoney(r.originalAllocation, r.additionalAllocation))),
                )}
              </span>
            )}
          </div>

          {aiSummary && (
            <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded text-xs text-emerald-950 space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                <span>
                  {pickLang(lang, {
                    si: 'AI විශ්ලේෂණ සාරාංශය',
                    ta: 'AI பகுப்பாய்வுச் சுருக்கம்',
                    en: 'AI Extraction Summary',
                  })}
                  {aiSummary.sheets.length > 0 ? ` (${aiSummary.sheets.join(', ')})` : ''}
                </span>
              </div>
              <p>{pickLang(lang, { si: aiSummary.si, ta: aiSummary.ta, en: aiSummary.en })}</p>
            </div>
          )}

          {aiRows.length > 0 && (
            <div className="space-y-4">
              <div className="overflow-x-auto border border-slate-200 rounded">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2.5 px-3">
                        {pickLang(lang, { si: 'ආයතනය (AI ගැලපුම)', ta: 'நிறுவனம்', en: 'Matched Institution' })}
                      </th>
                      <th className="py-2.5 px-3">
                        {pickLang(lang, { si: 'වැය ශීර්ෂය', ta: 'வாக்கு எண்', en: 'Vote No' })}
                      </th>
                      <th className="py-2.5 px-3">
                        {pickLang(lang, { si: 'කේතය', ta: 'குறியீடு', en: 'Code' })}
                      </th>
                      <th className="py-2.5 px-3">
                        {pickLang(lang, { si: 'වර්ගය', ta: 'வகை', en: 'Category' })}
                      </th>
                      <th className="py-2.5 px-3">
                        {pickLang(lang, { si: 'විස්තරය', ta: 'விபரம்', en: 'Description' })}
                      </th>
                      <th className="py-2.5 px-3 text-right">
                        {pickLang(lang, { si: 'මුල් ප්‍රතිපාදන', ta: 'ஆரம்ப ஒதுக்கீடு', en: 'Original (LKR)' })}
                      </th>
                      <th className="py-2.5 px-3 text-right">
                        {pickLang(lang, { si: 'අතිරේක', ta: 'மேலதிகம்', en: 'Additional (LKR)' })}
                      </th>
                      <th className="py-2.5 px-3 text-center"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {aiRows.map((row, idx) => (
                      <tr
                        key={row.rowKey}
                        className={!row.institutionId ? 'bg-amber-50/70' : 'hover:bg-slate-50'}
                      >
                        <td className="py-2 px-2 min-w-[210px]">
                          <select
                            value={row.institutionId ?? ''}
                            onChange={(e) => {
                              const next = [...aiRows];
                              next[idx] = {
                                ...row,
                                institutionId: e.target.value ? Number(e.target.value) : null,
                              };
                              setAiRows(next);
                            }}
                            className={`w-full px-2 py-1.5 border rounded bg-white text-xs ${
                              !row.institutionId ? 'border-amber-500' : 'border-slate-300'
                            }`}
                          >
                            <option value="">
                              {pickLang(lang, {
                                si: `-- ආයතනය තෝරන්න (${row.institutionHint || '?'}) --`,
                                ta: `-- நிறுவனத்தைத் தேர்ந்தெடுக்கவும் (${row.institutionHint || '?'}) --`,
                                en: `-- Select Institution (${row.institutionHint || '?'}) --`,
                              })}
                            </option>
                            {institutions.map((i) => (
                              <option key={i.id} value={i.id}>
                                {i.institutionCode} - {pickLang(lang, { si: i.nameSi, ta: i.nameTa, en: i.nameEn })}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2 px-2">
                          <input
                            value={row.voteNumber}
                            onChange={(e) => {
                              const next = [...aiRows];
                              next[idx] = { ...row, voteNumber: e.target.value };
                              setAiRows(next);
                            }}
                            className="w-28 px-2 py-1.5 border border-slate-300 rounded font-mono-num"
                          />
                        </td>
                        <td className="py-2 px-2">
                          <input
                            value={row.expenditureCode}
                            onChange={(e) => {
                              const next = [...aiRows];
                              next[idx] = { ...row, expenditureCode: e.target.value };
                              setAiRows(next);
                            }}
                            className="w-20 px-2 py-1.5 border border-slate-300 rounded font-mono-num"
                          />
                        </td>
                        <td className="py-2 px-2">
                          <select
                            value={row.expenditureCategory}
                            onChange={(e) => {
                              const next = [...aiRows];
                              next[idx] = {
                                ...row,
                                expenditureCategory: e.target.value === 'Capital' ? 'Capital' : 'Recurrent',
                              };
                              setAiRows(next);
                            }}
                            className="px-2 py-1.5 border border-slate-300 rounded bg-white"
                          >
                            <option value="Recurrent">Recurrent</option>
                            <option value="Capital">Capital</option>
                          </select>
                        </td>
                        <td className="py-2 px-2 min-w-[180px]">
                          <input
                            value={row.voteDescriptionEn}
                            onChange={(e) => {
                              const next = [...aiRows];
                              next[idx] = { ...row, voteDescriptionEn: e.target.value };
                              setAiRows(next);
                            }}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded"
                          />
                        </td>
                        <td className="py-2 px-2">
                          <input
                            type="number"
                            step="0.01"
                            value={row.originalAllocation}
                            onChange={(e) => {
                              const next = [...aiRows];
                              next[idx] = { ...row, originalAllocation: e.target.value };
                              setAiRows(next);
                            }}
                            className="w-32 px-2 py-1.5 border border-slate-300 rounded text-right font-mono-num"
                          />
                        </td>
                        <td className="py-2 px-2">
                          <input
                            type="number"
                            step="0.01"
                            value={row.additionalAllocation}
                            onChange={(e) => {
                              const next = [...aiRows];
                              next[idx] = { ...row, additionalAllocation: e.target.value };
                              setAiRows(next);
                            }}
                            className="w-28 px-2 py-1.5 border border-slate-300 rounded text-right font-mono-num"
                          />
                        </td>
                        <td className="py-2 px-2 text-center">
                          <button
                            type="button"
                            onClick={() => setAiRows(aiRows.filter((_, i) => i !== idx))}
                            className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                            title="Remove row"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={aiCreateApprovedBudgets}
                    onChange={(e) => setAiCreateApprovedBudgets(e.target.checked)}
                    className="rounded border-slate-400"
                  />
                  <span>
                    {pickLang(lang, {
                      si: 'සෑම ආයතනයකම අනුමත වාර්ෂික අයවැය (Approved Annual Budgets) ද ස්වයංක්‍රීයව යාවත්කාලීන කරන්න',
                      ta: 'ஒவ்வொரு நிறுவனத்திற்கும் அங்கீகரிக்கப்பட்ட வருடாந்த வரவு செலவுத் திட்டத்தையும் தானாகப் புதுப்பிக்கவும்',
                      en: 'Also auto-create / sync Approved Annual Budgets per institution alongside Vote Allocations',
                    })}
                  </span>
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAiExcelImport(false);
                      setAiRows([]);
                      setAiSummary(null);
                    }}
                    className="px-3.5 py-2 text-xs font-medium border border-slate-300 rounded"
                  >
                    {t.portal.cancel}
                  </button>
                  <button
                    type="button"
                    disabled={aiCommitting}
                    onClick={() => void handleCommitAiExcelImport()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800 cursor-pointer disabled:opacity-60"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {aiCommitting
                        ? pickLang(lang, { si: 'ඇතුළත් වෙමින්...', ta: 'சேமிக்கிறது...', en: 'Importing...' })
                        : pickLang(lang, {
                            si: 'තහවුරු කර වැය ශීර්ෂ හා අයවැය ස්වයංක්‍රීයව ඇතුළත් කරන්න',
                            ta: 'உறுதிப்படுத்தி வாக்குகள் & வரவு செலவை தானாக இறக்குமதி செய்',
                            en: 'Confirm & Auto-Import Votes & Budgets',
                          })}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ANNUAL BUDGETS TAB */}
      {tab === 'budgets' && (
        <div className="space-y-6">
          {showBudgetForm && (
            <form
              onSubmit={handleSubmitBudget}
              className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
            >
              <h2 className="text-base font-semibold text-[#0B1F3A]">
                {pickLang(lang, {
                  si: 'වාර්ෂික අයවැය යෝජනාව',
                  ta: 'வருடாந்த வரவு செலவுத் திட்ட முன்மொழிவு படிவம்',
                  en: 'Annual Budget Proposal Form',
                })}
              </h2>
              <div className="grid sm:grid-cols-2 gap-4 text-sm">
                {user.primaryRole !== 'institution_user' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {pickLang(lang, { si: 'ආයතනය', ta: 'நிறுவனம்', en: 'Institution' })}
                    </label>
                    <select
                      value={budgetInstId}
                      onChange={(e) => setBudgetInstId(e.target.value)}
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
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t.portal.financialYear}
                  </label>
                  <select
                    value={budgetFyId}
                    onChange={(e) => setBudgetFyId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                  >
                    {years.map((y) => (
                      <option key={y.id} value={y.id}>
                        {y.yearCode}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                {budgetItems.map((it, idx) => (
                  <div
                    key={idx}
                    className="grid sm:grid-cols-6 gap-2 p-3 bg-slate-50 border border-slate-200 rounded text-xs"
                  >
                    <input
                      required
                      placeholder="Vote No"
                      value={it.voteNumber}
                      onChange={(e) => {
                        const n = [...budgetItems];
                        n[idx].voteNumber = e.target.value;
                        setBudgetItems(n);
                      }}
                      className="px-2.5 py-1.5 border border-slate-300 rounded bg-white font-mono-num"
                    />
                    <select
                      value={it.expenditureCategory}
                      onChange={(e) => {
                        const n = [...budgetItems];
                        n[idx].expenditureCategory = e.target.value;
                        setBudgetItems(n);
                      }}
                      className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                    >
                      <option value="Recurrent">Recurrent</option>
                      <option value="Capital">Capital</option>
                    </select>
                    <input
                      required
                      placeholder="Description"
                      value={it.descriptionEn}
                      onChange={(e) => {
                        const n = [...budgetItems];
                        n[idx].descriptionEn = e.target.value;
                        setBudgetItems(n);
                      }}
                      className="px-2.5 py-1.5 border border-slate-300 rounded bg-white sm:col-span-2"
                    />
                    <input
                      required
                      type="number"
                      step="0.01"
                      placeholder="Prev Year (LKR)"
                      value={it.previousYearAllocation}
                      onChange={(e) => {
                        const n = [...budgetItems];
                        n[idx].previousYearAllocation = e.target.value;
                        setBudgetItems(n);
                      }}
                      className="px-2.5 py-1.5 border border-slate-300 rounded bg-white font-mono-num"
                    />
                    <input
                      required
                      type="number"
                      step="0.01"
                      placeholder="Proposed (LKR)"
                      value={it.proposedAllocation}
                      onChange={(e) => {
                        const n = [...budgetItems];
                        n[idx].proposedAllocation = e.target.value;
                        setBudgetItems(n);
                      }}
                      className="px-2.5 py-1.5 border border-slate-300 rounded bg-white font-mono-num"
                    />
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setBudgetItems([
                      ...budgetItems,
                      {
                        voteNumber: '400-02-01',
                        expenditureCategory: 'Capital',
                        expenditureCode: '2102',
                        descriptionEn: 'Equipment & Infrastructure',
                        descriptionSi: 'උපකරණ සහ යටිතල පහසුකම්',
                        descriptionTa: 'உபகரணங்கள் மற்றும் உட்கட்டமைப்பு',
                        previousYearAllocation: '5000000.00',
                        proposedAllocation: '6000000.00',
                        justification: '',
                      },
                    ])
                  }
                  className="text-xs font-semibold text-[#0B1F3A] hover:underline"
                >
                  {pickLang(lang, {
                    si: '+ අයවැය අයිතමයක් එක් කරන්න',
                    ta: '+ வரவு செலவு வரியைச் சேர்',
                    en: '+ Add Budget Line',
                  })}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4">
                <input
                  placeholder={pickLang(lang, {
                    si: 'සමස්ත අයවැය සාධාරණීකරණය',
                    ta: 'மொத்த வரவு செலவு நியாயப்படுத்தல்',
                    en: 'Overall Budget Justification',
                  })}
                  value={budgetJustification}
                  onChange={(e) => setBudgetJustification(e.target.value)}
                  className="flex-1 min-w-[220px] px-3 py-2 border border-slate-300 rounded text-sm"
                />
                <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer">
                  <FileUp className="w-4 h-4 text-[#0B1F3A]" />
                  <span>
                    {uploadingBudgetDoc
                      ? pickLang(lang, { si: 'උඩුගත වෙමින්...', ta: 'பதிவேற்றுகிறது...', en: 'Uploading...' })
                      : budgetDocFilename || t.portal.uploadDoc}
                  </span>
                  <input
                    type="file"
                    accept=".pdf,.xlsx,.xls,.csv,.zip,.png,.jpg,.jpeg"
                    onChange={handleUploadBudgetDoc}
                    className="hidden"
                  />
                </label>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowBudgetForm(false)}
                  className="px-4 py-2 text-xs font-medium border border-slate-300 rounded"
                >
                  {t.portal.cancel}
                </button>
                <button
                  type="submit"
                  disabled={uploadingBudgetDoc}
                  className="px-4 py-2 text-xs font-semibold bg-[#0B1F3A] text-white rounded hover:bg-[#14325B] cursor-pointer disabled:opacity-60"
                >
                  {t.portal.submit}
                </button>
              </div>
            </form>
          )}

          {/* Year-by-year preserved historical and current budgets */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            {loading ? (
              <div className="p-6 text-sm text-slate-500">{t.portal.loading}</div>
            ) : budgets.length === 0 ? (
              <div className="p-6 text-sm text-slate-500">{t.portal.noRecords}</div>
            ) : (
              <table className="w-full text-left border-collapse text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-3 px-4">
                      {pickLang(lang, { si: 'වර්ෂය', ta: 'ஆண்டு', en: 'Year' })}
                    </th>
                    <th className="py-3 px-4">
                      {pickLang(lang, { si: 'ආයතනය', ta: 'நிறுவனம்', en: 'Institution' })}
                    </th>
                    <th className="py-3 px-4 text-right">
                      {pickLang(lang, { si: 'පෙර වර්ෂය', ta: 'முந்தைய ஆண்டு', en: 'Previous Year' })}
                    </th>
                    <th className="py-3 px-4 text-right">
                      {pickLang(lang, { si: 'යෝජිත අයවැය', ta: 'முன்மொழியப்பட்டது', en: 'Proposed' })}
                    </th>
                    <th className="py-3 px-4 text-right">
                      {pickLang(lang, { si: 'අනුමත අයවැය', ta: 'அனுமதிக்கப்பட்டது', en: 'Approved' })}
                    </th>
                    <th className="py-3 px-4">
                      {pickLang(lang, { si: 'තත්ත්වය', ta: 'நிலை', en: 'Status' })}
                    </th>
                    <th className="py-3 px-4 text-right">
                      {pickLang(lang, { si: 'ක්‍රියා', ta: 'செயல்கள்', en: 'Actions' })}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {budgets.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono-num font-bold text-[#0B1F3A]">
                        {b.yearCode}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">
                          {pickLang(lang, {
                            si: b.institutionNameSi,
                            ta: b.institutionNameTa,
                            en: b.institutionNameEn,
                          })}
                        </div>
                        <div className="text-xs text-slate-500 font-mono-num">
                          {b.institutionCode} · {b.items.length} votes
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num text-xs text-slate-600">
                        {formatLkr(b.totalPreviousAllocation, false)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num text-xs font-medium">
                        {formatLkr(b.totalProposedAllocation, false)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num text-xs font-semibold text-emerald-700">
                        {formatLkr(b.totalApprovedAllocation, false)}
                      </td>
                      <td className="py-3 px-4">
                        <StatusIndicator status={b.status} lang={lang} />
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                        {b.documentId && (
                          <button
                            type="button"
                            onClick={() =>
                              handleDownloadDocument(
                                b.documentId!,
                                b.documentFilename || `annual_budget_${b.yearCode}_${b.id}.zip`,
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-300 rounded text-slate-700 hover:bg-slate-100 cursor-pointer"
                            title={t.portal.downloadDoc}
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>{pickLang(lang, { si: 'ගොනුව', ta: 'கோப்பு', en: 'File' })}</span>
                          </button>
                        )}
                        {isOfficerOrAdmin && (
                          <button
                            type="button"
                            onClick={() => {
                              setReviewBudget(b);
                              setRecommendations(b.recommendations || '');
                            }}
                            className="px-2.5 py-1 text-xs font-semibold bg-[#0B1F3A] text-white rounded cursor-pointer"
                          >
                            {pickLang(lang, { si: 'සමාලෝචනය', ta: 'மீளாய்வு', en: 'Review' })}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* VOTE ALLOCATIONS & EXPENDITURE TAB */}
      {tab === 'votes' && (
        <div className="space-y-6">
          {showNewVoteForm && isOfficerOrAdmin && (
            <form
              onSubmit={handleCreateVote}
              className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
            >
              <h2 className="text-base font-semibold text-[#0B1F3A]">
                {pickLang(lang, {
                  si: 'නව වැය ශීර්ෂ ප්‍රතිපාදන සටහන',
                  ta: 'வாக்குப்பண ஒதுக்கீட்டை உருவாக்கு',
                  en: 'Create Vote Allocation',
                })}
              </h2>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
                <select
                  value={newVote.institutionId}
                  onChange={(e) => setNewVote({ ...newVote, institutionId: e.target.value })}
                  className="px-3 py-2 border border-slate-300 rounded bg-white"
                >
                  {institutions.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.institutionCode} - {pickLang(lang, { si: i.nameSi, ta: i.nameTa, en: i.nameEn })}
                    </option>
                  ))}
                </select>
                <input
                  required
                  placeholder="Vote Number (e.g. 400-01-01)"
                  value={newVote.voteNumber}
                  onChange={(e) => setNewVote({ ...newVote, voteNumber: e.target.value })}
                  className="px-3 py-2 border border-slate-300 rounded font-mono-num"
                />
                <input
                  required
                  placeholder="Expenditure Code (e.g. 1001)"
                  value={newVote.expenditureCode}
                  onChange={(e) => setNewVote({ ...newVote, expenditureCode: e.target.value })}
                  className="px-3 py-2 border border-slate-300 rounded font-mono-num"
                />
                <input
                  required
                  placeholder="Vote Description (English)"
                  value={newVote.voteDescriptionEn}
                  onChange={(e) => setNewVote({ ...newVote, voteDescriptionEn: e.target.value })}
                  className="px-3 py-2 border border-slate-300 rounded"
                />
                <input
                  placeholder="Vote Description (Sinhala)"
                  value={newVote.voteDescriptionSi}
                  onChange={(e) => setNewVote({ ...newVote, voteDescriptionSi: e.target.value })}
                  className="px-3 py-2 border border-slate-300 rounded"
                />
                <input
                  placeholder="Vote Description (Tamil)"
                  value={newVote.voteDescriptionTa}
                  onChange={(e) => setNewVote({ ...newVote, voteDescriptionTa: e.target.value })}
                  className="px-3 py-2 border border-slate-300 rounded"
                />
                <input
                  required
                  type="number"
                  step="0.01"
                  placeholder="Original Allocation (LKR)"
                  value={newVote.originalAllocation}
                  onChange={(e) => setNewVote({ ...newVote, originalAllocation: e.target.value })}
                  className="px-3 py-2 border border-slate-300 rounded font-mono-num"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewVoteForm(false)}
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
          )}

          {/* Vote Utilization Visual Summary */}
          {votes.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0B1F3A] mb-3">
                <BarChart3 className="w-4 h-4 text-[#B47B09]" />
                <span>
                  {pickLang(lang, {
                    si: 'වැය ශීර්ෂ වියදම් ප්‍රතිශත නිරීක්ෂණය',
                    ta: 'வாக்குப்பண செலவினப் பயன்பாட்டு மேற்பார்வை',
                    en: 'Vote Expenditure Utilization Overview',
                  })}
                </span>
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {votes.slice(0, 8).map((v) => (
                  <div key={v.id} className="p-3 bg-slate-50 border border-slate-200 rounded">
                    <div className="flex items-center justify-between text-xs font-mono-num">
                      <span className="font-semibold text-[#0B1F3A]">
                        {v.institutionCode} · {v.voteNumber}
                      </span>
                      <span
                        className={
                          v.utilizationPercent >= 85 ? 'text-rose-700 font-bold' : 'text-slate-700'
                        }
                      >
                        {v.utilizationPercent}%
                      </span>
                    </div>
                    <div className="mt-1.5 w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          v.utilizationPercent >= 85 ? 'bg-rose-600' : 'bg-[#0B1F3A]'
                        }`}
                        style={{ width: `${Math.min(100, v.utilizationPercent)}%` }}
                      />
                    </div>
                    <div className="mt-1.5 text-[11px] text-slate-500 font-mono-num">
                      {pickLang(lang, { si: 'ශේෂය', ta: 'மீதி', en: 'Bal' })}: {formatLkr(v.remainingBalance)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-3">
                    {pickLang(lang, {
                      si: 'ආයතනය / වැය ශීර්ෂය',
                      ta: 'நிறுவனம் / வாக்குப்பணம்',
                      en: 'Institution / Vote',
                    })}
                  </th>
                  <th className="py-3 px-3 text-right">
                    {pickLang(lang, { si: 'මුල් ප්‍රතිපාදන', ta: 'ஆரம்ப ஒதுக்கீடு', en: 'Original' })}
                  </th>
                  <th className="py-3 px-3 text-right">
                    {pickLang(lang, { si: 'අතිරේක', ta: 'மேலதிகம்', en: 'Additional' })}
                  </th>
                  <th className="py-3 px-3 text-right">
                    {pickLang(lang, { si: 'සංශෝධිත', ta: 'திருத்தப்பட்டது', en: 'Revised' })}
                  </th>
                  <th className="py-3 px-3 text-right">
                    {pickLang(lang, { si: 'නිදහස් කළ', ta: 'விடுவிக்கப்பட்டது', en: 'Released' })}
                  </th>
                  <th className="py-3 px-3 text-right">
                    {pickLang(lang, { si: 'වියදම', ta: 'செலவினம்', en: 'Expenditure' })}
                  </th>
                  <th className="py-3 px-3 text-right">
                    {pickLang(lang, { si: 'ඉතිරි ශේෂය', ta: 'மீதி இருப்பு', en: 'Remaining' })}
                  </th>
                  <th className="py-3 px-3 text-right">
                    {pickLang(lang, { si: 'ක්‍රියා', ta: 'செயல்கள்', en: 'Actions' })}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {votes.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-50">
                    <td className="py-3 px-3">
                      <div className="font-semibold text-[#0B1F3A] font-mono-num">
                        {v.institutionCode} · {v.voteNumber} ({v.expenditureCode})
                      </div>
                      <div className="text-slate-600 truncate max-w-[240px]">
                        {pickLang(lang, {
                          si: v.voteDescriptionSi,
                          ta: v.voteDescriptionTa,
                          en: v.voteDescriptionEn,
                        })}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num">
                      {formatLkr(v.originalAllocation, false)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num text-sky-700">
                      {formatLkr(v.additionalAllocation, false)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num font-semibold text-slate-900">
                      {formatLkr(v.revisedAllocation, false)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num text-slate-600">
                      {formatLkr(v.amountReleased, false)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num text-amber-800">
                      {formatLkr(v.expenditureRecorded, false)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num font-bold text-emerald-700">
                      {formatLkr(v.remainingBalance, false)}
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap space-x-1.5">
                      <button
                        type="button"
                        onClick={() => setExpVoteTarget(v)}
                        className="inline-flex items-center gap-1 px-2 py-1 border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                      >
                        <Receipt className="w-3 h-3" />
                        <span>{pickLang(lang, { si: '+ වියදම්', ta: '+ செலவு', en: '+ Exp' })}</span>
                      </button>
                      {isOfficerOrAdmin && (
                        <button
                          type="button"
                          onClick={() => setAdjustVoteTarget(v)}
                          className="inline-flex items-center gap-1 px-2 py-1 bg-[#0B1F3A] text-white rounded cursor-pointer"
                        >
                          <SlidersHorizontal className="w-3 h-3" />
                          <span>
                            {pickLang(lang, { si: 'සංශෝධන', ta: 'திருத்தம்', en: 'Adjust' })}
                          </span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div id="fr66-transfers">
            <Fr66TransferPanel
              lang={lang}
              user={user}
              years={years}
              selectedYearId={selectedYearId}
              institutions={institutions}
              votes={votes}
              isOfficerOrAdmin={isOfficerOrAdmin}
              onVotesUpdated={loadData}
            />
          </div>
        </div>
      )}

      {/* Review Annual Budget Modal */}
      {reviewBudget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-semibold text-[#0B1F3A]">
              {pickLang(lang, {
                si: 'වාර්ෂික අයවැය සමාලෝචනය',
                ta: 'வருடாந்த வரவு செலவுத் திட்ட மீளாய்வு',
                en: 'Review Annual Budget',
              })}{' '}
              · {reviewBudget.yearCode}
            </h3>
            <p className="text-xs text-slate-600">
              {reviewBudget.institutionCode} ·{' '}
              {pickLang(lang, { si: 'යෝජිත', ta: 'முன்மொழியப்பட்டது', en: 'Proposed' })}:{' '}
              {formatLkr(reviewBudget.totalProposedAllocation)}
            </p>
            <textarea
              rows={3}
              placeholder={pickLang(lang, {
                si: 'නිලධාරී නිර්දේශ / නිවැරදි කිරීම්...',
                ta: 'அதிகாரி பரிந்துரைகள் / திருத்தங்கள்...',
                en: 'Officer recommendations / corrections...',
              })}
              value={recommendations}
              onChange={(e) => setRecommendations(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewBudget(null)}
                className="px-3 py-2 text-xs border border-slate-300 rounded"
              >
                {t.portal.cancel}
              </button>
              <button
                type="button"
                onClick={() => handleReviewBudget('returned_for_correction')}
                className="px-3 py-2 text-xs font-semibold bg-orange-600 text-white rounded"
              >
                {t.portal.returnCorrection}
              </button>
              <button
                type="button"
                onClick={() => handleReviewBudget('approved')}
                className="px-3 py-2 text-xs font-semibold bg-emerald-700 text-white rounded"
              >
                {t.portal.approve}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Adjust Vote Modal */}
      {adjustVoteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleAdjustVote}
            className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-base font-semibold text-[#0B1F3A]">
              {pickLang(lang, {
                si: 'වැය ශීර්ෂ ප්‍රතිපාදන සංශෝධනය',
                ta: 'வாக்குப்பண ஒதுக்கீடு திருத்தம்',
                en: 'Adjust Vote Allocation',
              })}{' '}
              · {adjustVoteTarget.voteNumber}
            </h3>
            <div className="space-y-3 text-sm">
              <select
                value={adjustForm.adjustmentType}
                onChange={(e) => setAdjustForm({ ...adjustForm, adjustmentType: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                <option value="additional">
                  {pickLang(lang, {
                    si: 'අතිරේක ප්‍රතිපාදන',
                    ta: 'மேலதிக ஒதுக்கீடு',
                    en: 'Additional Allocation',
                  })}
                </option>
                <option value="virement_in">
                  {pickLang(lang, { si: 'වැය මාරු කිරීම (+)', ta: 'நிதி மாற்றம் (+)', en: 'Virement In (+)' })}
                </option>
                <option value="virement_out">
                  {pickLang(lang, { si: 'වැය මාරු කිරීම (-)', ta: 'நிதி மாற்றம் (-)', en: 'Virement Out (-)' })}
                </option>
                <option value="reduction">
                  {pickLang(lang, {
                    si: 'ප්‍රතිපාදන අඩු කිරීම (-)',
                    ta: 'ஒதுக்கீடு குறைப்பு (-)',
                    en: 'Allocation Reduction (-)',
                  })}
                </option>
              </select>
              <input
                required
                type="number"
                step="0.01"
                placeholder={pickLang(lang, { si: 'මුදල (LKR)', ta: 'தொகை (LKR)', en: 'Amount (LKR)' })}
                value={adjustForm.amount}
                onChange={(e) => setAdjustForm({ ...adjustForm, amount: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
              <input
                required
                placeholder={pickLang(lang, {
                  si: 'අධිකාරී / යොමු අංකය',
                  ta: 'அதிகார / குறிப்பு இலக்கம்',
                  en: 'Authority / Reference Number',
                })}
                value={adjustForm.referenceNumber}
                onChange={(e) => setAdjustForm({ ...adjustForm, referenceNumber: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
              <input
                required
                placeholder={pickLang(lang, {
                  si: 'සංශෝධනයට හේතුව',
                  ta: 'திருத்தத்திற்கான காரணம்',
                  en: 'Reason for adjustment',
                })}
                value={adjustForm.reason}
                onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdjustVoteTarget(null)}
                className="px-4 py-2 text-xs border border-slate-300 rounded"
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

      {/* Record Expenditure Modal */}
      {expVoteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleRecordExpenditure}
            className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-base font-semibold text-[#0B1F3A]">
              {pickLang(lang, {
                si: 'වියදම් සටහන් කිරීම',
                ta: 'செலவினத்தைப் பதிவு செய்',
                en: 'Record Expenditure',
              })}{' '}
              · {expVoteTarget.voteNumber}
            </h3>
            <p className="text-xs text-slate-600 font-mono-num">
              {pickLang(lang, { si: 'ඉතිරි ශේෂය', ta: 'மீதி இருப்பு', en: 'Remaining Balance' })}:{' '}
              {formatLkr(expVoteTarget.remainingBalance)}
            </p>
            <div className="space-y-3 text-sm">
              <input
                required
                type="number"
                min="1"
                max="12"
                placeholder={pickLang(lang, { si: 'මාසය (1-12)', ta: 'மாதம் (1-12)', en: 'Month (1-12)' })}
                value={expForm.month}
                onChange={(e) => setExpForm({ ...expForm, month: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
              <input
                required
                type="number"
                step="0.01"
                placeholder={pickLang(lang, {
                  si: 'වියදම් මුදල (LKR)',
                  ta: 'செலவினத் தொகை (LKR)',
                  en: 'Expenditure Amount (LKR)',
                })}
                value={expForm.amount}
                onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
              <input
                required
                placeholder={pickLang(lang, {
                  si: 'වවුචර අංකය',
                  ta: 'வவுச்சர் இலக்கம்',
                  en: 'Voucher Number',
                })}
                value={expForm.voucherNumber}
                onChange={(e) => setExpForm({ ...expForm, voucherNumber: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono-num"
              />
              <input
                placeholder={pickLang(lang, { si: 'විස්තරය', ta: 'விபரம்', en: 'Description' })}
                value={expForm.description}
                onChange={(e) => setExpForm({ ...expForm, description: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setExpVoteTarget(null)}
                className="px-4 py-2 text-xs border border-slate-300 rounded"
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
    </div>
  );
};

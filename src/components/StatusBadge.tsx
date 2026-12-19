import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileCheck2,
  MinusCircle,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { translations, type Lang } from '../i18n/translations.ts';

interface StatusBadgeProps {
  status: string;
  lang: Lang;
}

/**
 * Renders semantic status using explicit icon + clear text label without candy pill capsules.
 */
export const StatusIndicator: React.FC<StatusBadgeProps> = ({ status, lang }) => {
  const dict = translations[lang].statuses as Record<string, string>;
  const label = dict[status] || status.replace(/_/g, ' ');

  let colorClass = 'text-slate-600';
  let Icon = MinusCircle;

  switch (status) {
    case 'approved':
    case 'active':
      colorClass = 'text-emerald-700';
      Icon = CheckCircle2;
      break;
    case 'submitted':
    case 'resubmitted':
    case 'documents_submitted':
      colorClass = 'text-sky-700';
      Icon = FileCheck2;
      break;
    case 'feasible':
      colorClass = 'text-teal-700';
      Icon = CheckCircle2;
      break;
    case 'under_review':
    case 'partially_approved':
    case 'pending_feasibility':
      colorClass = 'text-amber-700';
      Icon = Clock;
      break;
    case 'returned_for_correction':
    case 'not_feasible':
      colorClass = 'text-orange-700';
      Icon = RotateCcw;
      break;
    case 'rejected':
    case 'not_submitted':
    case 'inactive':
      colorClass = 'text-rose-700';
      Icon = status === 'not_submitted' ? AlertTriangle : XCircle;
      break;
    default:
      colorClass = 'text-slate-600';
  }

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${colorClass}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
};

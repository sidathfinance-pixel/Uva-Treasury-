/**
 * Decimal-safe monetary arithmetic for LKR (Sri Lankan Rupees).
 * Converts decimal strings/numbers into integer cents (1 LKR = 100 cents)
 * to avoid IEEE-754 floating-point precision drift.
 */

export function toCents(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const raw = typeof value === 'number' ? value.toFixed(2) : String(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(raw)) {
    throw new Error(`Invalid monetary amount: "${raw}"`);
  }
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [whole, frac = ''] = unsigned.split('.');
  const paddedFrac = (frac + '00').slice(0, 2);
  const cents = Number(whole) * 100 + Number(paddedFrac);
  return negative ? -cents : cents;
}

export function fromCents(cents: number): string {
  const rounded = Math.round(cents);
  const negative = rounded < 0;
  const abs = Math.abs(rounded);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

export function addMoney(...values: Array<string | number | null | undefined>): string {
  const totalCents = values.reduce<number>((sum, val) => sum + toCents(val), 0);
  return fromCents(totalCents);
}

export function subtractMoney(
  a: string | number | null | undefined,
  b: string | number | null | undefined,
): string {
  return fromCents(toCents(a) - toCents(b));
}

export function compareMoney(
  a: string | number | null | undefined,
  b: string | number | null | undefined,
): number {
  const diff = toCents(a) - toCents(b);
  if (diff < 0) return -1;
  if (diff > 0) return 1;
  return 0;
}

export function formatLkr(
  value: string | number | null | undefined,
  showCurrency = true,
): string {
  const cents = toCents(value);
  const num = cents / 100;
  const formatted = num.toLocaleString('en-LK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return showCurrency ? `LKR ${formatted}` : formatted;
}

export function computeVoteBalances(params: {
  originalAllocation: string | number;
  additionalAllocation: string | number;
  expenditureRecorded: string | number;
}): {
  revisedAllocation: string;
  remainingBalance: string;
  utilizationPercent: number;
} {
  const revisedCents = toCents(params.originalAllocation) + toCents(params.additionalAllocation);
  const expenditureCents = toCents(params.expenditureRecorded);
  const remainingCents = revisedCents - expenditureCents;
  const utilizationPercent =
    revisedCents > 0 ? Math.round((expenditureCents / revisedCents) * 10000) / 100 : 0;

  return {
    revisedAllocation: fromCents(revisedCents),
    remainingBalance: fromCents(remainingCents),
    utilizationPercent,
  };
}

export function computeReconciledBalance(params: {
  bankStatementBalance: string | number;
  unpresentedCheques: string | number;
  unrealizedDeposits: string | number;
}): string {
  const stmt = toCents(params.bankStatementBalance);
  const unpresented = toCents(params.unpresentedCheques);
  const unrealized = toCents(params.unrealizedDeposits);
  return fromCents(stmt - unpresented + unrealized);
}

export type Fr66TransferMode = 'one_to_one' | 'one_to_many' | 'many_to_one' | 'many_to_many';

export interface Fr66LineInput {
  voteAllocationId: number;
  amount: string | number;
  remarks?: string;
}

export interface Fr66ValidationResult {
  valid: boolean;
  error?: string;
  totalFrom: string;
  totalTo: string;
  transferMode: Fr66TransferMode;
  normalizedFrom: Array<{ voteAllocationId: number; amount: string; amountCents: number; remarks: string }>;
  normalizedTo: Array<{ voteAllocationId: number; amount: string; amountCents: number; remarks: string }>;
}

/**
 * Validates FR 66 virement From->To vote transfer lines (supports 1->1, 1->N, N->1, N->M).
 * Ensures positive integer-cent amounts, no duplicate or overlapping votes, and exact sum balance.
 */
export function validateFr66Items(
  fromItems: Fr66LineInput[],
  toItems: Fr66LineInput[],
): Fr66ValidationResult {
  if (!Array.isArray(fromItems) || fromItems.length === 0) {
    return {
      valid: false,
      error: 'At least one source ("From") vote is required.',
      totalFrom: '0.00',
      totalTo: '0.00',
      transferMode: 'one_to_one',
      normalizedFrom: [],
      normalizedTo: [],
    };
  }
  if (!Array.isArray(toItems) || toItems.length === 0) {
    return {
      valid: false,
      error: 'At least one destination ("To") vote is required.',
      totalFrom: '0.00',
      totalTo: '0.00',
      transferMode: 'one_to_one',
      normalizedFrom: [],
      normalizedTo: [],
    };
  }

  const fromIds = new Set<number>();
  const toIds = new Set<number>();
  const normalizedFrom: Fr66ValidationResult['normalizedFrom'] = [];
  const normalizedTo: Fr66ValidationResult['normalizedTo'] = [];

  let fromCentsSum = 0;
  for (const item of fromItems) {
    const id = Number(item.voteAllocationId);
    if (!Number.isInteger(id) || id <= 0) {
      return {
        valid: false,
        error: 'Each source ("From") line must reference a valid vote allocation.',
        totalFrom: '0.00',
        totalTo: '0.00',
        transferMode: 'one_to_one',
        normalizedFrom: [],
        normalizedTo: [],
      };
    }
    if (fromIds.has(id)) {
      return {
        valid: false,
        error: 'Duplicate vote selected in source ("From") votes list.',
        totalFrom: '0.00',
        totalTo: '0.00',
        transferMode: 'one_to_one',
        normalizedFrom: [],
        normalizedTo: [],
      };
    }
    fromIds.add(id);

    let cents = 0;
    try {
      cents = toCents(item.amount);
    } catch {
      return {
        valid: false,
        error: 'Invalid monetary amount in source ("From") votes.',
        totalFrom: '0.00',
        totalTo: '0.00',
        transferMode: 'one_to_one',
        normalizedFrom: [],
        normalizedTo: [],
      };
    }
    if (cents <= 0) {
      return {
        valid: false,
        error: 'Every source ("From") vote transfer amount must be greater than zero.',
        totalFrom: '0.00',
        totalTo: '0.00',
        transferMode: 'one_to_one',
        normalizedFrom: [],
        normalizedTo: [],
      };
    }
    fromCentsSum += cents;
    normalizedFrom.push({
      voteAllocationId: id,
      amount: fromCents(cents),
      amountCents: cents,
      remarks: String(item.remarks || '').trim(),
    });
  }

  let toCentsSum = 0;
  for (const item of toItems) {
    const id = Number(item.voteAllocationId);
    if (!Number.isInteger(id) || id <= 0) {
      return {
        valid: false,
        error: 'Each destination ("To") line must reference a valid vote allocation.',
        totalFrom: fromCents(fromCentsSum),
        totalTo: '0.00',
        transferMode: 'one_to_one',
        normalizedFrom,
        normalizedTo: [],
      };
    }
    if (toIds.has(id)) {
      return {
        valid: false,
        error: 'Duplicate vote selected in destination ("To") votes list.',
        totalFrom: fromCents(fromCentsSum),
        totalTo: '0.00',
        transferMode: 'one_to_one',
        normalizedFrom,
        normalizedTo: [],
      };
    }
    if (fromIds.has(id)) {
      return {
        valid: false,
        error: 'The same vote allocation cannot appear in both "From" and "To" sides of an FR 66 transfer.',
        totalFrom: fromCents(fromCentsSum),
        totalTo: '0.00',
        transferMode: 'one_to_one',
        normalizedFrom,
        normalizedTo: [],
      };
    }
    toIds.add(id);

    let cents = 0;
    try {
      cents = toCents(item.amount);
    } catch {
      return {
        valid: false,
        error: 'Invalid monetary amount in destination ("To") votes.',
        totalFrom: fromCents(fromCentsSum),
        totalTo: '0.00',
        transferMode: 'one_to_one',
        normalizedFrom,
        normalizedTo: [],
      };
    }
    if (cents <= 0) {
      return {
        valid: false,
        error: 'Every destination ("To") vote transfer amount must be greater than zero.',
        totalFrom: fromCents(fromCentsSum),
        totalTo: '0.00',
        transferMode: 'one_to_one',
        normalizedFrom,
        normalizedTo: [],
      };
    }
    toCentsSum += cents;
    normalizedTo.push({
      voteAllocationId: id,
      amount: fromCents(cents),
      amountCents: cents,
      remarks: String(item.remarks || '').trim(),
    });
  }

  const transferMode: Fr66TransferMode =
    normalizedFrom.length === 1 && normalizedTo.length === 1
      ? 'one_to_one'
      : normalizedFrom.length === 1 && normalizedTo.length > 1
      ? 'one_to_many'
      : normalizedFrom.length > 1 && normalizedTo.length === 1
      ? 'many_to_one'
      : 'many_to_many';

  if (fromCentsSum !== toCentsSum) {
    return {
      valid: false,
      error: `FR 66 transfer is unbalanced: Total From (LKR ${fromCents(fromCentsSum)}) must equal Total To (LKR ${fromCents(toCentsSum)}).`,
      totalFrom: fromCents(fromCentsSum),
      totalTo: fromCents(toCentsSum),
      transferMode,
      normalizedFrom,
      normalizedTo,
    };
  }

  return {
    valid: true,
    totalFrom: fromCents(fromCentsSum),
    totalTo: fromCents(toCentsSum),
    transferMode,
    normalizedFrom,
    normalizedTo,
  };
}

const ZIP_MIME_TYPES = new Set([
  'application/zip',
  'application/x-zip-compressed',
  'multipart/x-zip',
  'application/x-compressed',
]);

export function isValidZipDocumentMeta(params: {
  originalFilename?: string | null;
  storedFilename?: string | null;
  mimeType?: string | null;
}): boolean {
  const orig = String(params.originalFilename || '').trim().toLowerCase();
  const stored = String(params.storedFilename || '').trim().toLowerCase();
  const mime = String(params.mimeType || '').trim().toLowerCase();
  if (!orig.endsWith('.zip')) return false;
  if (stored && !stored.endsWith('.zip')) return false;
  if (mime && !ZIP_MIME_TYPES.has(mime) && mime !== 'application/octet-stream') return false;
  return true;
}


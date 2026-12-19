import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addMoney,
  compareMoney,
  computeReconciledBalance,
  computeVoteBalances,
  fromCents,
  isValidZipDocumentMeta,
  subtractMoney,
  toCents,
  validateFr66Items,
} from '../src/lib/financial.ts';
import {
  detectSuspiciousSessionContext,
  hashPassword,
  hasPermission,
  resolveScopedInstitutionId,
  verifyPassword,
  type DbUserRecord,
} from '../src/middleware/auth.ts';
import { getMonthName, pickLang, translations } from '../src/i18n/translations.ts';
import {
  ALL_REPORT_REQUIREMENT_KEYS,
  computeCompliancePercent,
  isReportRequired,
  normalizeRequiredReports,
  resolveReportKeyFromModule,
} from '../src/lib/reportRequirements.ts';

test('Decimal LKR arithmetic avoids floating-point drift', () => {
  assert.equal(addMoney('0.10', '0.20'), '0.30');
  assert.equal(addMoney('12500000.55', '3450000.45'), '15950001.00');
  assert.equal(subtractMoney('1000.00', '333.33'), '666.67');
  assert.equal(toCents('99.99'), 9999);
  assert.equal(fromCents(-1505), '-15.05');
  assert.equal(compareMoney('500.00', '499.99'), 1);
});

test('Vote allocation revised & remaining balance calculations', () => {
  const calc = computeVoteBalances({
    originalAllocation: '24000000.00',
    additionalAllocation: '1500000.50',
    expenditureRecorded: '10500000.25',
  });
  assert.equal(calc.revisedAllocation, '25500000.50');
  assert.equal(calc.remainingBalance, '15000000.25');
});

test('Bank reconciliation balance calculation', () => {
  const reconciled = computeReconciledBalance({
    bankStatementBalance: '5000000.00',
    unpresentedCheques: '250000.50',
    unrealizedDeposits: '75000.25',
  });
  assert.equal(reconciled, '4824999.75');
});

test('Institution-level data isolation strictly blocks cross-institution access', () => {
  const instUser: DbUserRecord = {
    id: 10,
    uid: 'uid-inst-1',
    email: 'acct@inst1.uva.gov.lk',
    fullName: 'Inst 1 Accountant',
    designation: 'Accountant',
    telephone: '',
    institutionId: 4,
    primaryRole: 'institution_user',
    customPermissions: [],
    isActive: true,
    preferredLanguage: 'si',
  };

  // Accessing own institution succeeds
  const ownScope = resolveScopedInstitutionId(instUser, 4);
  assert.equal(ownScope.allowed, true);
  if (ownScope.allowed) assert.equal(ownScope.institutionId, 4);

  // Omitting institutionId locks to own institution 4
  const defaultScope = resolveScopedInstitutionId(instUser, undefined);
  assert.equal(defaultScope.allowed, true);
  if (defaultScope.allowed) assert.equal(defaultScope.institutionId, 4);

  // Attempting to tamper URL/query with institutionId=5 is strictly blocked
  const tamperedScope = resolveScopedInstitutionId(instUser, 5);
  assert.equal(tamperedScope.allowed, false);
});

test('RBAC permission enforcement restricts institution users from review/allocation mutations', () => {
  const instUser: DbUserRecord = {
    id: 10,
    uid: 'uid-inst-1',
    email: 'acct@inst1.uva.gov.lk',
    fullName: 'Inst 1 Accountant',
    designation: 'Accountant',
    telephone: '',
    institutionId: 4,
    primaryRole: 'institution_user',
    customPermissions: [],
    isActive: true,
    preferredLanguage: 'si',
  };

  assert.equal(hasPermission(instUser, 'submit_institutional_data'), true);
  assert.equal(hasPermission(instUser, 'review_bank_reconciliation'), false);
  assert.equal(hasPermission(instUser, 'record_cash_release'), false);
  assert.equal(hasPermission(instUser, 'monitor_vote_expenditure'), false);
  assert.equal(hasPermission(instUser, 'manage_users'), false);

  const fmoRestricted: DbUserRecord = {
    ...instUser,
    id: 11,
    institutionId: null,
    primaryRole: 'financial_officer',
    customPermissions: ['review_bank_reconciliation'],
  };
  assert.equal(hasPermission(fmoRestricted, 'review_bank_reconciliation'), true);
  assert.equal(hasPermission(fmoRestricted, 'record_cash_release'), false);
});

test('Trilingual Sinhala, Tamil, and English dictionary parity and helpers', () => {
  function collectKeys(obj: Record<string, unknown>, prefix = ''): string[] {
    return Object.entries(obj).flatMap(([k, v]) => {
      const path = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        return collectKeys(v as Record<string, unknown>, path);
      }
      return [path];
    });
  }

  const siKeys = collectKeys(translations.si as unknown as Record<string, unknown>).sort();
  const taKeys = collectKeys(translations.ta as unknown as Record<string, unknown>).sort();
  const enKeys = collectKeys(translations.en as unknown as Record<string, unknown>).sort();

  assert.deepEqual(taKeys, siKeys);
  assert.deepEqual(enKeys, siKeys);

  assert.equal(getMonthName(1, 'ta'), 'ஜனவரி');
  assert.equal(getMonthName(12, 'ta'), 'டிசம்பர்');
  assert.equal(
    pickLang('ta', { si: 'සිංහල', ta: 'தமிழ்', en: 'English' }),
    'தமிழ்',
  );
  assert.equal(
    pickLang('ta', { si: 'සිංහල', ta: '', en: 'English' }),
    'English',
  );
});

test('FR 66 virement validation supports 1->N, N->1, N->M and enforces balance & non-overlap', () => {
  // 1 -> Many
  const oneToMany = validateFr66Items(
    [{ voteAllocationId: 1, amount: '500000.00' }],
    [
      { voteAllocationId: 2, amount: '300000.00' },
      { voteAllocationId: 3, amount: '200000.00' },
    ],
  );
  assert.equal(oneToMany.valid, true);
  assert.equal(oneToMany.transferMode, 'one_to_many');
  assert.equal(oneToMany.totalFrom, '500000.00');

  // Many -> 1
  const manyToOne = validateFr66Items(
    [
      { voteAllocationId: 1, amount: '125000.25' },
      { voteAllocationId: 2, amount: '274999.75' },
    ],
    [{ voteAllocationId: 4, amount: '400000.00' }],
  );
  assert.equal(manyToOne.valid, true);
  assert.equal(manyToOne.transferMode, 'many_to_one');
  assert.equal(manyToOne.totalTo, '400000.00');

  // Many -> Many
  const manyToMany = validateFr66Items(
    [
      { voteAllocationId: 1, amount: '100000.00' },
      { voteAllocationId: 2, amount: '250000.00' },
    ],
    [
      { voteAllocationId: 3, amount: '150000.00' },
      { voteAllocationId: 4, amount: '200000.00' },
    ],
  );
  assert.equal(manyToMany.valid, true);
  assert.equal(manyToMany.transferMode, 'many_to_many');

  // Reject unbalanced totals
  const unbalanced = validateFr66Items(
    [{ voteAllocationId: 1, amount: '500000.00' }],
    [{ voteAllocationId: 2, amount: '499999.99' }],
  );
  assert.equal(unbalanced.valid, false);

  // Reject overlapping vote on From and To
  const overlapping = validateFr66Items(
    [{ voteAllocationId: 1, amount: '100000.00' }],
    [
      { voteAllocationId: 1, amount: '50000.00' },
      { voteAllocationId: 2, amount: '50000.00' },
    ],
  );
  assert.equal(overlapping.valid, false);
});

test('Password hashing uses unique random salt and verifies securely', () => {
  const h1 = hashPassword('UvaCouncil#2026');
  const h2 = hashPassword('UvaCouncil#2026');
  assert.notEqual(h1, h2);
  assert.equal(h1.startsWith('scrypt$'), true);
  assert.equal(verifyPassword('UvaCouncil#2026', h1), true);
  assert.equal(verifyPassword('WrongPassword!', h1), false);
  assert.equal(verifyPassword('UvaCouncil#2026', 'invalid-format'), false);
});

test('Suspicious session heuristics trigger step-up challenge on IP, browser, or failed attempts', () => {
  const baseSession = {
    id: 1,
    userId: 5,
    tokenHash: 'abc',
    rememberDevice: true,
    deviceSignature: 'Win32|si|Asia/Colombo|1920x1080',
    ipAddress: '192.168.10.22',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0 Safari/537.36',
    stepUpRequired: false,
    stepUpReason: '',
    lastVerifiedAt: new Date(),
    lastActiveAt: new Date(),
    expiresAt: new Date(Date.now() + 86400_000),
    revokedAt: null,
    createdAt: new Date(),
  };

  const baseUser = {
    id: 5,
    uid: null,
    username: 'badulla.acct',
    passwordHash: 'scrypt$00$00',
    email: 'acct@badulla.uva.gov.lk',
    fullName: 'Test Officer',
    designation: 'Accountant',
    telephone: '',
    institutionId: 1,
    requestedInstitutionId: 1,
    requestedRole: 'institution_user',
    registrationNote: '',
    approvalStatus: 'approved',
    primaryRole: 'institution_user',
    customPermissions: [],
    isActive: true,
    preferredLanguage: 'si',
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastLoginAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  // Same subnet & browser passes cleanly
  const cleanRes = detectSuspiciousSessionContext(baseSession, baseUser, {
    ip: '192.168.10.99',
    headers: {
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36',
      'x-device-signature': 'Win32|si|Asia/Colombo|1920x1080',
    },
  } as never);
  assert.equal(cleanRes.suspicious, false);

  // Changed IP prefix triggers challenge
  const ipChanged = detectSuspiciousSessionContext(baseSession, baseUser, {
    ip: '203.94.88.12',
    headers: {
      'user-agent': baseSession.userAgent,
      'x-device-signature': baseSession.deviceSignature,
    },
  } as never);
  assert.equal(ipChanged.suspicious, true);
  assert.equal(ipChanged.reason, 'unrecognized_network_location');

  // Changed browser/OS family triggers challenge
  const uaChanged = detectSuspiciousSessionContext(baseSession, baseUser, {
    ip: baseSession.ipAddress,
    headers: {
      'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/130.0',
      'x-device-signature': baseSession.deviceSignature,
    },
  } as never);
  assert.equal(uaChanged.suspicious, true);
  assert.equal(uaChanged.reason, 'device_or_browser_changed');

  // Failed login attempts >= 2 triggers challenge
  const failedAttempts = detectSuspiciousSessionContext(
    baseSession,
    { ...baseUser, failedLoginAttempts: 2 },
    {
      ip: baseSession.ipAddress,
      headers: {
        'user-agent': baseSession.userAgent,
        'x-device-signature': baseSession.deviceSignature,
      },
    } as never,
  );
  assert.equal(failedAttempts.suspicious, true);
  assert.equal(failedAttempts.reason, 'multiple_failed_login_attempts');
});

test('Mandatory ZIP document validation accepts .zip archives and rejects non-zip files', () => {
  assert.equal(
    isValidZipDocumentMeta({
      originalFilename: 'bank_rec_jan_2026.zip',
      storedFilename: 'uuid.zip',
      mimeType: 'application/zip',
    }),
    true,
  );
  assert.equal(
    isValidZipDocumentMeta({
      originalFilename: 'monthly_summary.ZIP',
      storedFilename: 'uuid.zip',
      mimeType: 'application/x-zip-compressed',
    }),
    true,
  );
  assert.equal(
    isValidZipDocumentMeta({
      originalFilename: 'statement.pdf',
      storedFilename: 'uuid.pdf',
      mimeType: 'application/pdf',
    }),
    false,
  );
  assert.equal(
    isValidZipDocumentMeta({
      originalFilename: '',
    }),
    false,
  );
});

test('Per-institution report requirements helpers normalize, filter, and compute percentages accurately', () => {
  // Undefined/null defaults to all 6 tracked report types
  assert.deepEqual(normalizeRequiredReports(undefined), ALL_REPORT_REQUIREMENT_KEYS);
  assert.deepEqual(normalizeRequiredReports(null), ALL_REPORT_REQUIREMENT_KEYS);

  // Explicit empty array is preserved (exempt from all reports)
  assert.deepEqual(normalizeRequiredReports([]), []);

  // Deduplicates, trims, removes invalid keys, and returns canonical order
  assert.deepEqual(
    normalizeRequiredReports(['revenue_remittance', 'bank_reconciliation', 'invalid_key', ' bank_reconciliation ']),
    ['bank_reconciliation', 'revenue_remittance'],
  );

  // Requirement checks
  assert.equal(isReportRequired(undefined, 'advance_b_account'), true);
  assert.equal(isReportRequired(['bank_reconciliation'], 'bank_reconciliation'), true);
  assert.equal(isReportRequired(['bank_reconciliation'], 'revenue_remittance'), false);
  assert.equal(isReportRequired([], 'monthly_account'), false);

  // Module name mapping for reminder dispatch scoping
  assert.equal(resolveReportKeyFromModule('bank-reconciliation'), 'bank_reconciliation');
  assert.equal(resolveReportKeyFromModule('monthly-accounts'), 'monthly_account');
  assert.equal(resolveReportKeyFromModule('budgets-votes'), 'annual_budget');
  assert.equal(resolveReportKeyFromModule('cash-management'), 'cash_requirement');
  assert.equal(resolveReportKeyFromModule('revenue_remittance'), 'revenue_remittance');
  assert.equal(resolveReportKeyFromModule('advance-b-accounts'), 'advance_b_account');
  assert.equal(resolveReportKeyFromModule('circulars'), null);

  // Compliance percentage edge cases
  assert.equal(computeCompliancePercent(0, 0), null);
  assert.equal(computeCompliancePercent(3, 0), null);
  assert.equal(computeCompliancePercent(3, 4), 75);
  assert.equal(computeCompliancePercent(1, 3), 33.3);
  assert.equal(computeCompliancePercent(10, 6), 100);
  assert.equal(computeCompliancePercent(-2, 5), 0);
});



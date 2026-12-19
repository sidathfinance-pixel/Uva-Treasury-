import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import {
  auditLogs,
  institutions,
  loginActivities,
  notifications,
  userSessions,
  users,
} from '../db/schema.ts';

export type UserRole = 'super_admin' | 'financial_officer' | 'institution_user' | 'pending';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface DbUserRecord {
  id: number;
  uid: string | null;
  username?: string | null;
  email: string;
  fullName: string;
  designation: string;
  telephone: string;
  institutionId: number | null;
  requestedInstitutionId?: number | null;
  requestedRole?: string;
  registrationNote?: string;
  approvalStatus?: string;
  hasPassword?: boolean;
  primaryRole: UserRole;
  customPermissions: string[];
  isActive: boolean;
  preferredLanguage: string;
}

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  dbUser?: DbUserRecord;
  realDbUser?: DbUserRecord;
  authMethod?: 'firebase' | 'session';
  sessionId?: number;
  isPreviewMode?: boolean;
}

export class StepUpRequiredError extends Error {
  readonly code = 'STEP_UP_REQUIRED';
  readonly reason: string;
  readonly identifier: string;
  readonly email: string;
  readonly fullName: string;
  readonly hasPassword: boolean;
  readonly hasGoogle: boolean;

  constructor(params: {
    reason: string;
    identifier: string;
    email: string;
    fullName: string;
    hasPassword: boolean;
    hasGoogle: boolean;
  }) {
    super('Suspicious or unverified session detected. Re-verification required.');
    this.reason = params.reason;
    this.identifier = params.identifier;
    this.email = params.email;
    this.fullName = params.fullName;
    this.hasPassword = params.hasPassword;
    this.hasGoogle = params.hasGoogle;
  }
}

export class AuthDeniedError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const SESSION_COOKIE_NAME = 'upfms_session';
const INITIAL_ADMIN_EMAIL = (process.env['INITIAL_ADMIN_EMAIL'] || 'sidathr@gmail.com').toLowerCase();
const STEP_UP_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !password) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  try {
    const expectedBuf = Buffer.from(hashHex, 'hex');
    const actualBuf = crypto.scryptSync(password, salt, 64);
    if (expectedBuf.length !== actualBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  } catch {
    return false;
  }
}

export function generateSessionToken(): string {
  return `upfms_sess_${crypto.randomBytes(32).toString('hex')}`;
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function isSecureContextRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return proto.includes('https');
}

export function setSessionCookie(
  req: Request,
  res: Response,
  rawToken: string,
  rememberMe: boolean,
): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
  ];
  if (rememberMe) {
    parts.push(`Max-Age=${30 * 24 * 60 * 60}`);
  }
  if (isSecureContextRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (isSecureContextRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function getIpPrefix(rawIp: string | undefined): string {
  const ip = (rawIp || '').replace(/^::ffff:/, '').trim();
  if (!ip) return '';
  if (ip === '::1' || ip === '127.0.0.1') return 'loopback';
  if (ip.includes('.')) {
    const segs = ip.split('.');
    return segs.slice(0, 2).join('.');
  }
  if (ip.includes(':')) {
    const segs = ip.split(':').filter(Boolean);
    return segs.slice(0, 3).join(':');
  }
  return ip;
}

export function normalizeUaFamily(ua: string | undefined): string {
  const lower = (ua || '').toLowerCase();
  if (!lower) return '';
  const browser = lower.includes('edg/')
    ? 'edge'
    : lower.includes('firefox/')
    ? 'firefox'
    : lower.includes('chrome/') || lower.includes('crios/')
    ? 'chrome'
    : lower.includes('safari/')
    ? 'safari'
    : lower.includes('curl/')
    ? 'curl'
    : 'other';

  const os = lower.includes('windows')
    ? 'win'
    : lower.includes('android')
    ? 'android'
    : lower.includes('iphone') || lower.includes('ipad')
    ? 'ios'
    : lower.includes('mac os') || lower.includes('macintosh')
    ? 'mac'
    : lower.includes('linux')
    ? 'linux'
    : 'other';

  return `${browser}-${os}`;
}

export function toSafeDbUser(row: typeof users.$inferSelect): DbUserRecord {
  return {
    id: row.id,
    uid: row.uid,
    username: row.username ?? null,
    email: row.email,
    fullName: row.fullName,
    designation: row.designation,
    telephone: row.telephone,
    institutionId: row.institutionId,
    requestedInstitutionId: row.requestedInstitutionId ?? null,
    requestedRole: row.requestedRole ?? 'institution_user',
    registrationNote: row.registrationNote ?? '',
    approvalStatus: row.approvalStatus ?? 'approved',
    hasPassword: Boolean(row.passwordHash),
    primaryRole: row.primaryRole as UserRole,
    customPermissions: Array.isArray(row.customPermissions) ? row.customPermissions : [],
    isActive: row.isActive,
    preferredLanguage: row.preferredLanguage,
  };
}

export function detectSuspiciousSessionContext(
  session: typeof userSessions.$inferSelect,
  user: typeof users.$inferSelect,
  req: Request,
): { suspicious: boolean; reason: string } {
  if (session.stepUpRequired) {
    return {
      suspicious: true,
      reason: session.stepUpReason || 'security_verification_required',
    };
  }
  if ((user.failedLoginAttempts ?? 0) >= 2) {
    return {
      suspicious: true,
      reason: 'multiple_failed_login_attempts',
    };
  }
  const reqIpPrefix = getIpPrefix(req.ip);
  const sessIpPrefix = getIpPrefix(session.ipAddress);
  if (reqIpPrefix && sessIpPrefix && reqIpPrefix !== sessIpPrefix) {
    return {
      suspicious: true,
      reason: 'unrecognized_network_location',
    };
  }

  const reqUaFam = normalizeUaFamily(req.headers['user-agent']);
  const sessUaFam = normalizeUaFamily(session.userAgent);
  if (reqUaFam && sessUaFam && reqUaFam !== sessUaFam) {
    return {
      suspicious: true,
      reason: 'device_or_browser_changed',
    };
  }

  const headerSig = String(req.headers['x-device-signature'] || '').trim().slice(0, 160);
  if (headerSig && session.deviceSignature && headerSig !== session.deviceSignature) {
    return {
      suspicious: true,
      reason: 'device_fingerprint_mismatch',
    };
  }

  if (session.rememberDevice && session.lastVerifiedAt) {
    const ageMs = Date.now() - new Date(session.lastVerifiedAt).getTime();
    if (ageMs > STEP_UP_MAX_AGE_MS) {
      return {
        suspicious: true,
        reason: 'periodic_security_recheck',
      };
    }
  }

  return { suspicious: false, reason: '' };
}

export async function syncAuthenticatedUser(
  firebaseUser: DecodedIdToken,
  req: Request,
): Promise<DbUserRecord> {
  const email = (firebaseUser.email || '').toLowerCase();
  const displayName = firebaseUser.name || email.split('@')[0] || 'UPFMS User';

  const existingByUid = await db
    .select()
    .from(users)
    .where(eq(users.uid, firebaseUser.uid))
    .limit(1);

  if (existingByUid.length > 0) {
    const u = existingByUid[0];
    const [updated] = await db
      .update(users)
      .set({
        lastLoginAt: new Date(),
        updatedAt: new Date(),
        fullName: u.fullName || displayName,
      })
      .where(eq(users.id, u.id))
      .returning();
    return toSafeDbUser(updated);
  }

  const existingByEmail = await db
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);

  if (existingByEmail.length > 0) {
    const u = existingByEmail[0];
    const [bound] = await db
      .update(users)
      .set({
        uid: firebaseUser.uid,
        fullName: u.fullName || displayName,
        lastLoginAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(users.id, u.id))
      .returning();

    await db.insert(loginActivities).values({
      userId: bound.id,
      email,
      ipAddress: req.ip || '',
      userAgent: req.headers['user-agent'] || '',
      status: 'success',
    });

    return toSafeDbUser(bound);
  }

  const superAdmins = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.primaryRole, 'super_admin'))
    .limit(1);

  const shouldBeSuperAdmin = email === INITIAL_ADMIN_EMAIL || superAdmins.length === 0;
  const assignedRole: UserRole = shouldBeSuperAdmin ? 'super_admin' : 'pending';
  const assignedApproval: ApprovalStatus = shouldBeSuperAdmin ? 'approved' : 'pending';

  const [created] = await db
    .insert(users)
    .values({
      uid: firebaseUser.uid,
      email,
      fullName: displayName,
      designation: shouldBeSuperAdmin ? 'Provincial System Administrator' : 'Pending Verification',
      primaryRole: assignedRole,
      approvalStatus: assignedApproval,
      customPermissions: [],
      isActive: true,
      preferredLanguage: 'si',
      lastLoginAt: new Date(),
    })
    .onConflictDoUpdate({
      target: users.email,
      set: {
        uid: firebaseUser.uid,
        lastLoginAt: new Date(),
        updatedAt: new Date(),
      },
    })
    .returning();

  await db.insert(loginActivities).values({
    userId: created.id,
    email,
    ipAddress: req.ip || '',
    userAgent: req.headers['user-agent'] || '',
    status: 'success',
  });

  await db.insert(auditLogs).values({
    userId: created.id,
    userEmail: email,
    institutionId: created.institutionId,
    action: 'USER_REGISTERED',
    entityType: 'users',
    entityId: String(created.id),
    newValues: { primaryRole: created.primaryRole, approvalStatus: created.approvalStatus, via: 'google' },
    ipAddress: req.ip || '',
  });

  if (created.primaryRole === 'pending') {
    await db.insert(notifications).values({
      recipientRole: 'super_admin',
      type: 'user_registration_request',
      titleEn: 'New User Access Request (Google Sign-In)',
      titleSi: 'නව පරිශීලක ප්‍රවේශ ඉල්ලීමක් (Google)',
      titleTa: 'புதிய பயனர் அணுகல் கோரிக்கை (Google)',
      messageEn: `${created.fullName || email} (${email}) signed in via Google and awaits role assignment.`,
      messageSi: `${created.fullName || email} (${email}) Google මගින් පිවිස ඇති අතර පරිශීලක ගණය අනුමත කිරීමට බලා සිටී.`,
      messageTa: `${created.fullName || email} (${email}) Google மூலம் உள்நுழைந்துள்ளார்; அனுமதி காத்திருக்கிறது.`,
      linkModule: 'users',
    });
  }

  return toSafeDbUser(created);
}

function validateCookieCsrf(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (req.headers['x-requested-with'] === 'UPFMS-SPA') return true;
  const origin = String(req.headers.origin || '');
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) return true;
    } catch {
      return false;
    }
  }
  return false;
}

export async function authenticateRequest(
  req: AuthRequest,
  options?: { skipPreviewOverride?: boolean },
): Promise<DbUserRecord | null> {
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : '';

  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME] || '';

  const rawToken = bearerToken || cookieToken;
  if (!rawToken) {
    return null;
  }

  const usedCookieOnly = !bearerToken && Boolean(cookieToken);
  if (usedCookieOnly && !validateCookieCsrf(req)) {
    throw new AuthDeniedError(403, 'CSRF validation failed for session request.');
  }

  let realDbUser: DbUserRecord;

  if (rawToken.startsWith('upfms_sess_')) {
    const tokenHash = hashSessionToken(rawToken);
    const sessionRows = await db
      .select()
      .from(userSessions)
      .where(and(eq(userSessions.tokenHash, tokenHash), isNull(userSessions.revokedAt)))
      .limit(1);

    if (sessionRows.length === 0) {
      throw new AuthDeniedError(401, 'Unauthorized: Session expired or revoked.');
    }
    const session = sessionRows[0];
    if (new Date(session.expiresAt).getTime() <= Date.now()) {
      await db
        .update(userSessions)
        .set({ revokedAt: new Date() })
        .where(eq(userSessions.id, session.id));
      throw new AuthDeniedError(401, 'Unauthorized: Saved session has expired.');
    }

    const userRows = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);
    if (userRows.length === 0) {
      throw new AuthDeniedError(401, 'Unauthorized: User account no longer exists.');
    }
    const userRow = userRows[0];

    if (!userRow.isActive || userRow.approvalStatus === 'rejected') {
      throw new AuthDeniedError(
        403,
        'Account is deactivated or access request was declined. Contact the Provincial Administrator.',
      );
    }

    const suspiciousCheck = detectSuspiciousSessionContext(session, userRow, req);
    if (suspiciousCheck.suspicious) {
      if (!session.stepUpRequired) {
        await db
          .update(userSessions)
          .set({ stepUpRequired: true, stepUpReason: suspiciousCheck.reason })
          .where(eq(userSessions.id, session.id));
        await db.insert(loginActivities).values({
          userId: userRow.id,
          email: userRow.email,
          ipAddress: req.ip || '',
          userAgent: req.headers['user-agent'] || '',
          status: 'suspicious_challenge',
        });
      }
      throw new StepUpRequiredError({
        reason: suspiciousCheck.reason,
        identifier: userRow.username || userRow.email,
        email: userRow.email,
        fullName: userRow.fullName,
        hasPassword: Boolean(userRow.passwordHash),
        hasGoogle: Boolean(userRow.uid),
      });
    }

    await db
      .update(userSessions)
      .set({ lastActiveAt: new Date() })
      .where(eq(userSessions.id, session.id));

    realDbUser = toSafeDbUser(userRow);
    req.authMethod = 'session';
    req.sessionId = session.id;
  } else {
    let decoded: DecodedIdToken;
    try {
      decoded = await adminAuth.verifyIdToken(rawToken);
    } catch {
      throw new AuthDeniedError(401, 'Unauthorized: Invalid or expired authentication token.');
    }
    req.firebaseUser = decoded;
    realDbUser = await syncAuthenticatedUser(decoded, req);
    if (!realDbUser.isActive || realDbUser.approvalStatus === 'rejected') {
      throw new AuthDeniedError(
        403,
        'Account is deactivated or access request was declined. Contact the Provincial Administrator.',
      );
    }
    req.authMethod = 'firebase';
  }

  req.realDbUser = realDbUser;

  // Regional Office Preview Mode for Super Admin
  const previewHeader = req.headers['x-preview-institution-id'];
  const previewInstId =
    !options?.skipPreviewOverride &&
    realDbUser.primaryRole === 'super_admin' &&
    typeof previewHeader === 'string' &&
    previewHeader.trim() !== ''
      ? Number(previewHeader)
      : null;

  if (previewInstId !== null && Number.isInteger(previewInstId) && previewInstId > 0) {
    const instRows = await db
      .select({ id: institutions.id })
      .from(institutions)
      .where(and(eq(institutions.id, previewInstId), isNull(institutions.deletedAt)))
      .limit(1);

    if (instRows.length === 0) {
      throw new AuthDeniedError(400, 'Selected preview institution does not exist.');
    }

    const method = req.method.toUpperCase();
    const isReadMethod = method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
    const isAuthOrAssistantPath =
      req.baseUrl.startsWith('/api/auth') || req.baseUrl.startsWith('/api/assistant');

    if (!isReadMethod && !isAuthOrAssistantPath) {
      throw new AuthDeniedError(
        403,
        'Regional Office Preview Mode is read-only. Exit Preview Mode to submit or modify data.',
      );
    }

    req.isPreviewMode = true;
    req.dbUser = {
      ...realDbUser,
      primaryRole: 'institution_user',
      institutionId: previewInstId,
      customPermissions: [],
    };
  } else {
    req.isPreviewMode = false;
    req.dbUser = realDbUser;
  }

  return req.dbUser;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const dbUser = await authenticateRequest(req);
    if (!dbUser) {
      res.status(401).json({ error: 'Unauthorized: Missing authentication token' });
      return;
    }
    next();
  } catch (error) {
    if (error instanceof StepUpRequiredError) {
      res.status(401).json({
        error: error.message,
        code: error.code,
        reason: error.reason,
        identifier: error.identifier,
        email: error.email,
        fullName: error.fullName,
        hasPassword: error.hasPassword,
        hasGoogle: error.hasGoogle,
      });
      return;
    }
    if (error instanceof AuthDeniedError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    console.error('Auth verification error:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid or expired token' });
  }
};

export function hasPermission(user: DbUserRecord, permissionCode: string): boolean {
  if (user.primaryRole === 'super_admin') return true;
  if (user.primaryRole === 'financial_officer') {
    if (user.customPermissions.length === 0) {
      return [
        'review_bank_reconciliation',
        'review_cash_requirements',
        'record_cash_release',
        'review_annual_budgets',
        'review_monthly_accounts',
        'monitor_vote_expenditure',
        'generate_reports',
        'send_notifications',
      ].includes(permissionCode);
    }
    return user.customPermissions.includes(permissionCode);
  }
  if (user.primaryRole === 'institution_user') {
    return permissionCode === 'submit_institutional_data';
  }
  return false;
}

export const requireRole = (allowedRoles: UserRole[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const user = req.dbUser;
    if (!user || !allowedRoles.includes(user.primaryRole)) {
      void logAccessDenied(req, `Role ${user?.primaryRole ?? 'none'} attempted restricted action`);
      res.status(403).json({ error: 'Forbidden: Insufficient role privileges' });
      return;
    }
    next();
  };
};

export const requirePermission = (permissionCode: string) => {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const user = req.dbUser;
    if (!user || !hasPermission(user, permissionCode)) {
      void logAccessDenied(req, `Missing permission ${permissionCode}`);
      res.status(403).json({ error: `Forbidden: Missing required permission (${permissionCode})` });
      return;
    }
    next();
  };
};

export async function logAccessDenied(req: AuthRequest, reason: string): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      userId: req.dbUser?.id ?? null,
      userEmail: req.dbUser?.email ?? '',
      institutionId: req.dbUser?.institutionId ?? null,
      action: 'ACCESS_DENIED',
      entityType: 'security',
      entityId: req.path,
      newValues: { reason, method: req.method },
      ipAddress: req.ip || '',
    });
  } catch (err) {
    console.error('Failed to write access denied audit log:', err);
  }
}

export function resolveScopedInstitutionId(
  user: DbUserRecord,
  requestedInstitutionId?: number | string | null,
): { allowed: true; institutionId: number | null } | { allowed: false; error: string } {
  const parsedRequested =
    requestedInstitutionId !== undefined && requestedInstitutionId !== null && requestedInstitutionId !== ''
      ? Number(requestedInstitutionId)
      : null;

  if (user.primaryRole === 'pending') {
    return { allowed: false, error: 'Account pending institutional assignment by administrator.' };
  }

  if (user.primaryRole === 'institution_user') {
    if (!user.institutionId) {
      return { allowed: false, error: 'No institution assigned to this account.' };
    }
    if (parsedRequested !== null && parsedRequested !== user.institutionId) {
      return {
        allowed: false,
        error: 'Forbidden: Cross-institution data access is strictly prohibited.',
      };
    }
    return { allowed: true, institutionId: user.institutionId };
  }

  return { allowed: true, institutionId: parsedRequested };
}

import { Router } from 'express';
import { and, desc, eq, isNull, ne, or, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import {
  institutions,
  loginActivities,
  notifications,
  permissions,
  roles,
  userSessions,
  users,
} from '../db/schema.ts';
import {
  AuthDeniedError,
  SESSION_COOKIE_NAME,
  StepUpRequiredError,
  authenticateRequest,
  clearSessionCookie,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  parseCookies,
  requireAuth,
  requireRole,
  setSessionCookie,
  toSafeDbUser,
  verifyPassword,
  type AuthRequest,
  type DbUserRecord,
} from '../middleware/auth.ts';
import { createNotification, recordAuditLog } from '../services/audit.ts';

const router = Router();

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;

async function loadUserContext(dbUser: DbUserRecord) {
  let institution = null;
  if (dbUser.institutionId) {
    const instRows = await db
      .select()
      .from(institutions)
      .where(eq(institutions.id, dbUser.institutionId))
      .limit(1);
    institution = instRows[0] ?? null;
  }

  const unreadCond =
    dbUser.primaryRole === 'institution_user' && dbUser.institutionId
      ? and(
          eq(notifications.isRead, false),
          or(
            eq(notifications.recipientUserId, dbUser.id),
            eq(notifications.recipientInstitutionId, dbUser.institutionId),
          ),
        )
      : dbUser.primaryRole === 'pending'
      ? and(eq(notifications.isRead, false), eq(notifications.recipientUserId, dbUser.id))
      : and(
          eq(notifications.isRead, false),
          or(
            eq(notifications.recipientUserId, dbUser.id),
            eq(notifications.recipientRole, dbUser.primaryRole),
            eq(notifications.recipientRole, 'super_admin'),
          ),
        );

  const unreadNotifs = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(unreadCond);

  return { institution, unreadCount: unreadNotifs.length };
}

router.get('/me', async (req: AuthRequest, res) => {
  try {
    const dbUser = await authenticateRequest(req, { skipPreviewOverride: true });
    if (!dbUser) {
      res.status(401).json({ error: 'Unauthorized: Missing authentication session' });
      return;
    }
    const ctx = await loadUserContext(dbUser);
    res.json({
      user: dbUser,
      institution: ctx.institution,
      unreadCount: ctx.unreadCount,
      authMethod: req.authMethod,
    });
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
      clearSessionCookie(req, res);
      res.status(error.status).json({ error: error.message });
      return;
    }
    console.error('Auth me error:', error);
    clearSessionCookie(req, res);
    res.status(401).json({ error: 'Unauthorized: Invalid or expired session.' });
  }
});

// Self-service registration (starts as primaryRole='pending', approvalStatus='pending')
router.post('/register', async (req, res) => {
  try {
    const b = req.body || {};
    const username = String(b['username'] || '').trim();
    const password = String(b['password'] || '');
    const email = String(b['email'] || '').trim().toLowerCase();
    const fullName = String(b['fullName'] || '').trim();
    const designation = String(b['designation'] || '').trim();
    const telephone = String(b['telephone'] || '').trim();
    const registrationNote = String(b['registrationNote'] || '').trim().slice(0, 600);
    const requestedRole = String(b['requestedRole'] || 'institution_user').trim();
    const requestedInstitutionId = b['requestedInstitutionId']
      ? Number(b['requestedInstitutionId'])
      : null;
    const rememberMe = Boolean(b['rememberMe']);
    const deviceSignature = String(b['deviceSignature'] || '').trim().slice(0, 160);

    if (!username || !/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
      res.status(400).json({
        error: 'Username must be 3-32 characters (letters, numbers, dot, underscore, hyphen).',
      });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'A valid official email address is required.' });
      return;
    }
    if (fullName.length < 2) {
      res.status(400).json({ error: 'Full name is required.' });
      return;
    }
    if (!['institution_user', 'financial_officer'].includes(requestedRole)) {
      res.status(400).json({ error: 'Requested role must be Institution User or Financial Officer.' });
      return;
    }
    if (requestedRole === 'institution_user' && (!requestedInstitutionId || !Number.isInteger(requestedInstitutionId))) {
      res.status(400).json({ error: 'Please select your regional office or institution.' });
      return;
    }
    if (requestedInstitutionId) {
      const instExists = await db
        .select({ id: institutions.id })
        .from(institutions)
        .where(and(eq(institutions.id, requestedInstitutionId), isNull(institutions.deletedAt)))
        .limit(1);
      if (instExists.length === 0) {
        res.status(400).json({ error: 'Selected institution was not found.' });
        return;
      }
    }

    const existingEmail = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`)
      .limit(1);
    if (existingEmail.length > 0) {
      res.status(409).json({ error: 'An account with this email address is already registered.' });
      return;
    }

    const existingUsername = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.username}) = ${username.toLowerCase()}`)
      .limit(1);
    if (existingUsername.length > 0) {
      res.status(409).json({ error: 'This username is already taken. Please choose another.' });
      return;
    }

    const [created] = await db
      .insert(users)
      .values({
        username,
        passwordHash: hashPassword(password),
        email,
        fullName,
        designation: designation || 'Applicant User',
        telephone,
        institutionId: null,
        requestedInstitutionId,
        requestedRole,
        registrationNote,
        approvalStatus: 'pending',
        primaryRole: 'pending',
        customPermissions: [],
        isActive: true,
        preferredLanguage: 'si',
        lastLoginAt: new Date(),
      })
      .returning();

    const rawToken = generateSessionToken();
    const ttlMs = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
    await db.insert(userSessions).values({
      userId: created.id,
      tokenHash: hashSessionToken(rawToken),
      rememberDevice: rememberMe,
      deviceSignature,
      ipAddress: req.ip || '',
      userAgent: String(req.headers['user-agent'] || ''),
      stepUpRequired: false,
      expiresAt: new Date(Date.now() + ttlMs),
    });

    setSessionCookie(req, res, rawToken, rememberMe);

    await createNotification({
      recipientRole: 'super_admin',
      type: 'user_registration_request',
      titleEn: `New Access Request: ${fullName} (${username})`,
      titleSi: `නව ප්‍රවේශ ඉල්ලීමක්: ${fullName} (${username})`,
      titleTa: `புதிய அணுகல் கோரிக்கை: ${fullName} (${username})`,
      messageEn: `${fullName} (${email}) registered and requested role "${requestedRole}". Review and assign user category in User Management.`,
      messageSi: `${fullName} (${email}) නව ගිණුමක් සඳහා ලියාපදිංචි වී "${requestedRole}" ගණය ඉල්ලා ඇත. කරුණාකර පරිශීලක කළමනාකරණයෙන් අනුමත කරන්න.`,
      messageTa: `${fullName} (${email}) "${requestedRole}" வகைக்காக பதிவு செய்துள்ளார். பயனர் நிர்வாகத்தில் பரிசீலிக்கவும்.`,
      linkModule: 'users',
    });

    await recordAuditLog({
      userId: created.id,
      userEmail: created.email,
      institutionId: requestedInstitutionId,
      action: 'USER_REGISTRATION_REQUESTED',
      entityType: 'users',
      entityId: created.id,
      newValues: { username, email, requestedRole, requestedInstitutionId },
      ipAddress: req.ip || '',
    });

    const safeUser = toSafeDbUser(created);
    const ctx = await loadUserContext(safeUser);
    res.status(201).json({
      sessionToken: rawToken,
      rememberMe,
      user: safeUser,
      institution: ctx.institution,
      unreadCount: ctx.unreadCount,
    });
  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({ error: 'Failed to submit registration request.' });
  }
});

// Username/Email + Password login with optional Remember Device auto-login session
router.post('/login', async (req, res) => {
  try {
    const b = req.body || {};
    const identifier = String(b['identifier'] || b['username'] || b['email'] || '').trim();
    const password = String(b['password'] || '');
    const rememberMe = Boolean(b['rememberMe']);
    const deviceSignature = String(b['deviceSignature'] || '').trim().slice(0, 160);

    if (!identifier || !password) {
      res.status(400).json({ error: 'Username/email and password are required.' });
      return;
    }

    const lowerIdent = identifier.toLowerCase();
    const matched = await db
      .select()
      .from(users)
      .where(or(sql`lower(${users.username}) = ${lowerIdent}`, sql`lower(${users.email}) = ${lowerIdent}`))
      .limit(1);

    if (matched.length === 0) {
      await db.insert(loginActivities).values({
        userId: null,
        email: identifier,
        ipAddress: req.ip || '',
        userAgent: String(req.headers['user-agent'] || ''),
        status: 'denied',
      });
      res.status(401).json({ error: 'Invalid username/email or password.' });
      return;
    }

    const userRow = matched[0];

    if (userRow.lockedUntil && new Date(userRow.lockedUntil).getTime() > Date.now()) {
      res.status(429).json({
        error: 'Account temporarily locked due to repeated failed password attempts. Please try again in 15 minutes.',
      });
      return;
    }

    if (!userRow.passwordHash || !verifyPassword(password, userRow.passwordHash)) {
      const nextFails = (userRow.failedLoginAttempts ?? 0) + 1;
      const shouldLock = nextFails >= MAX_FAILED_ATTEMPTS;
      await db
        .update(users)
        .set({
          failedLoginAttempts: nextFails,
          lockedUntil: shouldLock ? new Date(Date.now() + LOCK_DURATION_MS) : null,
          updatedAt: new Date(),
        })
        .where(eq(users.id, userRow.id));

      await db.insert(loginActivities).values({
        userId: userRow.id,
        email: userRow.email,
        ipAddress: req.ip || '',
        userAgent: String(req.headers['user-agent'] || ''),
        status: 'denied',
      });

      res.status(401).json({
        error: shouldLock
          ? 'Too many failed password attempts. Account temporarily locked for 15 minutes.'
          : 'Invalid username/email or password.',
      });
      return;
    }

    if (!userRow.isActive || userRow.approvalStatus === 'rejected') {
      res.status(403).json({
        error: 'Your account is deactivated or your access request was declined. Contact the Super Administrator.',
      });
      return;
    }

    const [updated] = await db
      .update(users)
      .set({
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(users.id, userRow.id))
      .returning();

    const rawToken = generateSessionToken();
    const ttlMs = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
    await db.insert(userSessions).values({
      userId: updated.id,
      tokenHash: hashSessionToken(rawToken),
      rememberDevice: rememberMe,
      deviceSignature,
      ipAddress: req.ip || '',
      userAgent: String(req.headers['user-agent'] || ''),
      stepUpRequired: false,
      stepUpReason: '',
      lastVerifiedAt: new Date(),
      lastActiveAt: new Date(),
      expiresAt: new Date(Date.now() + ttlMs),
    });

    setSessionCookie(req, res, rawToken, rememberMe);

    await db.insert(loginActivities).values({
      userId: updated.id,
      email: updated.email,
      ipAddress: req.ip || '',
      userAgent: String(req.headers['user-agent'] || ''),
      status: 'success',
    });

    await recordAuditLog({
      userId: updated.id,
      userEmail: updated.email,
      institutionId: updated.institutionId,
      action: 'USER_LOGIN_PASSWORD',
      entityType: 'users',
      entityId: updated.id,
      newValues: { rememberMe },
      ipAddress: req.ip || '',
    });

    const safeUser = toSafeDbUser(updated);
    const ctx = await loadUserContext(safeUser);
    res.json({
      sessionToken: rawToken,
      rememberMe,
      user: safeUser,
      institution: ctx.institution,
      unreadCount: ctx.unreadCount,
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Authentication failed.' });
  }
});

// Step-up password / Google re-verification when suspicious session context is detected
router.post('/verify-step-up', async (req, res) => {
  try {
    const b = req.body || {};
    const password = String(b['password'] || '');
    const firebaseIdToken = String(b['firebaseIdToken'] || '');
    const deviceSignature = String(b['deviceSignature'] || '').trim().slice(0, 160);

    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : '';
    const cookies = parseCookies(req.headers.cookie);
    const rawSessionToken =
      (bearerToken.startsWith('upfms_sess_') ? bearerToken : '') ||
      cookies[SESSION_COOKIE_NAME] ||
      '';

    if (!rawSessionToken) {
      res.status(401).json({ error: 'No pending saved session found to verify.' });
      return;
    }

    const tokenHash = hashSessionToken(rawSessionToken);
    const sessRows = await db
      .select()
      .from(userSessions)
      .where(and(eq(userSessions.tokenHash, tokenHash), isNull(userSessions.revokedAt)))
      .limit(1);

    if (sessRows.length === 0) {
      res.status(401).json({ error: 'Saved session expired or invalid. Please sign in again.' });
      return;
    }
    const existingSess = sessRows[0];

    const userRows = await db.select().from(users).where(eq(users.id, existingSess.userId)).limit(1);
    if (userRows.length === 0) {
      res.status(401).json({ error: 'Account not found.' });
      return;
    }
    const userRow = userRows[0];

    if (!userRow.isActive || userRow.approvalStatus === 'rejected') {
      res.status(403).json({ error: 'Account is deactivated or declined.' });
      return;
    }

    let verified = false;
    if (password && userRow.passwordHash) {
      verified = verifyPassword(password, userRow.passwordHash);
    } else if (firebaseIdToken) {
      try {
        const decoded = await adminAuth.verifyIdToken(firebaseIdToken);
        const decodedEmail = (decoded.email || '').toLowerCase();
        if (
          (userRow.uid && decoded.uid === userRow.uid) ||
          decodedEmail === userRow.email.toLowerCase()
        ) {
          verified = true;
        }
      } catch {
        verified = false;
      }
    }

    if (!verified) {
      const nextFails = (userRow.failedLoginAttempts ?? 0) + 1;
      await db
        .update(users)
        .set({
          failedLoginAttempts: nextFails,
          lockedUntil: nextFails >= MAX_FAILED_ATTEMPTS ? new Date(Date.now() + LOCK_DURATION_MS) : null,
          updatedAt: new Date(),
        })
        .where(eq(users.id, userRow.id));

      await db.insert(loginActivities).values({
        userId: userRow.id,
        email: userRow.email,
        ipAddress: req.ip || '',
        userAgent: String(req.headers['user-agent'] || ''),
        status: 'denied',
      });

      res.status(401).json({ error: 'Password or Google verification failed. Please try again.' });
      return;
    }

    const [updatedUser] = await db
      .update(users)
      .set({
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(users.id, userRow.id))
      .returning();

    // Rotate token hash and clear step-up flag
    const rotatedToken = generateSessionToken();
    const rememberMe = existingSess.rememberDevice;
    const ttlMs = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
    await db
      .update(userSessions)
      .set({
        tokenHash: hashSessionToken(rotatedToken),
        deviceSignature: deviceSignature || existingSess.deviceSignature,
        ipAddress: req.ip || '',
        userAgent: String(req.headers['user-agent'] || ''),
        stepUpRequired: false,
        stepUpReason: '',
        lastVerifiedAt: new Date(),
        lastActiveAt: new Date(),
        expiresAt: new Date(Date.now() + ttlMs),
      })
      .where(eq(userSessions.id, existingSess.id));

    setSessionCookie(req, res, rotatedToken, rememberMe);

    await db.insert(loginActivities).values({
      userId: updatedUser.id,
      email: updatedUser.email,
      ipAddress: req.ip || '',
      userAgent: String(req.headers['user-agent'] || ''),
      status: 'step_up_verified',
    });

    await recordAuditLog({
      userId: updatedUser.id,
      userEmail: updatedUser.email,
      institutionId: updatedUser.institutionId,
      action: 'SESSION_STEP_UP_VERIFIED',
      entityType: 'user_sessions',
      entityId: existingSess.id,
      newValues: { previousReason: existingSess.stepUpReason },
      ipAddress: req.ip || '',
    });

    const safeUser = toSafeDbUser(updatedUser);
    const ctx = await loadUserContext(safeUser);
    res.json({
      sessionToken: rotatedToken,
      rememberMe,
      user: safeUser,
      institution: ctx.institution,
      unreadCount: ctx.unreadCount,
    });
  } catch (error) {
    console.error('Step-up verification error:', error);
    res.status(500).json({ error: 'Security verification failed.' });
  }
});

// Create a saved DB session after Google Sign-In when user checked "Remember this device"
router.post('/google-session', async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    const bearer =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : '';
    if (!bearer) {
      res.status(401).json({ error: 'Firebase ID token is required.' });
      return;
    }

    const dbUser = await authenticateRequest(req, { skipPreviewOverride: true });
    if (!dbUser) {
      res.status(401).json({ error: 'Unable to authenticate Google user.' });
      return;
    }

    const rememberMe = Boolean(req.body?.['rememberMe']);
    const deviceSignature = String(req.body?.['deviceSignature'] || '').trim().slice(0, 160);
    const rawToken = generateSessionToken();
    const ttlMs = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;

    await db.insert(userSessions).values({
      userId: dbUser.id,
      tokenHash: hashSessionToken(rawToken),
      rememberDevice: rememberMe,
      deviceSignature,
      ipAddress: req.ip || '',
      userAgent: String(req.headers['user-agent'] || ''),
      stepUpRequired: false,
      lastVerifiedAt: new Date(),
      lastActiveAt: new Date(),
      expiresAt: new Date(Date.now() + ttlMs),
    });

    setSessionCookie(req, res, rawToken, rememberMe);
    res.json({ ok: true, rememberMe });
  } catch (error) {
    console.error('Google session save error:', error);
    res.status(401).json({ error: 'Failed to initialize saved session.' });
  }
});

router.post('/logout', async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    const bearer =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : '';
    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME] || '';

    for (const token of [bearer, cookieToken]) {
      if (token && token.startsWith('upfms_sess_')) {
        await db
          .update(userSessions)
          .set({ revokedAt: new Date() })
          .where(eq(userSessions.tokenHash, hashSessionToken(token)));
      }
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  } catch (error) {
    console.error('Logout error:', error);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  }
});

// Pending Google or Password user submits/updates their access request details for Super Admin review
router.post('/request-access', async (req: AuthRequest, res) => {
  try {
    const dbUser = await authenticateRequest(req, { skipPreviewOverride: true });
    if (!dbUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const b = req.body || {};
    const fullName = String(b['fullName'] || dbUser.fullName || '').trim();
    const designation = String(b['designation'] || '').trim();
    const telephone = String(b['telephone'] || '').trim();
    const requestedRole = String(b['requestedRole'] || 'institution_user').trim();
    const requestedInstitutionId = b['requestedInstitutionId']
      ? Number(b['requestedInstitutionId'])
      : null;
    const registrationNote = String(b['registrationNote'] || '').trim().slice(0, 600);
    const username = typeof b['username'] === 'string' ? b['username'].trim() : '';
    const password = typeof b['password'] === 'string' ? b['password'] : '';

    if (!['institution_user', 'financial_officer'].includes(requestedRole)) {
      res.status(400).json({ error: 'Invalid requested role.' });
      return;
    }
    if (requestedRole === 'institution_user' && !requestedInstitutionId) {
      res.status(400).json({ error: 'Please select your regional office or institution.' });
      return;
    }

    const patch: Record<string, unknown> = {
      fullName: fullName || dbUser.fullName,
      designation: designation || dbUser.designation,
      telephone,
      requestedRole,
      requestedInstitutionId,
      registrationNote,
      updatedAt: new Date(),
    };

    if (username) {
      if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
        res.status(400).json({
          error: 'Username must be 3-32 characters (letters, numbers, dot, underscore, hyphen).',
        });
        return;
      }
      const dup = await db
        .select({ id: users.id })
        .from(users)
        .where(and(sql`lower(${users.username}) = ${username.toLowerCase()}`, ne(users.id, dbUser.id)))
        .limit(1);
      if (dup.length > 0) {
        res.status(409).json({ error: 'Username is already taken.' });
        return;
      }
      patch['username'] = username;
    }

    if (password) {
      if (password.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters.' });
        return;
      }
      patch['passwordHash'] = hashPassword(password);
    }

    const [updated] = await db
      .update(users)
      .set(patch)
      .where(eq(users.id, dbUser.id))
      .returning();

    await createNotification({
      recipientRole: 'super_admin',
      type: 'user_registration_request',
      titleEn: `Access Request Details Updated: ${updated.fullName || updated.email}`,
      titleSi: `ප්‍රවේශ ඉල්ලීම් විස්තර යාවත්කාලීන කළා: ${updated.fullName || updated.email}`,
      titleTa: `அணுகல் கோரிக்கை புதுப்பிக்கப்பட்டது: ${updated.fullName || updated.email}`,
      messageEn: `${updated.fullName || updated.email} requested "${requestedRole}". Review in User Management.`,
      messageSi: `${updated.fullName || updated.email} විසින් "${requestedRole}" ගණය ඉල්ලා ඇත. පරිශීලක කළමනාකරණයෙන් පරීක්ෂා කරන්න.`,
      messageTa: `${updated.fullName || updated.email} "${requestedRole}" வகையைக் கோரியுள்ளார்.`,
      linkModule: 'users',
    });

    res.json({ user: toSafeDbUser(updated) });
  } catch (error) {
    console.error('Request access update error:', error);
    res.status(500).json({ error: 'Failed to submit access request.' });
  }
});

// Allows an authenticated user to set/change their local username & password
router.post('/set-credentials', async (req: AuthRequest, res) => {
  try {
    const dbUser = await authenticateRequest(req, { skipPreviewOverride: true });
    if (!dbUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const b = req.body || {};
    const username = typeof b['username'] === 'string' ? b['username'].trim() : '';
    const currentPassword = String(b['currentPassword'] || '');
    const newPassword = String(b['newPassword'] || '');

    const rows = await db.select().from(users).where(eq(users.id, dbUser.id)).limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const currentRow = rows[0];

    if (currentRow.passwordHash && newPassword) {
      if (!verifyPassword(currentPassword, currentRow.passwordHash)) {
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }
    }

    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (username) {
      if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
        res.status(400).json({
          error: 'Username must be 3-32 characters (letters, numbers, dot, underscore, hyphen).',
        });
        return;
      }
      const dup = await db
        .select({ id: users.id })
        .from(users)
        .where(and(sql`lower(${users.username}) = ${username.toLowerCase()}`, ne(users.id, dbUser.id)))
        .limit(1);
      if (dup.length > 0) {
        res.status(409).json({ error: 'Username is already taken.' });
        return;
      }
      patch['username'] = username;
    }

    if (newPassword) {
      if (newPassword.length < 8) {
        res.status(400).json({ error: 'New password must be at least 8 characters.' });
        return;
      }
      patch['passwordHash'] = hashPassword(newPassword);
    }

    const [updated] = await db.update(users).set(patch).where(eq(users.id, dbUser.id)).returning();

    await recordAuditLog({
      userId: dbUser.id,
      userEmail: dbUser.email,
      action: 'USER_CREDENTIALS_UPDATED',
      entityType: 'users',
      entityId: dbUser.id,
      newValues: { usernameSet: Boolean(updated.username), passwordSet: Boolean(updated.passwordHash) },
      ipAddress: req.ip || '',
    });

    res.json({ user: toSafeDbUser(updated) });
  } catch (error) {
    console.error('Set credentials error:', error);
    res.status(500).json({ error: 'Failed to update credentials.' });
  }
});

router.patch('/preferences', requireAuth, async (req: AuthRequest, res) => {
  try {
    const targetUser = req.realDbUser || req.dbUser!;
    const lang = req.body?.['preferredLanguage'];
    if (lang !== 'si' && lang !== 'ta' && lang !== 'en') {
      res.status(400).json({ error: 'Invalid language selection.' });
      return;
    }

    await db
      .update(users)
      .set({ preferredLanguage: lang, updatedAt: new Date() })
      .where(eq(users.id, targetUser.id));

    res.json({ preferredLanguage: lang });
  } catch (error) {
    console.error('Update preference error:', error);
    res.status(500).json({ error: 'Failed to update preferences.' });
  }
});

router.get('/users', requireAuth, requireRole(['super_admin']), async (_req, res) => {
  try {
    const [allUsers, allRoles, allPerms, recentLogins] = await Promise.all([
      db
        .select({
          id: users.id,
          uid: users.uid,
          username: users.username,
          email: users.email,
          fullName: users.fullName,
          designation: users.designation,
          telephone: users.telephone,
          institutionId: users.institutionId,
          requestedInstitutionId: users.requestedInstitutionId,
          requestedRole: users.requestedRole,
          registrationNote: users.registrationNote,
          approvalStatus: users.approvalStatus,
          hasPassword: sql<boolean>`${users.passwordHash} IS NOT NULL`,
          primaryRole: users.primaryRole,
          customPermissions: users.customPermissions,
          isActive: users.isActive,
          failedLoginAttempts: users.failedLoginAttempts,
          lockedUntil: users.lockedUntil,
          lastLoginAt: users.lastLoginAt,
          createdAt: users.createdAt,
          institutionNameEn: institutions.nameEn,
          institutionNameSi: institutions.nameSi,
          institutionNameTa: institutions.nameTa,
          institutionCode: institutions.institutionCode,
        })
        .from(users)
        .leftJoin(institutions, eq(users.institutionId, institutions.id))
        .orderBy(desc(users.createdAt)),
      db.select().from(roles),
      db.select().from(permissions),
      db.select().from(loginActivities).orderBy(desc(loginActivities.createdAt)).limit(40),
    ]);

    res.json({ users: allUsers, roles: allRoles, permissions: allPerms, recentLogins });
  } catch (error) {
    console.error('List users error:', error);
    res.status(500).json({ error: 'Failed to load user directory.' });
  }
});

router.post('/users', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res) => {
  try {
    const email = String(req.body?.['email'] || '').trim().toLowerCase();
    const username = String(req.body?.['username'] || '').trim();
    const password = String(req.body?.['password'] || '');
    const fullName = String(req.body?.['fullName'] || '').trim();
    const designation = String(req.body?.['designation'] || '').trim();
    const telephone = String(req.body?.['telephone'] || '').trim();
    const primaryRole = String(req.body?.['primaryRole'] || 'institution_user');
    const institutionId = req.body?.['institutionId'] ? Number(req.body['institutionId']) : null;
    const customPermissions = Array.isArray(req.body?.['customPermissions'])
      ? req.body['customPermissions'].map(String)
      : [];

    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'A valid official email address is required.' });
      return;
    }

    if (username && !/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
      res.status(400).json({ error: 'Username must be 3-32 characters (letters, numbers, ., _, -).' });
      return;
    }

    if (password && password.length < 8) {
      res.status(400).json({ error: 'Initial password must be at least 8 characters.' });
      return;
    }

    if (!['super_admin', 'financial_officer', 'institution_user'].includes(primaryRole)) {
      res.status(400).json({ error: 'Invalid role selected.' });
      return;
    }

    if (primaryRole === 'institution_user' && !institutionId) {
      res.status(400).json({ error: 'Institution users must be assigned to an institution.' });
      return;
    }

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`)
      .limit(1);

    if (existing.length > 0) {
      res.status(409).json({ error: 'A user with this email address already exists.' });
      return;
    }

    if (username) {
      const dupUsername = await db
        .select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.username}) = ${username.toLowerCase()}`)
        .limit(1);
      if (dupUsername.length > 0) {
        res.status(409).json({ error: 'This username is already taken.' });
        return;
      }
    }

    const [created] = await db
      .insert(users)
      .values({
        email,
        username: username || null,
        passwordHash: password ? hashPassword(password) : null,
        fullName,
        designation,
        telephone,
        primaryRole,
        approvalStatus: 'approved',
        institutionId: primaryRole === 'institution_user' ? institutionId : null,
        customPermissions,
        isActive: true,
      })
      .returning();

    await recordAuditLog({
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      institutionId: created.institutionId,
      action: 'USER_CREATED',
      entityType: 'users',
      entityId: created.id,
      newValues: {
        email: created.email,
        username: created.username,
        primaryRole: created.primaryRole,
        institutionId: created.institutionId,
      },
      ipAddress: req.ip || '',
    });

    res.status(201).json({ user: toSafeDbUser(created) });
  } catch (error) {
    console.error('Create user error:', error);
    res.status(500).json({ error: 'Failed to create user account.' });
  }
});

router.patch('/users/:id', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res) => {
  try {
    const targetId = Number(req.params['id']);
    if (!Number.isInteger(targetId)) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }

    const prevRows = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
    if (prevRows.length === 0) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const prev = prevRows[0];

    const primaryRole = req.body?.['primaryRole'] ?? prev.primaryRole;
    const institutionId =
      primaryRole === 'institution_user'
        ? req.body?.['institutionId'] !== undefined
          ? Number(req.body['institutionId'])
          : prev.institutionId
        : null;

    if (primaryRole === 'institution_user' && !institutionId) {
      res.status(400).json({ error: 'Institution user must be assigned to an institution.' });
      return;
    }

    const customPermissions = Array.isArray(req.body?.['customPermissions'])
      ? req.body['customPermissions'].map(String)
      : prev.customPermissions;

    const isActive =
      typeof req.body?.['isActive'] === 'boolean' ? req.body['isActive'] : prev.isActive;

    const nextApprovalStatus =
      typeof req.body?.['approvalStatus'] === 'string'
        ? req.body['approvalStatus']
        : primaryRole !== 'pending' && prev.approvalStatus === 'pending'
        ? 'approved'
        : prev.approvalStatus;

    const patch: Record<string, unknown> = {
      fullName: req.body?.['fullName'] ?? prev.fullName,
      designation: req.body?.['designation'] ?? prev.designation,
      telephone: req.body?.['telephone'] ?? prev.telephone,
      primaryRole,
      institutionId,
      customPermissions,
      isActive,
      approvalStatus: nextApprovalStatus,
      updatedAt: new Date(),
    };

    if (req.body?.['unlockAccount']) {
      patch['failedLoginAttempts'] = 0;
      patch['lockedUntil'] = null;
    }

    if (typeof req.body?.['newPassword'] === 'string' && req.body['newPassword']) {
      if (req.body['newPassword'].length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters.' });
        return;
      }
      patch['passwordHash'] = hashPassword(req.body['newPassword']);
    }

    const [updated] = await db
      .update(users)
      .set(patch)
      .where(eq(users.id, targetId))
      .returning();

    await recordAuditLog({
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      institutionId: updated.institutionId,
      action: 'USER_UPDATED',
      entityType: 'users',
      entityId: targetId,
      previousValues: {
        primaryRole: prev.primaryRole,
        institutionId: prev.institutionId,
        isActive: prev.isActive,
        approvalStatus: prev.approvalStatus,
      },
      newValues: {
        primaryRole: updated.primaryRole,
        institutionId: updated.institutionId,
        isActive: updated.isActive,
        approvalStatus: updated.approvalStatus,
      },
      ipAddress: req.ip || '',
    });

    res.json({ user: toSafeDbUser(updated) });
  } catch (error) {
    console.error('Update user error:', error);
    res.status(500).json({ error: 'Failed to update user.' });
  }
});

// Super Admin review & role assignment for pending registration requests
router.post('/users/:id/review', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res) => {
  try {
    const targetId = Number(req.params['id']);
    if (!Number.isInteger(targetId)) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }

    const rows = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const target = rows[0];

    const decision = String(req.body?.['decision'] || '');
    if (!['approve', 'reject'].includes(decision)) {
      res.status(400).json({ error: 'Decision must be approve or reject.' });
      return;
    }

    if (decision === 'reject') {
      const [rejected] = await db
        .update(users)
        .set({
          approvalStatus: 'rejected',
          primaryRole: 'pending',
          isActive: false,
          updatedAt: new Date(),
        })
        .where(eq(users.id, targetId))
        .returning();

      await db
        .update(userSessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(userSessions.userId, targetId), isNull(userSessions.revokedAt)));

      await recordAuditLog({
        userId: req.dbUser!.id,
        userEmail: req.dbUser!.email,
        action: 'USER_REGISTRATION_REJECTED',
        entityType: 'users',
        entityId: targetId,
        previousValues: { approvalStatus: target.approvalStatus, primaryRole: target.primaryRole },
        newValues: { approvalStatus: 'rejected', isActive: false },
        ipAddress: req.ip || '',
      });

      res.json({ user: toSafeDbUser(rejected) });
      return;
    }

    const assignedRole = String(req.body?.['primaryRole'] || target.requestedRole || 'institution_user');
    if (!['institution_user', 'financial_officer', 'super_admin'].includes(assignedRole)) {
      res.status(400).json({ error: 'Invalid assigned role.' });
      return;
    }

    const institutionId =
      assignedRole === 'institution_user'
        ? req.body?.['institutionId']
          ? Number(req.body['institutionId'])
          : target.requestedInstitutionId ?? target.institutionId
        : null;

    if (assignedRole === 'institution_user' && !institutionId) {
      res.status(400).json({ error: 'Please assign an institution for Institution User accounts.' });
      return;
    }

    const customPermissions = Array.isArray(req.body?.['customPermissions'])
      ? req.body['customPermissions'].map(String)
      : target.customPermissions;

    const [approved] = await db
      .update(users)
      .set({
        approvalStatus: 'approved',
        primaryRole: assignedRole,
        institutionId,
        customPermissions,
        isActive: true,
        failedLoginAttempts: 0,
        lockedUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, targetId))
      .returning();

    await createNotification({
      recipientUserId: targetId,
      recipientInstitutionId: institutionId,
      type: 'user_registration_approved',
      titleEn: 'UPFMS Account Approved',
      titleSi: 'ඔබගේ UPFMS ගිණුම අනුමත කරන ලදී',
      titleTa: 'உங்கள் UPFMS கணக்கு அங்கீகரிக்கப்பட்டது',
      messageEn: `Your account has been approved and assigned role "${assignedRole}". You now have portal access.`,
      messageSi: `ඔබගේ ගිණුම සුපර් ඇඩ්මින් විසින් අනුමත කර "${assignedRole}" පරිශීලක ගණය පවරන ලදී.`,
      messageTa: `உங்கள் கணக்கு அங்கீகரிக்கப்பட்டு "${assignedRole}" வகை ஒதுக்கப்பட்டுள்ளது.`,
      linkModule: 'dashboard',
    });

    await recordAuditLog({
      userId: req.dbUser!.id,
      userEmail: req.dbUser!.email,
      institutionId,
      action: 'USER_REGISTRATION_APPROVED',
      entityType: 'users',
      entityId: targetId,
      previousValues: { approvalStatus: target.approvalStatus, primaryRole: target.primaryRole },
      newValues: { approvalStatus: 'approved', primaryRole: assignedRole, institutionId },
      ipAddress: req.ip || '',
    });

    res.json({ user: toSafeDbUser(approved) });
  } catch (error) {
    console.error('Review user registration error:', error);
    res.status(500).json({ error: 'Failed to review registration request.' });
  }
});

export default router;

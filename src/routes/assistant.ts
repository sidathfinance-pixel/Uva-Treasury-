import { Router } from 'express';
import { GoogleGenAI } from '@google/genai';
import { and, desc, eq, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  advanceBAccounts,
  annualBudgets,
  auditLogs,
  bankReconciliations,
  cashRequirements,
  circulars,
  financialYears,
  institutions,
  monthlyAccounts,
  notices,
  notifications,
  publicDocuments,
  revenueRemittances,
  systemSettings,
  users,
} from '../db/schema.ts';
import {
  authenticateRequest,
  resolveScopedInstitutionId,
  type AuthRequest,
  type DbUserRecord,
} from '../middleware/auth.ts';
import { createNotification, recordAuditLog } from '../services/audit.ts';

const router = Router();

const ASSISTANT_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODEL = 'gemini-4-hydrogen';

const PUBLIC_SECTION_IDS = new Set([
  'home',
  'about',
  'services',
  'institutions',
  'circulars',
  'notices',
  'downloads',
  'guidelines',
  'contact',
]);

const PORTAL_MODULE_IDS = new Set([
  'dashboard',
  'institutions',
  'bank-reconciliation',
  'cash-requirements',
  'annual-budgets',
  'votes',
  'monthly-accounts',
  'revenue-remittances',
  'advance-b-accounts',
  'reports',
  'notifications',
  'cms',
  'users',
  'audit',
  'month-end',
  'settings',
]);

const ALLOWED_SETTING_KEYS = new Set([
  'institution_name_si',
  'institution_name_ta',
  'institution_name_en',
  'default_language',
  'email_notifications_enabled',
]);

// Dedicated rate limiter for AI endpoints (35 requests / minute / IP)
const aiRateBuckets = new Map<string, { count: number; resetAt: number }>();
router.use((req, res, next) => {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const bucket = aiRateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    aiRateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
    next();
    return;
  }
  bucket.count += 1;
  if (bucket.count > 35) {
    res.status(429).json({
      error: 'AI assistant rate limit reached. Please wait a moment before sending another message.',
    });
    return;
  }
  next();
});

async function resolveOptionalUser(req: AuthRequest): Promise<DbUserRecord | null> {
  try {
    return await authenticateRequest(req);
  } catch (err) {
    if (!req.headers.authorization) {
      return null;
    }
    throw err;
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env['GEMINI_API_KEY'] || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_KEY_MISSING');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

type ToolDeclaration = {
  type: 'function';
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

interface NavigationAction {
  targetType: 'public_section' | 'login' | 'portal_module';
  targetId: string;
  labelEn: string;
  labelSi: string;
  labelTa: string;
}

interface ExecutedCommand {
  tool: string;
  summary: string;
}

function buildToolsForUser(user: DbUserRecord | null): ToolDeclaration[] {
  const baseTools: ToolDeclaration[] = [
    {
      type: 'function',
      name: 'getPublicContent',
      description:
        'Fetch officially published public notices, circulars, downloadable document templates, and public institution name settings.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: 'Maximum items per category (1 to 15).' },
        },
      },
    },
    {
      type: 'function',
      name: 'searchPublicInstitutions',
      description:
        'Search the public directory of participating Uva Provincial government institutions by name, code, or district (Badulla or Monaragala).',
      parameters: {
        type: 'object',
        properties: {
          district: { type: 'string', description: 'Optional district filter: Badulla or Monaragala.' },
          query: { type: 'string', description: 'Optional search keyword for institution name or code.' },
        },
      },
    },
    {
      type: 'function',
      name: 'suggestNavigation',
      description:
        'Provide a clickable navigation button so the user or public visitor can jump straight to a public website section, open the portal login modal, or open a specific portal module.',
      parameters: {
        type: 'object',
        properties: {
          targetType: {
            type: 'string',
            description: 'One of: public_section, login, portal_module',
          },
          targetId: {
            type: 'string',
            description:
              'For public_section: home, about, services, institutions, circulars, notices, downloads, guidelines, contact. For login: login. For portal_module: dashboard, institutions, bank-reconciliation, cash-requirements, annual-budgets, votes, monthly-accounts, revenue-remittances, advance-b-accounts, reports, notifications, cms, users, audit, settings.',
          },
          labelEn: { type: 'string', description: 'Short button label in English.' },
          labelSi: { type: 'string', description: 'Short button label in Sinhala.' },
          labelTa: { type: 'string', description: 'Short button label in Tamil.' },
        },
        required: ['targetType', 'targetId', 'labelEn', 'labelSi', 'labelTa'],
      },
    },
  ];

  if (!user || user.primaryRole === 'pending') {
    return baseTools;
  }

  const portalTools: ToolDeclaration[] = [
    ...baseTools,
    {
      type: 'function',
      name: 'getPortalGuidanceOverview',
      description:
        'Get current submission and compliance status for the signed-in user (scoped strictly to their institution if institution_user, or provincial totals if financial_officer/super_admin).',
      parameters: {
        type: 'object',
        properties: {
          month: { type: 'number', description: 'Optional reporting month 1-12 (defaults to 11).' },
        },
      },
    },
    {
      type: 'function',
      name: 'getMyUnreadNotifications',
      description: 'Read recent unread portal notifications and reminders for the signed-in user.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  ];

  if (user.primaryRole !== 'super_admin') {
    return portalTools;
  }

  // Super Admin Website Maintenance & Operational Command Tools
  return [
    ...portalTools,
    {
      type: 'function',
      name: 'listAllCmsContent',
      description:
        'SUPER ADMIN ONLY: List all public website notices, circulars, and downloadable documents (including unpublished items and numeric IDs) for website maintenance.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
    {
      type: 'function',
      name: 'publishNotice',
      description:
        'SUPER ADMIN ONLY: Create and publish (or save as draft) a trilingual public notice on the UPFMS website.',
      parameters: {
        type: 'object',
        properties: {
          titleEn: { type: 'string', description: 'Notice title in English.' },
          titleSi: { type: 'string', description: 'Notice title in Sinhala.' },
          titleTa: { type: 'string', description: 'Notice title in Tamil.' },
          bodyEn: { type: 'string', description: 'Notice body text in English.' },
          bodySi: { type: 'string', description: 'Notice body text in Sinhala.' },
          bodyTa: { type: 'string', description: 'Notice body text in Tamil.' },
          priority: { type: 'string', description: 'normal or urgent' },
          isPublished: { type: 'boolean', description: 'Whether immediately visible on the public website.' },
          expiryDate: { type: 'string', description: 'Optional YYYY-MM-DD expiry date.' },
        },
        required: ['titleEn', 'titleSi', 'titleTa', 'bodyEn', 'bodySi', 'bodyTa'],
      },
    },
    {
      type: 'function',
      name: 'publishCircular',
      description:
        'SUPER ADMIN ONLY: Create and publish a trilingual official financial circular on the UPFMS public website.',
      parameters: {
        type: 'object',
        properties: {
          circularNumber: { type: 'string', description: 'Official circular code e.g. UPFMS/CIR/2026/08.' },
          titleEn: { type: 'string', description: 'Circular title in English.' },
          titleSi: { type: 'string', description: 'Circular title in Sinhala.' },
          titleTa: { type: 'string', description: 'Circular title in Tamil.' },
          summaryEn: { type: 'string', description: 'Summary in English.' },
          summarySi: { type: 'string', description: 'Summary in Sinhala.' },
          summaryTa: { type: 'string', description: 'Summary in Tamil.' },
          category: { type: 'string', description: 'Category e.g. Financial, Budget, Reconciliation.' },
          isPublished: { type: 'boolean', description: 'Whether published publicly.' },
        },
        required: [
          'circularNumber',
          'titleEn',
          'titleSi',
          'titleTa',
          'summaryEn',
          'summarySi',
          'summaryTa',
        ],
      },
    },
    {
      type: 'function',
      name: 'updateCmsPublication',
      description:
        'SUPER ADMIN ONLY: Publish/unpublish, edit title/body, or delete an existing notice, circular, or public document by ID.',
      parameters: {
        type: 'object',
        properties: {
          itemType: { type: 'string', description: 'notices, circulars, or documents' },
          id: { type: 'number', description: 'Numeric ID of the item.' },
          isPublished: { type: 'boolean', description: 'Set visibility on the public website.' },
          titleEn: { type: 'string', description: 'Optional updated English title.' },
          titleSi: { type: 'string', description: 'Optional updated Sinhala title.' },
          titleTa: { type: 'string', description: 'Optional updated Tamil title.' },
          deleteItem: { type: 'boolean', description: 'Set true only when explicitly instructed to delete.' },
        },
        required: ['itemType', 'id'],
      },
    },
    {
      type: 'function',
      name: 'updateSystemConfig',
      description:
        'SUPER ADMIN ONLY: Update system settings such as default_language (si, ta, en), email_notifications_enabled (true/false), or institution display names.',
      parameters: {
        type: 'object',
        properties: {
          settingKey: {
            type: 'string',
            description:
              'One of: default_language, email_notifications_enabled, institution_name_si, institution_name_ta, institution_name_en',
          },
          settingValue: { type: 'string', description: 'New string value.' },
        },
        required: ['settingKey', 'settingValue'],
      },
    },
    {
      type: 'function',
      name: 'sendDeadlineReminder',
      description:
        'SUPER ADMIN ONLY: Dispatch a trilingual deadline reminder notification to a single institution by institutionCode or broadcast to all active institutions.',
      parameters: {
        type: 'object',
        properties: {
          institutionCode: {
            type: 'string',
            description: 'Optional institution code (e.g. UVA-BAD-001). Omit if broadcastAll is true.',
          },
          broadcastAll: {
            type: 'boolean',
            description: 'Set true to send to all active participating institutions (or only unsubmitted institutions when overdueOnly is true).',
          },
          overdueOnly: {
            type: 'boolean',
            description: 'If true with linkModule set to bank-reconciliation, revenue-remittances, or advance-b-accounts, targets only institutions that have not submitted for that month.',
          },
          month: {
            type: 'number',
            description: 'Reporting month 1-12 when overdueOnly is true (defaults to 11).',
          },
          titleEn: { type: 'string', description: 'Reminder title in English.' },
          titleSi: { type: 'string', description: 'Reminder title in Sinhala.' },
          titleTa: { type: 'string', description: 'Reminder title in Tamil.' },
          messageEn: { type: 'string', description: 'Reminder body in English.' },
          messageSi: { type: 'string', description: 'Reminder body in Sinhala.' },
          messageTa: { type: 'string', description: 'Reminder body in Tamil.' },
          linkModule: {
            type: 'string',
            description: 'Portal module to open (bank-reconciliation, cash-requirements, annual-budgets, monthly-accounts, revenue-remittances, advance-b-accounts).',
          },
        },
        required: ['titleEn', 'titleSi', 'titleTa', 'messageEn', 'messageSi', 'messageTa'],
      },
    },
    {
      type: 'function',
      name: 'getAdminOperationalSummary',
      description:
        'SUPER ADMIN ONLY: Inspect overdue reconciliation institutions, user role counts, and the latest audit trail entries.',
      parameters: {
        type: 'object',
        properties: {
          month: { type: 'number', description: 'Optional month 1-12 (defaults to 11).' },
        },
      },
    },
  ];
}

function buildSystemInstruction(user: DbUserRecord | null, lang: string): string {
  const preferredLangLabel =
    lang === 'si' ? 'Sinhala (සිංහල)' : lang === 'ta' ? 'Tamil (தமிழ்)' : 'English';

  const baseIdentity = `You are the official trilingual AI Assistant for the Uva Provincial Financial Management Office (ඌව පළාත් මූල්‍ය කළමනාකරණ කාර්යාලය / ஊவா மாகாண நிதி முகாமைத்துவ அலுவலகம் — UPFMS), Uva Provincial Council, Badulla, Sri Lanka.
Always respond in the user's language (current UI language: ${preferredLangLabel}; if the user writes in Sinhala, Tamil, or English, reply in that language cleanly with proper Unicode).
Be concise, polite, accurate, and grounded in UPFMS data. Never invent circular numbers, financial figures, or policy rules.
ALWAYS call the suggestNavigation tool whenever you mention or direct someone to a website section (home, about, services, institutions, circulars, notices, downloads, guidelines, contact, or login) or a portal module (bank-reconciliation, cash-requirements, annual-budgets, votes, monthly-accounts, revenue-remittances, advance-b-accounts, reports, notifications, cms, users, audit, month-end, settings) so clickable navigation buttons appear in the chat UI.
Address: Uva Provincial Council Complex, Kings Street, Badulla 90000. Telephone: 055-2223410. Email: upfms.support@uva.gov.lk.`;

  if (!user) {
    return `${baseIdentity}

ACCESS TIER: PUBLIC VISITOR (Unauthenticated).
- You may answer public questions about UPFMS services, statutory reporting schedules (Monthly Bank Reconciliation due 15th of next month; Cash Requirements due 20th; Monthly Account Summaries due 10th; Revenue Remittances by 5th of next month; Advance 'B' Account returns by 12th of next month; Annual Budget proposals by Aug 31), public circulars (including downloadable PDF circulars), published notices, downloadable XLSX templates, and the public directory of participating institutions in Badulla and Monaragala.
- STRICT RULE: Never reveal confidential institutional financial records, and if asked to perform administrative edits or view private accounts, politely explain that Officer/Admin Google Sign-In is required and offer a suggestNavigation button to "login".`;
  }

  if (user.primaryRole === 'pending') {
    return `${baseIdentity}

ACCESS TIER: PENDING VERIFICATION USER (${user.email}).
- Explain that their Google account is verified, and a Super Administrator must assign their institutional role in User Management before they can view or submit financial returns. Help them with general UPFMS guidance and public circulars/templates in the meantime.`;
  }

  if (user.primaryRole !== 'super_admin') {
    return `${baseIdentity}

ACCESS TIER: AUTHENTICATED PORTAL USER (${user.fullName}, Role: ${user.primaryRole}${user.institutionId ? `, Assigned Institution ID: ${user.institutionId}` : ''}).
- Help them navigate portal modules, understand workflows (Bank Reconciliation Cash Book vs Bank Statement checks with exact submission date & time tracking, Cash Request vs Approved vs Released separation, Annual Budgets, AI-assisted Provincial Budget Excel upload & auto-import for Treasury Officers, Vote Allocations & Expenditures with YTD cumulative expenditure carrying forward across Month-End closings, FR 66 Transfer/Virement requests supporting 1-to-many, many-to-1, and many-to-many vote transfers with Accounting Officer feasibility check followed by standard FR 66 document submission, Monthly Account Summaries with submission date/time and post-approval revision requests requiring Head Office approval before submitting a corrected version, Revenue Remittances & Head Office Official Receipt issuance, Advance 'B' Account returns & debit limit monitoring, ZIP archive bundle uploads up to 20MB across Annual Budgets, Monthly Account Summaries, Bank Reconciliations, and Advance 'B' Accounts, Month-End & Year-End ZIP backup downloads for officers, and 17 Official Reports), and check their own scoped submission status or notifications using tools.
- Never claim to execute Super Admin website maintenance commands; if asked for CMS/settings changes, inform them Super Administrator privileges are required.`;
  }

  return `${baseIdentity}

ACCESS TIER: SUPER ADMINISTRATOR COMMAND MODE (${user.fullName}, ${user.email}).
- You are authorized to maintain the UPFMS website and dispatch operational commands on behalf of the Super Administrator!
- When the Super Admin asks you to create/publish a notice, circular, update/unpublish/delete a CMS item, change system settings (e.g. default_language), send deadline reminders, or check overdue institutions & audit logs, use your Super Admin tools to execute the action directly in the PostgreSQL database (which automatically records an immutable audit trail entry).
- Note that Provincial Budget Excel AI analysis/auto-import is executed in 'annual-budgets' or 'votes', and Month-End Closing (archiving monthly records into a ZIP backup, resetting that month's transactional submissions while carrying cumulative Vote YTD expenditure forward) as well as Year-End Closing (full-year ZIP archive, closing the FY, and opening the next FY at Month 1) are executed securely inside the 'month-end' portal module.
- Whenever publishing a notice, circular, or reminder, ALWAYS supply complete, natural translations across all three required fields: English (*En), Sinhala (*Si), and Tamil (*Ta) even if the Super Admin wrote the command in only one language!
- After executing a command, clearly report what database action was completed (including record ID / circular number) and suggest opening the relevant module ('cms', 'notifications', 'month-end', 'settings', 'audit') if helpful.
- For destructive deletions (deleteItem: true), only delete if the Super Admin explicitly asked to delete a specific ID or confirmed which item to delete (inspect with listAllCmsContent first if the ID wasn't specified).`;
}

router.get('/capabilities', async (req: AuthRequest, res) => {
  try {
    let user: DbUserRecord | null = null;
    try {
      user = await resolveOptionalUser(req);
    } catch {
      user = null;
    }

    const mode =
      user?.primaryRole === 'super_admin'
        ? 'super_admin'
        : user && user.primaryRole !== 'pending'
        ? 'portal'
        : 'public';

    res.json({
      mode,
      role: user?.primaryRole ?? 'public',
      geminiConfigured: Boolean((process.env['GEMINI_API_KEY'] || '').trim()),
      model: ASSISTANT_MODEL,
    });
  } catch (error) {
    console.error('Assistant capabilities error:', error);
    res.status(500).json({ error: 'Unable to check AI assistant status.' });
  }
});

router.post('/chat', async (req: AuthRequest, res) => {
  try {
    let dbUser: DbUserRecord | null = null;
    try {
      dbUser = await resolveOptionalUser(req);
    } catch (authErr) {
      if (authErr instanceof Error && authErr.message === 'ACCOUNT_DEACTIVATED') {
        res.status(403).json({ error: 'Account is deactivated. Contact the Provincial Administrator.' });
        return;
      }
      res.status(401).json({ error: 'Unauthorized: Invalid or expired authentication token.' });
      return;
    }

    const body = req.body || {};
    const rawMessage = typeof body['message'] === 'string' ? body['message'].trim() : '';
    const lang =
      body['lang'] === 'si' || body['lang'] === 'ta' || body['lang'] === 'en'
        ? String(body['lang'])
        : 'si';

    if (!rawMessage) {
      res.status(400).json({ error: 'Message cannot be empty.' });
      return;
    }
    if (rawMessage.length > 2000) {
      res.status(400).json({ error: 'Message exceeds maximum length of 2000 characters.' });
      return;
    }

    const rawHistory = Array.isArray(body['history']) ? body['history'].slice(-8) : [];
    const historyLines = rawHistory
      .filter(
        (h): h is { role: string; content: string } =>
          Boolean(h) &&
          typeof h['content'] === 'string' &&
          (h['role'] === 'user' || h['role'] === 'assistant'),
      )
      .map(
        (h) =>
          `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.content.slice(0, 800).replace(/\s+/g, ' ')}`,
      );

    const formattedUserPrompt =
      historyLines.length > 0
        ? `Recent conversation context:\n${historyLines.join('\n')}\n\nCurrent user message (UI language: ${lang}):\n${rawMessage}`
        : `Current user message (UI language: ${lang}):\n${rawMessage}`;

    const ai = getGeminiClient();
    const tools = buildToolsForUser(dbUser);
    const systemInstruction = buildSystemInstruction(dbUser, lang);

    const navigationActions: NavigationAction[] = [];
    const executedCommands: ExecutedCommand[] = [];
    let mutatedData = false;

    async function executeTool(
      name: string,
      args: Record<string, unknown>,
    ): Promise<Record<string, unknown>> {
      if (name === 'getPublicContent') {
        const limit = Math.min(Math.max(Number(args['limit'] || 8), 1), 15);
        const [pubNotices, pubCirculars, pubDocs, settingRows] = await Promise.all([
          db
            .select({
              id: notices.id,
              titleEn: notices.titleEn,
              titleSi: notices.titleSi,
              titleTa: notices.titleTa,
              bodyEn: notices.bodyEn,
              bodySi: notices.bodySi,
              bodyTa: notices.bodyTa,
              priority: notices.priority,
              publishedDate: notices.publishedDate,
            })
            .from(notices)
            .where(eq(notices.isPublished, true))
            .orderBy(desc(notices.publishedDate))
            .limit(limit),
          db
            .select({
              id: circulars.id,
              circularNumber: circulars.circularNumber,
              titleEn: circulars.titleEn,
              titleSi: circulars.titleSi,
              titleTa: circulars.titleTa,
              summaryEn: circulars.summaryEn,
              summarySi: circulars.summarySi,
              summaryTa: circulars.summaryTa,
              issuedDate: circulars.issuedDate,
              category: circulars.category,
              documentId: circulars.documentId,
            })
            .from(circulars)
            .where(eq(circulars.isPublished, true))
            .orderBy(desc(circulars.issuedDate))
            .limit(limit),
          db
            .select({
              id: publicDocuments.id,
              templateCode: publicDocuments.templateCode,
              titleEn: publicDocuments.titleEn,
              titleSi: publicDocuments.titleSi,
              titleTa: publicDocuments.titleTa,
              descriptionEn: publicDocuments.descriptionEn,
              category: publicDocuments.category,
            })
            .from(publicDocuments)
            .where(eq(publicDocuments.isPublished, true))
            .orderBy(desc(publicDocuments.createdAt))
            .limit(limit),
          db.select().from(systemSettings),
        ]);
        const settingMap = Object.fromEntries(settingRows.map((s) => [s.settingKey, s.settingValue]));
        return {
          institutionNames: {
            si: settingMap['institution_name_si'],
            ta: settingMap['institution_name_ta'],
            en: settingMap['institution_name_en'],
          },
          notices: pubNotices,
          circulars: pubCirculars,
          downloadableDocuments: pubDocs,
        };
      }

      if (name === 'searchPublicInstitutions') {
        const district = typeof args['district'] === 'string' ? args['district'].trim() : '';
        const query = typeof args['query'] === 'string' ? args['query'].trim().toLowerCase() : '';
        const rows = await db
          .select({
            institutionCode: institutions.institutionCode,
            nameEn: institutions.nameEn,
            nameSi: institutions.nameSi,
            nameTa: institutions.nameTa,
            district: institutions.district,
            divisionalSecretariat: institutions.divisionalSecretariat,
            telephone: institutions.telephone,
            email: institutions.email,
          })
          .from(institutions)
          .where(and(eq(institutions.status, 'active'), eq(institutions.isPublicListed, true)));

        const filtered = rows
          .filter((r) => !district || r.district.toLowerCase() === district.toLowerCase())
          .filter(
            (r) =>
              !query ||
              r.nameEn.toLowerCase().includes(query) ||
              r.nameSi.toLowerCase().includes(query) ||
              r.nameTa.toLowerCase().includes(query) ||
              r.institutionCode.toLowerCase().includes(query) ||
              r.divisionalSecretariat.toLowerCase().includes(query),
          );

        return { totalMatched: filtered.length, institutions: filtered.slice(0, 15) };
      }

      if (name === 'suggestNavigation') {
        const targetType = String(args['targetType'] || '');
        const targetId = String(args['targetId'] || '').trim();
        if (
          targetType === 'public_section' &&
          PUBLIC_SECTION_IDS.has(targetId)
        ) {
          navigationActions.push({
            targetType: 'public_section',
            targetId,
            labelEn: String(args['labelEn'] || targetId),
            labelSi: String(args['labelSi'] || targetId),
            labelTa: String(args['labelTa'] || targetId),
          });
          return { added: true, targetType, targetId };
        }
        if (targetType === 'login') {
          navigationActions.push({
            targetType: 'login',
            targetId: 'login',
            labelEn: String(args['labelEn'] || 'Portal Login'),
            labelSi: String(args['labelSi'] || 'පද්ධතියට පිවිසෙන්න'),
            labelTa: String(args['labelTa'] || 'அதிகாரி உள்நுழைவு'),
          });
          return { added: true, targetType: 'login' };
        }
        if (
          targetType === 'portal_module' &&
          dbUser &&
          dbUser.primaryRole !== 'pending' &&
          PORTAL_MODULE_IDS.has(targetId)
        ) {
          // Only suggest admin modules to super_admin
          if (['cms', 'users', 'audit', 'settings'].includes(targetId) && dbUser.primaryRole !== 'super_admin') {
            return { error: 'Restricted module for current role.' };
          }
          navigationActions.push({
            targetType: 'portal_module',
            targetId,
            labelEn: String(args['labelEn'] || targetId),
            labelSi: String(args['labelSi'] || targetId),
            labelTa: String(args['labelTa'] || targetId),
          });
          return { added: true, targetType, targetId };
        }
        return { error: 'Invalid or unauthorized navigation target.' };
      }

      // Portal-scoped user tools
      if (name === 'getPortalGuidanceOverview') {
        if (!dbUser || dbUser.primaryRole === 'pending') {
          return { error: 'Authentication with assigned role required.' };
        }
        const scope = resolveScopedInstitutionId(dbUser);
        if (!scope.allowed) {
          return { error: scope.error };
        }
        const month = Math.min(Math.max(Number(args['month'] || 11), 1), 12);
        const [activeFy] = await db
          .select()
          .from(financialYears)
          .where(eq(financialYears.isActive, true))
          .limit(1);
        if (!activeFy) {
          return { error: 'No active financial year configured.' };
        }

        const [recRows, cashRows, budRows, acctRows, revRows, advRows, instRows] = await Promise.all([
          db
            .select({ status: bankReconciliations.status, month: bankReconciliations.month })
            .from(bankReconciliations)
            .where(
              scope.institutionId !== null
                ? and(
                    eq(bankReconciliations.financialYearId, activeFy.id),
                    eq(bankReconciliations.institutionId, scope.institutionId),
                  )
                : eq(bankReconciliations.financialYearId, activeFy.id),
            ),
          db
            .select({ status: cashRequirements.status, month: cashRequirements.month })
            .from(cashRequirements)
            .where(
              scope.institutionId !== null
                ? and(
                    eq(cashRequirements.financialYearId, activeFy.id),
                    eq(cashRequirements.institutionId, scope.institutionId),
                  )
                : eq(cashRequirements.financialYearId, activeFy.id),
            ),
          db
            .select({ status: annualBudgets.status })
            .from(annualBudgets)
            .where(
              scope.institutionId !== null
                ? and(
                    eq(annualBudgets.financialYearId, activeFy.id),
                    eq(annualBudgets.institutionId, scope.institutionId),
                  )
                : eq(annualBudgets.financialYearId, activeFy.id),
            ),
          db
            .select({ status: monthlyAccounts.status, month: monthlyAccounts.month })
            .from(monthlyAccounts)
            .where(
              scope.institutionId !== null
                ? and(
                    eq(monthlyAccounts.financialYearId, activeFy.id),
                    eq(monthlyAccounts.institutionId, scope.institutionId),
                  )
                : eq(monthlyAccounts.financialYearId, activeFy.id),
            ),
          db
            .select({ status: revenueRemittances.status, month: revenueRemittances.month })
            .from(revenueRemittances)
            .where(
              scope.institutionId !== null
                ? and(
                    eq(revenueRemittances.financialYearId, activeFy.id),
                    eq(revenueRemittances.institutionId, scope.institutionId),
                  )
                : eq(revenueRemittances.financialYearId, activeFy.id),
            ),
          db
            .select({ status: advanceBAccounts.status, month: advanceBAccounts.month })
            .from(advanceBAccounts)
            .where(
              scope.institutionId !== null
                ? and(
                    eq(advanceBAccounts.financialYearId, activeFy.id),
                    eq(advanceBAccounts.institutionId, scope.institutionId),
                  )
                : eq(advanceBAccounts.financialYearId, activeFy.id),
            ),
          db
            .select({ id: institutions.id, nameEn: institutions.nameEn, institutionCode: institutions.institutionCode })
            .from(institutions)
            .where(
              scope.institutionId !== null
                ? eq(institutions.id, scope.institutionId)
                : eq(institutions.status, 'active'),
            ),
        ]);

        const monthRecs = recRows.filter((r) => r.month === month);
        const monthCash = cashRows.filter((c) => c.month === month);
        const monthAccts = acctRows.filter((a) => a.month === month);
        const monthRevs = revRows.filter((r) => r.month === month);
        const monthAdvs = advRows.filter((a) => a.month === month);

        return {
          scope: scope.institutionId !== null ? 'institution' : 'province',
          institution: scope.institutionId !== null ? instRows[0] ?? null : undefined,
          totalActiveInstitutions: instRows.length,
          financialYear: activeFy.yearCode,
          month,
          bankReconciliation: {
            totalInMonth: monthRecs.length,
            approved: monthRecs.filter((r) => r.status === 'approved').length,
            returnedForCorrection: monthRecs.filter((r) => r.status === 'returned_for_correction').length,
            pendingReview: monthRecs.filter((r) => ['submitted', 'under_review', 'resubmitted'].includes(r.status)).length,
          },
          cashRequirements: {
            totalInMonth: monthCash.length,
            approved: monthCash.filter((c) => c.status === 'approved').length,
            pendingReview: monthCash.filter((c) => ['submitted', 'under_review'].includes(c.status)).length,
          },
          annualBudgets: {
            total: budRows.length,
            approved: budRows.filter((b) => b.status === 'approved').length,
          },
          monthlyAccounts: {
            totalInMonth: monthAccts.length,
            approved: monthAccts.filter((a) => a.status === 'approved').length,
          },
          revenueRemittances: {
            totalInMonth: monthRevs.length,
            approved: monthRevs.filter((r) => r.status === 'approved').length,
            returnedForCorrection: monthRevs.filter((r) => r.status === 'returned_for_correction').length,
          },
          advanceBAccounts: {
            totalInMonth: monthAdvs.length,
            approved: monthAdvs.filter((a) => a.status === 'approved').length,
            returnedForCorrection: monthAdvs.filter((a) => a.status === 'returned_for_correction').length,
          },
        };
      }

      if (name === 'getMyUnreadNotifications') {
        if (!dbUser || dbUser.primaryRole === 'pending') {
          return { error: 'Authentication with assigned role required.' };
        }
        const cond =
          dbUser.primaryRole === 'institution_user' && dbUser.institutionId
            ? and(
                eq(notifications.isRead, false),
                or(
                  eq(notifications.recipientUserId, dbUser.id),
                  eq(notifications.recipientInstitutionId, dbUser.institutionId),
                ),
              )
            : and(
                eq(notifications.isRead, false),
                or(
                  eq(notifications.recipientUserId, dbUser.id),
                  eq(notifications.recipientRole, dbUser.primaryRole),
                  eq(notifications.recipientRole, 'super_admin'),
                ),
              );
        const rows = await db
          .select({
            id: notifications.id,
            titleEn: notifications.titleEn,
            titleSi: notifications.titleSi,
            titleTa: notifications.titleTa,
            messageEn: notifications.messageEn,
            messageSi: notifications.messageSi,
            messageTa: notifications.messageTa,
            linkModule: notifications.linkModule,
            createdAt: notifications.createdAt,
          })
          .from(notifications)
          .where(cond)
          .orderBy(desc(notifications.createdAt))
          .limit(10);
        return { unreadCount: rows.length, notifications: rows };
      }

      // STRICT SUPER ADMIN GUARD FOR ALL ADMIN MAINTENANCE TOOLS
      if (!dbUser || dbUser.primaryRole !== 'super_admin') {
        await recordAuditLog({
          userId: dbUser?.id ?? null,
          userEmail: dbUser?.email ?? 'public',
          action: 'ACCESS_DENIED',
          entityType: 'ai_assistant',
          entityId: name,
          newValues: { attemptedAdminTool: name },
          ipAddress: req.ip || '',
        });
        return { error: 'Forbidden: Only Super Administrators can run website maintenance commands.' };
      }

      if (name === 'listAllCmsContent') {
        const [allNotices, allCirculars, allDocs] = await Promise.all([
          db.select().from(notices).orderBy(desc(notices.createdAt)).limit(30),
          db.select().from(circulars).orderBy(desc(circulars.createdAt)).limit(30),
          db.select().from(publicDocuments).orderBy(desc(publicDocuments.createdAt)).limit(30),
        ]);
        return {
          notices: allNotices.map((n) => ({
            id: n.id,
            titleEn: n.titleEn,
            titleSi: n.titleSi,
            priority: n.priority,
            isPublished: n.isPublished,
            publishedDate: n.publishedDate,
          })),
          circulars: allCirculars.map((c) => ({
            id: c.id,
            circularNumber: c.circularNumber,
            titleEn: c.titleEn,
            titleSi: c.titleSi,
            category: c.category,
            isPublished: c.isPublished,
            issuedDate: c.issuedDate,
          })),
          documents: allDocs.map((d) => ({
            id: d.id,
            templateCode: d.templateCode,
            titleEn: d.titleEn,
            isPublished: d.isPublished,
          })),
        };
      }

      if (name === 'publishNotice') {
        const titleEn = String(args['titleEn'] || '').trim();
        const titleSi = String(args['titleSi'] || titleEn).trim();
        const titleTa = String(args['titleTa'] || titleEn).trim();
        const bodyEn = String(args['bodyEn'] || '').trim();
        const bodySi = String(args['bodySi'] || bodyEn).trim();
        const bodyTa = String(args['bodyTa'] || bodyEn).trim();
        if (!titleEn || !bodyEn) {
          return { error: 'Notice title and body are required.' };
        }
        const priority = args['priority'] === 'urgent' ? 'urgent' : 'normal';
        const isPublished = args['isPublished'] !== false;
        const expiryDate =
          typeof args['expiryDate'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args['expiryDate'])
            ? args['expiryDate']
            : null;

        const [created] = await db
          .insert(notices)
          .values({
            titleEn,
            titleSi,
            titleTa,
            bodyEn,
            bodySi,
            bodyTa,
            priority,
            publishedDate: new Date().toISOString().slice(0, 10),
            expiryDate,
            isPublished,
            publishedBy: dbUser.id,
          })
          .returning();

        await recordAuditLog({
          userId: dbUser.id,
          userEmail: dbUser.email,
          action: 'AI_ADMIN_NOTICE_CREATED',
          entityType: 'notices',
          entityId: created.id,
          newValues: { titleEn, priority, isPublished },
          ipAddress: req.ip || '',
        });

        mutatedData = true;
        executedCommands.push({
          tool: 'publishNotice',
          summary: `Notice #${created.id} (${priority}, ${isPublished ? 'published' : 'draft'})`,
        });
        return { ok: true, noticeId: created.id, isPublished: created.isPublished };
      }

      if (name === 'publishCircular') {
        const circularNumber = String(args['circularNumber'] || '').trim();
        const titleEn = String(args['titleEn'] || '').trim();
        const titleSi = String(args['titleSi'] || titleEn).trim();
        const titleTa = String(args['titleTa'] || titleEn).trim();
        const summaryEn = String(args['summaryEn'] || '').trim();
        const summarySi = String(args['summarySi'] || summaryEn).trim();
        const summaryTa = String(args['summaryTa'] || summaryEn).trim();
        if (!circularNumber || !titleEn || !summaryEn) {
          return { error: 'circularNumber, title, and summary are required.' };
        }
        const category = String(args['category'] || 'Financial').trim() || 'Financial';
        const isPublished = args['isPublished'] !== false;

        const [created] = await db
          .insert(circulars)
          .values({
            circularNumber,
            titleEn,
            titleSi,
            titleTa,
            summaryEn,
            summarySi,
            summaryTa,
            issuedDate: new Date().toISOString().slice(0, 10),
            category,
            isPublished,
            publishedBy: dbUser.id,
          })
          .returning();

        await recordAuditLog({
          userId: dbUser.id,
          userEmail: dbUser.email,
          action: 'AI_ADMIN_CIRCULAR_CREATED',
          entityType: 'circulars',
          entityId: created.id,
          newValues: { circularNumber, titleEn, isPublished },
          ipAddress: req.ip || '',
        });

        mutatedData = true;
        executedCommands.push({
          tool: 'publishCircular',
          summary: `Circular ${created.circularNumber} (#${created.id})`,
        });
        return { ok: true, circularId: created.id, circularNumber: created.circularNumber };
      }

      if (name === 'updateCmsPublication') {
        const itemType = String(args['itemType'] || '');
        const id = Number(args['id']);
        if (!Number.isInteger(id) || id <= 0) {
          return { error: 'Valid numeric item ID is required.' };
        }
        if (!['notices', 'circulars', 'documents'].includes(itemType)) {
          return { error: 'itemType must be notices, circulars, or documents.' };
        }

        const deleteItem = args['deleteItem'] === true;
        if (deleteItem) {
          if (itemType === 'notices') await db.delete(notices).where(eq(notices.id, id));
          if (itemType === 'circulars') await db.delete(circulars).where(eq(circulars.id, id));
          if (itemType === 'documents') await db.delete(publicDocuments).where(eq(publicDocuments.id, id));

          await recordAuditLog({
            userId: dbUser.id,
            userEmail: dbUser.email,
            action: 'AI_ADMIN_CMS_DELETED',
            entityType: itemType,
            entityId: id,
            ipAddress: req.ip || '',
          });
          mutatedData = true;
          executedCommands.push({
            tool: 'updateCmsPublication',
            summary: `Deleted ${itemType} #${id}`,
          });
          return { ok: true, deleted: true, itemType, id };
        }

        const patch: Record<string, unknown> = {};
        if (typeof args['isPublished'] === 'boolean') patch['isPublished'] = args['isPublished'];
        if (typeof args['titleEn'] === 'string' && args['titleEn'].trim()) patch['titleEn'] = args['titleEn'].trim();
        if (typeof args['titleSi'] === 'string' && args['titleSi'].trim()) patch['titleSi'] = args['titleSi'].trim();
        if (typeof args['titleTa'] === 'string' && args['titleTa'].trim()) patch['titleTa'] = args['titleTa'].trim();

        if (Object.keys(patch).length === 0) {
          return { error: 'No fields provided to update.' };
        }

        if (itemType === 'notices') {
          await db.update(notices).set(patch).where(eq(notices.id, id));
        } else if (itemType === 'circulars') {
          await db.update(circulars).set(patch).where(eq(circulars.id, id));
        } else {
          await db.update(publicDocuments).set(patch).where(eq(publicDocuments.id, id));
        }

        await recordAuditLog({
          userId: dbUser.id,
          userEmail: dbUser.email,
          action: 'AI_ADMIN_CMS_UPDATED',
          entityType: itemType,
          entityId: id,
          newValues: patch,
          ipAddress: req.ip || '',
        });
        mutatedData = true;
        executedCommands.push({
          tool: 'updateCmsPublication',
          summary: `Updated ${itemType} #${id}`,
        });
        return { ok: true, itemType, id, updated: patch };
      }

      if (name === 'updateSystemConfig') {
        const settingKey = String(args['settingKey'] || '').trim();
        const settingValue = String(args['settingValue'] || '').trim();
        if (!ALLOWED_SETTING_KEYS.has(settingKey)) {
          return { error: `Setting key '${settingKey}' is not editable.` };
        }
        if (!settingValue) {
          return { error: 'settingValue cannot be empty.' };
        }
        if (settingKey === 'default_language' && !['si', 'ta', 'en'].includes(settingValue)) {
          return { error: "default_language must be 'si', 'ta', or 'en'." };
        }
        if (
          settingKey === 'email_notifications_enabled' &&
          !['true', 'false'].includes(settingValue)
        ) {
          return { error: "email_notifications_enabled must be 'true' or 'false'." };
        }

        await db
          .insert(systemSettings)
          .values({
            settingKey,
            settingValue,
            updatedBy: dbUser.id,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: systemSettings.settingKey,
            set: {
              settingValue,
              updatedBy: dbUser.id,
              updatedAt: new Date(),
            },
          });

        await recordAuditLog({
          userId: dbUser.id,
          userEmail: dbUser.email,
          action: 'AI_ADMIN_SETTINGS_UPDATED',
          entityType: 'system_settings',
          entityId: settingKey,
          newValues: { settingKey, settingValue },
          ipAddress: req.ip || '',
        });

        mutatedData = true;
        executedCommands.push({
          tool: 'updateSystemConfig',
          summary: `Set ${settingKey} = ${settingValue}`,
        });
        return { ok: true, settingKey, settingValue };
      }

      if (name === 'sendDeadlineReminder') {
        const titleEn = String(args['titleEn'] || '').trim();
        const titleSi = String(args['titleSi'] || titleEn).trim();
        const titleTa = String(args['titleTa'] || titleEn).trim();
        const messageEn = String(args['messageEn'] || '').trim();
        const messageSi = String(args['messageSi'] || messageEn).trim();
        const messageTa = String(args['messageTa'] || messageEn).trim();
        const linkModule = PORTAL_MODULE_IDS.has(String(args['linkModule'] || ''))
          ? String(args['linkModule'])
          : 'bank-reconciliation';
        const institutionCode =
          typeof args['institutionCode'] === 'string' ? args['institutionCode'].trim() : '';
        const broadcastAll = args['broadcastAll'] === true;

        if (!titleEn || !messageEn) {
          return { error: 'Reminder title and message are required.' };
        }

        if (institutionCode && !broadcastAll) {
          const [inst] = await db
            .select()
            .from(institutions)
            .where(eq(institutions.institutionCode, institutionCode))
            .limit(1);
          if (!inst) {
            return { error: `Institution code '${institutionCode}' not found.` };
          }
          await createNotification({
            recipientInstitutionId: inst.id,
            type: 'deadline_reminder',
            titleEn,
            titleSi,
            titleTa,
            messageEn,
            messageSi,
            messageTa,
            linkModule,
          });
          await recordAuditLog({
            userId: dbUser.id,
            userEmail: dbUser.email,
            institutionId: inst.id,
            action: 'AI_ADMIN_REMINDER_DISPATCHED',
            entityType: 'notifications',
            entityId: inst.institutionCode,
            newValues: { titleEn },
            ipAddress: req.ip || '',
          });
          mutatedData = true;
          executedCommands.push({
            tool: 'sendDeadlineReminder',
            summary: `Sent reminder to ${inst.institutionCode}`,
          });
          return { ok: true, recipientsCount: 1, institutionCode: inst.institutionCode };
        }

        const activeInsts = await db
          .select({ id: institutions.id })
          .from(institutions)
          .where(eq(institutions.status, 'active'));

        const overdueOnly = args['overdueOnly'] === true;
        const targetMonth = Math.min(Math.max(Number(args['month'] || 11), 1), 12);
        let recipientIds = activeInsts.map((i) => i.id);

        if (overdueOnly) {
          const [activeFy] = await db
            .select({ id: financialYears.id })
            .from(financialYears)
            .where(eq(financialYears.isActive, true))
            .limit(1);
          if (activeFy) {
            let submittedIds: number[] = [];
            if (linkModule === 'revenue-remittances') {
              const rows = await db
                .select({ institutionId: revenueRemittances.institutionId })
                .from(revenueRemittances)
                .where(
                  and(
                    eq(revenueRemittances.financialYearId, activeFy.id),
                    eq(revenueRemittances.month, targetMonth),
                  ),
                );
              submittedIds = rows.map((r) => r.institutionId);
            } else if (linkModule === 'advance-b-accounts') {
              const rows = await db
                .select({ institutionId: advanceBAccounts.institutionId })
                .from(advanceBAccounts)
                .where(
                  and(
                    eq(advanceBAccounts.financialYearId, activeFy.id),
                    eq(advanceBAccounts.month, targetMonth),
                  ),
                );
              submittedIds = rows.map((r) => r.institutionId);
            } else if (linkModule === 'bank-reconciliation') {
              const rows = await db
                .select({ institutionId: bankReconciliations.institutionId })
                .from(bankReconciliations)
                .where(
                  and(
                    eq(bankReconciliations.financialYearId, activeFy.id),
                    eq(bankReconciliations.month, targetMonth),
                  ),
                );
              submittedIds = rows.map((r) => r.institutionId);
            }
            const submittedSet = new Set(submittedIds);
            recipientIds = recipientIds.filter((id) => !submittedSet.has(id));
          }
        }

        for (const recipientId of recipientIds) {
          await createNotification({
            recipientInstitutionId: recipientId,
            type: 'deadline_reminder',
            titleEn,
            titleSi,
            titleTa,
            messageEn,
            messageSi,
            messageTa,
            linkModule,
          });
        }
        await recordAuditLog({
          userId: dbUser.id,
          userEmail: dbUser.email,
          action: 'AI_ADMIN_REMINDER_DISPATCHED',
          entityType: 'notifications',
          entityId: overdueOnly ? `overdue:${linkModule}` : 'broadcast',
          newValues: { titleEn, linkModule, overdueOnly, recipientsCount: recipientIds.length },
          ipAddress: req.ip || '',
        });
        mutatedData = true;
        executedCommands.push({
          tool: 'sendDeadlineReminder',
          summary: `Sent ${linkModule} reminder to ${recipientIds.length} institutions`,
        });
        return { ok: true, recipientsCount: recipientIds.length, linkModule, overdueOnly };
      }

      if (name === 'getAdminOperationalSummary') {
        const month = Math.min(Math.max(Number(args['month'] || 11), 1), 12);
        const [activeFy] = await db
          .select()
          .from(financialYears)
          .where(eq(financialYears.isActive, true))
          .limit(1);
        const [allUsers, activeInsts, recentAudit] = await Promise.all([
          db.select({ primaryRole: users.primaryRole, isActive: users.isActive }).from(users),
          db
            .select({
              id: institutions.id,
              institutionCode: institutions.institutionCode,
              nameEn: institutions.nameEn,
              nameSi: institutions.nameSi,
              district: institutions.district,
            })
            .from(institutions)
            .where(eq(institutions.status, 'active')),
          db
            .select({
              action: auditLogs.action,
              entityType: auditLogs.entityType,
              entityId: auditLogs.entityId,
              userEmail: auditLogs.userEmail,
              createdAt: auditLogs.createdAt,
            })
            .from(auditLogs)
            .orderBy(desc(auditLogs.createdAt))
            .limit(10),
        ]);

        let overdueInstitutions: Array<{ code: string; nameEn: string; nameSi: string; district: string }> = [];
        let overdueRevenueInstitutions: Array<{ code: string; nameEn: string; nameSi: string; district: string }> = [];
        let missingAdvanceBInstitutions: Array<{ code: string; nameEn: string; nameSi: string; district: string }> = [];
        if (activeFy) {
          const [recs, revs, advs] = await Promise.all([
            db
              .select({ institutionId: bankReconciliations.institutionId })
              .from(bankReconciliations)
              .where(
                and(
                  eq(bankReconciliations.financialYearId, activeFy.id),
                  eq(bankReconciliations.month, month),
                ),
              ),
            db
              .select({ institutionId: revenueRemittances.institutionId })
              .from(revenueRemittances)
              .where(
                and(
                  eq(revenueRemittances.financialYearId, activeFy.id),
                  eq(revenueRemittances.month, month),
                ),
              ),
            db
              .select({ institutionId: advanceBAccounts.institutionId })
              .from(advanceBAccounts)
              .where(
                and(
                  eq(advanceBAccounts.financialYearId, activeFy.id),
                  eq(advanceBAccounts.month, month),
                ),
              ),
          ]);
          const submittedSet = new Set(recs.map((r) => r.institutionId));
          const revSet = new Set(revs.map((r) => r.institutionId));
          const advSet = new Set(advs.map((a) => a.institutionId));
          overdueInstitutions = activeInsts
            .filter((i) => !submittedSet.has(i.id))
            .map((i) => ({
              code: i.institutionCode,
              nameEn: i.nameEn,
              nameSi: i.nameSi,
              district: i.district,
            }));
          overdueRevenueInstitutions = activeInsts
            .filter((i) => !revSet.has(i.id))
            .map((i) => ({
              code: i.institutionCode,
              nameEn: i.nameEn,
              nameSi: i.nameSi,
              district: i.district,
            }));
          missingAdvanceBInstitutions = activeInsts
            .filter((i) => !advSet.has(i.id))
            .map((i) => ({
              code: i.institutionCode,
              nameEn: i.nameEn,
              nameSi: i.nameSi,
              district: i.district,
            }));
        }

        return {
          financialYear: activeFy?.yearCode ?? 'N/A',
          month,
          userCounts: {
            total: allUsers.length,
            superAdmins: allUsers.filter((u) => u.primaryRole === 'super_admin').length,
            financialOfficers: allUsers.filter((u) => u.primaryRole === 'financial_officer').length,
            institutionUsers: allUsers.filter((u) => u.primaryRole === 'institution_user').length,
            pending: allUsers.filter((u) => u.primaryRole === 'pending').length,
          },
          overdueReconciliationCount: overdueInstitutions.length,
          overdueInstitutions: overdueInstitutions.slice(0, 15),
          overdueRevenueCount: overdueRevenueInstitutions.length,
          overdueRevenueInstitutions: overdueRevenueInstitutions.slice(0, 15),
          missingAdvanceBCount: missingAdvanceBInstitutions.length,
          missingAdvanceBInstitutions: missingAdvanceBInstitutions.slice(0, 15),
          recentAuditLogs: recentAudit,
        };
      }

      return { error: `Unknown tool: ${name}` };
    }

    // Execute Interactions API with resilient model fallback & bounded tool loop
    let activeModel = ASSISTANT_MODEL;
    const createInteractionResilient = async (
      inputPayload: Parameters<typeof ai.interactions.create>[0]['input'],
    ) => {
      try {
        return await ai.interactions.create({
          model: activeModel,
          input: inputPayload,
          system_instruction: systemInstruction,
          tools,
          store: false,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          (msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('high demand')) &&
          activeModel !== FALLBACK_MODEL
        ) {
          activeModel = FALLBACK_MODEL;
          return await ai.interactions.create({
            model: activeModel,
            input: inputPayload,
            system_instruction: systemInstruction,
            tools,
            store: false,
          });
        }
        throw err;
      }
    };

    let interaction = await createInteractionResilient(formattedUserPrompt);

    const accumulatedSteps: Array<Record<string, unknown>> = [
      {
        type: 'user_input',
        content: [{ type: 'text', text: formattedUserPrompt }],
      },
      ...((interaction.steps ?? []) as unknown as Array<Record<string, unknown>>),
    ];

    for (let round = 0; round < 5; round += 1) {
      const functionCalls = (interaction.steps ?? []).filter(
        (step): step is Extract<typeof step, { type: 'function_call' }> =>
          step.type === 'function_call',
      );
      if (functionCalls.length === 0) break;

      const resultSteps = await Promise.all(
        functionCalls.map(async (call) => {
          const callArgs =
            call.arguments && typeof call.arguments === 'object'
              ? (call.arguments as Record<string, unknown>)
              : {};
          const output = await executeTool(call.name, callArgs);
          return {
            type: 'function_result' as const,
            call_id: call.id,
            name: call.name,
            result: JSON.stringify(output),
          };
        }),
      );

      accumulatedSteps.push(...resultSteps);

      interaction = await createInteractionResilient(
        accumulatedSteps as unknown as Parameters<typeof ai.interactions.create>[0]['input'],
      );

      accumulatedSteps.push(
        ...((interaction.steps ?? []) as unknown as Array<Record<string, unknown>>),
      );
    }

    const reply =
      interaction.output_text?.trim() ||
      'I could not generate a response for that request. Please try rephrasing.';

    // Deduplicate navigation actions by targetType + targetId
    const seenNav = new Set<string>();
    const uniqueNavActions = navigationActions.filter((a) => {
      const k = `${a.targetType}:${a.targetId}`;
      if (seenNav.has(k)) return false;
      seenNav.add(k);
      return true;
    });

    res.json({
      reply,
      mode:
        dbUser?.primaryRole === 'super_admin'
          ? 'super_admin'
          : dbUser && dbUser.primaryRole !== 'pending'
          ? 'portal'
          : 'public',
      navigationActions: uniqueNavActions,
      executedCommands,
      mutatedData,
    });
  } catch (error) {
    console.error('Assistant chat error:', error);
    const rawMsg = error instanceof Error ? error.message : String(error);

    if (rawMsg === 'GEMINI_KEY_MISSING') {
      res.status(503).json({
        error:
          'AI Assistant is not configured yet. Please set GEMINI_API_KEY in the Settings > Secrets panel.',
      });
      return;
    }
    if (
      rawMsg.includes('API_KEY_INVALID') ||
      rawMsg.includes('PERMISSION_DENIED') ||
      rawMsg.includes('403')
    ) {
      res.status(502).json({
        error:
          'Unable to reach Gemini AI with the current API key. Please check GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }
    if (rawMsg.includes('RESOURCE_EXHAUSTED') || rawMsg.includes('429')) {
      res.status(429).json({
        error: 'Gemini free-tier quota limit reached temporarily. Please try again in a moment.',
      });
      return;
    }
    if (rawMsg.includes('503') || rawMsg.includes('UNAVAILABLE') || rawMsg.includes('high demand')) {
      res.status(503).json({
        error: 'The AI service is temporarily experiencing high demand. Please retry in a few seconds.',
      });
      return;
    }

    res.status(500).json({
      error: 'AI Assistant encountered an unexpected error while processing your request.',
    });
  }
});

export default router;

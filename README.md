# Uva Provincial Financial Management System (UPFMS)

**Official Institution:** ඌව පළාත් මූල්‍ය කළමනාකරණ කාර්යාලය / ஊவா மாகாண நிதி முகாமைத்துவ அலுவலகம் (Uva Provincial Financial Management Office, Sri Lanka)

## 1. System Architecture & Technology Notes

In this AI Studio Cloud Run / Node.js runtime, UPFMS is implemented as a full-stack TypeScript application backed by **Cloud SQL for PostgreSQL** and **Firebase Authentication**:

- **Frontend:** React 19, TypeScript, Tailwind CSS v4 (`src/index.css`, `src/components/*`), trilingual Sinhala/Tamil/English dictionary (`src/i18n/translations.ts`, defaulting to Sinhala `si`, with `Noto Sans Sinhala` and `Noto Sans Tamil`).
- **Backend API:** Node.js + Express (`server.ts`, `src/routes/*`) with Drizzle ORM (`src/db/schema.ts`), decimal-safe integer-cent LKR arithmetic (`src/lib/financial.ts`), private document storage (`storage/private_documents/`), and immutable audit logging (`src/services/audit.ts`).
- **Database:** Cloud SQL for PostgreSQL (`src/db/schema.ts`, 25 normalized tables). All monetary columns use `NUMERIC(15, 2)` in `LKR`.

## 2. Database Entity Relationship Overview

- **Governance & Access:** `roles`, `permissions`, `role_permissions`, `users`, `user_roles`, `login_activities`, `audit_logs`, `system_settings`
- **Calendar:** `financial_years`, `submission_periods`
- **Institutions:** `institution_categories`, `institutions` (linked to `bank_accounts`)
- **Submissions & Controls:**
  - `bank_reconciliations` (unique per `institution_id, financial_year_id, month, bank_account_id`)
  - `cash_requirements` -> `cash_requirement_items` -> `cash_releases` (Requested, Approved, and Released stored independently)
  - `annual_budgets` -> `annual_budget_items` (historical years preserved via `(institution_id, financial_year_id)`)
  - `vote_allocations` -> `vote_adjustments`, `vote_expenditures` (`revised = original + additional`, `remaining = revised - expenditure`)
  - `monthly_accounts`
- **Documents & Public Website CMS:** `document_attachments`, `circulars`, `notices`, `public_documents`, `notifications`

## 3. Running Locally & Verification

1. Ensure `.env` has Cloud SQL variables (`SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`) and `firebase-applet-config.json` is present.
2. Push schema: `npx drizzle-kit push --config=src/db/drizzle.config.ts`
3. Run tests: `npm test`
4. Typecheck & build: `npm run lint && npm run build`
5. Start server: `npm run dev` (development) or `npm start` (production on port 3000)

## 4. Security & Deployment Checklist

- Firebase ID tokens verified server-side via `firebase-admin` on every `/api/*` route except `/api/public/*`.
- Strict institution-level isolation via `resolveScopedInstitutionId`: `institution_user` accounts are locked to their assigned `institution_id` on the server; cross-institution attempts return HTTP `403` and log `ACCESS_DENIED` in `audit_logs`.
- Uploaded attachments are stored outside public static directories in `storage/private_documents/` with UUID filenames, MIME/extension allowlists, and `path.resolve` confinement checks.
- Initial sample records in the database are marked `is_demo_data = true` and labeled `[Sample]` / `[නියැදි]`.

import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// 1. Financial Years & Reporting Periods
export const financialYears = pgTable('financial_years', {
  id: serial('id').primaryKey(),
  yearCode: text('year_code').notNull().unique(), // e.g., "2025", "2026"
  labelEn: text('label_en').notNull(),
  labelSi: text('label_si').notNull(),
  labelTa: text('label_ta').default('').notNull(),
  startDate: text('start_date').notNull(), // YYYY-MM-DD
  endDate: text('end_date').notNull(),
  isActive: boolean('is_active').default(false).notNull(),
  isClosed: boolean('is_closed').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const submissionPeriods = pgTable(
  'submission_periods',
  {
    id: serial('id').primaryKey(),
    financialYearId: integer('financial_year_id')
      .references(() => financialYears.id)
      .notNull(),
    moduleType: text('module_type').notNull(), // bank_reconciliation | cash_requirement | monthly_account | annual_budget
    month: integer('month').notNull(), // 1-12 or 0 for annual
    deadlineDate: text('deadline_date').notNull(), // YYYY-MM-DD
    isOpen: boolean('is_open').default(true).notNull(),
    reminderDaysBefore: integer('reminder_days_before').default(5).notNull(),
    reminderSentAt: timestamp('reminder_sent_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('sub_period_year_mod_month_idx').on(
      table.financialYearId,
      table.moduleType,
      table.month,
    ),
  ],
);

// 2. Institution Categories & Registry
export const institutionCategories = pgTable('institution_categories', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  nameEn: text('name_en').notNull(),
  nameSi: text('name_si').notNull(),
  nameTa: text('name_ta').default('').notNull(),
  isProvincialCouncil: boolean('is_provincial_council').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const institutions = pgTable(
  'institutions',
  {
    id: serial('id').primaryKey(),
    institutionCode: text('institution_code').notNull().unique(),
    nameEn: text('name_en').notNull(),
    nameSi: text('name_si').notNull(),
    nameTa: text('name_ta').default('').notNull(),
    categoryId: integer('category_id')
      .references(() => institutionCategories.id)
      .notNull(),
    institutionType: text('institution_type').notNull(),
    parentDepartmentEn: text('parent_department_en').default('').notNull(),
    parentDepartmentSi: text('parent_department_si').default('').notNull(),
    parentDepartmentTa: text('parent_department_ta').default('').notNull(),
    district: text('district').notNull(), // Badulla | Monaragala
    divisionalSecretariat: text('divisional_secretariat').default('').notNull(),
    addressEn: text('address_en').default('').notNull(),
    addressSi: text('address_si').default('').notNull(),
    addressTa: text('address_ta').default('').notNull(),
    telephone: text('telephone').default('').notNull(),
    email: text('email').default('').notNull(),
    headOfInstitution: text('head_of_institution').default('').notNull(),
    accountOfficerName: text('account_officer_name').default('').notNull(),
    accountOfficerContact: text('account_officer_contact').default('').notNull(),
    status: text('status').default('active').notNull(), // active | inactive | archived
    requiredReports: jsonb('required_reports')
      .$type<string[]>()
      .default([
        'bank_reconciliation',
        'monthly_account',
        'annual_budget',
        'cash_requirement',
        'revenue_remittance',
        'advance_b_account',
      ])
      .notNull(),
    isPublicListed: boolean('is_public_listed').default(true).notNull(),
    isDemoData: boolean('is_demo_data').default(false).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
    deletedAt: timestamp('deleted_at'),
  },
  (table) => [
    index('inst_district_idx').on(table.district),
    index('inst_status_idx').on(table.status),
  ],
);

// 3. RBAC: Roles, Permissions, Users
export const roles = pgTable('roles', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(), // super_admin | financial_officer | institution_user | pending
  nameEn: text('name_en').notNull(),
  nameSi: text('name_si').notNull(),
  nameTa: text('name_ta').default('').notNull(),
  descriptionEn: text('description_en').default('').notNull(),
  descriptionSi: text('description_si').default('').notNull(),
  descriptionTa: text('description_ta').default('').notNull(),
});

export const permissions = pgTable('permissions', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  nameEn: text('name_en').notNull(),
  nameSi: text('name_si').notNull(),
  nameTa: text('name_ta').default('').notNull(),
  module: text('module').notNull(),
});

export const rolePermissions = pgTable(
  'role_permissions',
  {
    id: serial('id').primaryKey(),
    roleId: integer('role_id')
      .references(() => roles.id)
      .notNull(),
    permissionId: integer('permission_id')
      .references(() => permissions.id)
      .notNull(),
  },
  (table) => [
    uniqueIndex('role_perm_unique_idx').on(table.roleId, table.permissionId),
  ],
);

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').unique(), // Firebase Auth UID (bound on Google Sign-In)
    username: text('username'), // Optional local username for Username+Password auth (case-insensitive unique enforced in app)
    passwordHash: text('password_hash'), // Server-side scrypt hash (never returned to client)
    email: text('email').notNull().unique(),
    fullName: text('full_name').default('').notNull(),
    designation: text('designation').default('').notNull(),
    telephone: text('telephone').default('').notNull(),
    institutionId: integer('institution_id').references(() => institutions.id),
    requestedInstitutionId: integer('requested_institution_id').references(() => institutions.id),
    requestedRole: text('requested_role').default('institution_user').notNull(),
    registrationNote: text('registration_note').default('').notNull(),
    approvalStatus: text('approval_status').default('approved').notNull(), // pending | approved | rejected
    primaryRole: text('primary_role').default('pending').notNull(), // super_admin | financial_officer | institution_user | pending
    customPermissions: jsonb('custom_permissions').$type<string[]>().default([]).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    preferredLanguage: text('preferred_language').default('si').notNull(),
    failedLoginAttempts: integer('failed_login_attempts').default(0).notNull(),
    lockedUntil: timestamp('locked_until'),
    lastLoginAt: timestamp('last_login_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('users_username_idx').on(table.username),
    index('users_inst_idx').on(table.institutionId),
    index('users_role_idx').on(table.primaryRole),
    index('users_approval_idx').on(table.approvalStatus),
  ],
);

export const userRoles = pgTable(
  'user_roles',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id)
      .notNull(),
    roleId: integer('role_id')
      .references(() => roles.id)
      .notNull(),
    assignedBy: integer('assigned_by').references(() => users.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('user_role_unique_idx').on(table.userId, table.roleId),
  ],
);

export const loginActivities = pgTable('login_activities', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id),
  email: text('email').notNull(),
  ipAddress: text('ip_address').default('').notNull(),
  userAgent: text('user_agent').default('').notNull(),
  status: text('status').notNull(), // success | denied | suspicious_challenge | step_up_verified
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const userSessions = pgTable(
  'user_sessions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id)
      .notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    rememberDevice: boolean('remember_device').default(false).notNull(),
    deviceSignature: text('device_signature').default('').notNull(),
    ipAddress: text('ip_address').default('').notNull(),
    userAgent: text('user_agent').default('').notNull(),
    stepUpRequired: boolean('step_up_required').default(false).notNull(),
    stepUpReason: text('step_up_reason').default('').notNull(),
    lastVerifiedAt: timestamp('last_verified_at').defaultNow().notNull(),
    lastActiveAt: timestamp('last_active_at').defaultNow().notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    revokedAt: timestamp('revoked_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('user_sessions_user_idx').on(table.userId),
    index('user_sessions_expires_idx').on(table.expiresAt),
  ],
);

// 4. Bank Accounts & Document Storage
export const bankAccounts = pgTable('bank_accounts', {
  id: serial('id').primaryKey(),
  institutionId: integer('institution_id')
    .references(() => institutions.id)
    .notNull(),
  bankName: text('bank_name').notNull(),
  branchName: text('branch_name').notNull(),
  accountNumber: text('account_number').notNull(),
  accountTitle: text('account_title').notNull(),
  accountType: text('account_type').default('Current Account').notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const documentAttachments = pgTable('document_attachments', {
  id: serial('id').primaryKey(),
  institutionId: integer('institution_id').references(() => institutions.id),
  moduleType: text('module_type').notNull(), // bank_reconciliation | cash_requirement | annual_budget | monthly_account | cms_circular | cms_document
  referenceId: integer('reference_id'),
  originalFilename: text('original_filename').notNull(),
  storedFilename: text('stored_filename').notNull().unique(),
  mimeType: text('mime_type').notNull(),
  fileSize: integer('file_size').notNull(),
  isPublic: boolean('is_public').default(false).notNull(),
  uploadedBy: integer('uploaded_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 5. Monthly Bank Reconciliation
export const bankReconciliations = pgTable(
  'bank_reconciliations',
  {
    id: serial('id').primaryKey(),
    institutionId: integer('institution_id')
      .references(() => institutions.id)
      .notNull(),
    financialYearId: integer('financial_year_id')
      .references(() => financialYears.id)
      .notNull(),
    month: integer('month').notNull(), // 1 - 12
    bankAccountId: integer('bank_account_id')
      .references(() => bankAccounts.id)
      .notNull(),
    cashBookBalance: numeric('cash_book_balance', { precision: 15, scale: 2 }).default('0.00').notNull(),
    bankStatementBalance: numeric('bank_statement_balance', { precision: 15, scale: 2 }).default('0.00').notNull(),
    unpresentedCheques: numeric('unpresented_cheques', { precision: 15, scale: 2 }).default('0.00').notNull(),
    unrealizedDeposits: numeric('unrealized_deposits', { precision: 15, scale: 2 }).default('0.00').notNull(),
    reconciledBalance: numeric('reconciled_balance', { precision: 15, scale: 2 }).default('0.00').notNull(),
    remarks: text('remarks').default('').notNull(),
    documentId: integer('document_id').references(() => documentAttachments.id),
    status: text('status').default('submitted').notNull(), // not_submitted | submitted | under_review | approved | returned_for_correction | resubmitted
    version: integer('version').default(1).notNull(),
    submittedBy: integer('submitted_by').references(() => users.id),
    submittedAt: timestamp('submitted_at').defaultNow().notNull(),
    reviewedBy: integer('reviewed_by').references(() => users.id),
    reviewedAt: timestamp('reviewed_at'),
    reviewComments: text('review_comments').default('').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('bank_rec_unique_idx').on(
      table.institutionId,
      table.financialYearId,
      table.month,
      table.bankAccountId,
    ),
    index('bank_rec_status_idx').on(table.status),
  ],
);

// 6. Monthly Cash Requirements & Cash Releases
export const cashRequirements = pgTable(
  'cash_requirements',
  {
    id: serial('id').primaryKey(),
    institutionId: integer('institution_id')
      .references(() => institutions.id)
      .notNull(),
    financialYearId: integer('financial_year_id')
      .references(() => financialYears.id)
      .notNull(),
    month: integer('month').notNull(),
    totalRequested: numeric('total_requested', { precision: 15, scale: 2 }).default('0.00').notNull(),
    totalApproved: numeric('total_approved', { precision: 15, scale: 2 }).default('0.00').notNull(),
    totalReleased: numeric('total_released', { precision: 15, scale: 2 }).default('0.00').notNull(),
    status: text('status').default('submitted').notNull(), // submitted | under_review | approved | partially_approved | rejected | returned_for_correction | resubmitted
    remarks: text('remarks').default('').notNull(),
    documentId: integer('document_id').references(() => documentAttachments.id),
    submittedBy: integer('submitted_by').references(() => users.id),
    submittedAt: timestamp('submitted_at').defaultNow().notNull(),
    reviewedBy: integer('reviewed_by').references(() => users.id),
    reviewedAt: timestamp('reviewed_at'),
    reviewComments: text('review_comments').default('').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('cash_req_inst_year_month_idx').on(
      table.institutionId,
      table.financialYearId,
      table.month,
    ),
  ],
);

export const cashRequirementItems = pgTable('cash_requirement_items', {
  id: serial('id').primaryKey(),
  cashRequirementId: integer('cash_requirement_id')
    .references(() => cashRequirements.id)
    .notNull(),
  voteNumber: text('vote_number').notNull(),
  expenditureCode: text('expenditure_code').notNull(),
  expenditureDescriptionEn: text('expenditure_description_en').notNull(),
  expenditureDescriptionSi: text('expenditure_description_si').default('').notNull(),
  expenditureDescriptionTa: text('expenditure_description_ta').default('').notNull(),
  requestedAmount: numeric('requested_amount', { precision: 15, scale: 2 }).notNull(),
  approvedAmount: numeric('approved_amount', { precision: 15, scale: 2 }).default('0.00').notNull(),
  releasedAmount: numeric('released_amount', { precision: 15, scale: 2 }).default('0.00').notNull(),
  reason: text('reason').default('').notNull(),
  itemStatus: text('item_status').default('pending').notNull(), // pending | approved | rejected
});

export const cashReleases = pgTable('cash_releases', {
  id: serial('id').primaryKey(),
  cashRequirementId: integer('cash_requirement_id')
    .references(() => cashRequirements.id)
    .notNull(),
  cashRequirementItemId: integer('cash_requirement_item_id').references(
    () => cashRequirementItems.id,
  ),
  institutionId: integer('institution_id')
    .references(() => institutions.id)
    .notNull(),
  financialYearId: integer('financial_year_id')
    .references(() => financialYears.id)
    .notNull(),
  month: integer('month').notNull(),
  releasedAmount: numeric('released_amount', { precision: 15, scale: 2 }).notNull(),
  releaseDate: text('release_date').notNull(), // YYYY-MM-DD
  referenceNumber: text('reference_number').notNull(),
  officerId: integer('officer_id')
    .references(() => users.id)
    .notNull(),
  remarks: text('remarks').default('').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 7. Annual Budget Management
export const annualBudgets = pgTable(
  'annual_budgets',
  {
    id: serial('id').primaryKey(),
    institutionId: integer('institution_id')
      .references(() => institutions.id)
      .notNull(),
    financialYearId: integer('financial_year_id')
      .references(() => financialYears.id)
      .notNull(),
    totalPreviousAllocation: numeric('total_previous_allocation', { precision: 15, scale: 2 }).default('0.00').notNull(),
    totalProposedAllocation: numeric('total_proposed_allocation', { precision: 15, scale: 2 }).default('0.00').notNull(),
    totalApprovedAllocation: numeric('total_approved_allocation', { precision: 15, scale: 2 }).default('0.00').notNull(),
    status: text('status').default('submitted').notNull(), // submitted | under_review | approved | returned_for_correction | resubmitted
    justification: text('justification').default('').notNull(),
    documentId: integer('document_id').references(() => documentAttachments.id),
    submittedBy: integer('submitted_by').references(() => users.id),
    submittedAt: timestamp('submitted_at').defaultNow().notNull(),
    reviewedBy: integer('reviewed_by').references(() => users.id),
    reviewedAt: timestamp('reviewed_at'),
    recommendations: text('recommendations').default('').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('annual_budget_inst_year_idx').on(
      table.institutionId,
      table.financialYearId,
    ),
  ],
);

export const annualBudgetItems = pgTable('annual_budget_items', {
  id: serial('id').primaryKey(),
  annualBudgetId: integer('annual_budget_id')
    .references(() => annualBudgets.id)
    .notNull(),
  voteNumber: text('vote_number').notNull(),
  expenditureCategory: text('expenditure_category').notNull(), // Recurrent | Capital
  expenditureCode: text('expenditure_code').notNull(),
  descriptionEn: text('description_en').notNull(),
  descriptionSi: text('description_si').default('').notNull(),
  descriptionTa: text('description_ta').default('').notNull(),
  previousYearAllocation: numeric('previous_year_allocation', { precision: 15, scale: 2 }).default('0.00').notNull(),
  proposedAllocation: numeric('proposed_allocation', { precision: 15, scale: 2 }).default('0.00').notNull(),
  approvedAllocation: numeric('approved_allocation', { precision: 15, scale: 2 }).default('0.00').notNull(),
  justification: text('justification').default('').notNull(),
});

// 8. Vote Allocations, Adjustments & Expenditures
export const voteAllocations = pgTable(
  'vote_allocations',
  {
    id: serial('id').primaryKey(),
    institutionId: integer('institution_id')
      .references(() => institutions.id)
      .notNull(),
    financialYearId: integer('financial_year_id')
      .references(() => financialYears.id)
      .notNull(),
    voteNumber: text('vote_number').notNull(),
    voteDescriptionEn: text('vote_description_en').notNull(),
    voteDescriptionSi: text('vote_description_si').default('').notNull(),
    voteDescriptionTa: text('vote_description_ta').default('').notNull(),
    expenditureCode: text('expenditure_code').notNull(),
    originalAllocation: numeric('original_allocation', { precision: 15, scale: 2 }).default('0.00').notNull(),
    additionalAllocation: numeric('additional_allocation', { precision: 15, scale: 2 }).default('0.00').notNull(),
    revisedAllocation: numeric('revised_allocation', { precision: 15, scale: 2 }).default('0.00').notNull(),
    amountReleased: numeric('amount_released', { precision: 15, scale: 2 }).default('0.00').notNull(),
    expenditureRecorded: numeric('expenditure_recorded', { precision: 15, scale: 2 }).default('0.00').notNull(),
    remainingBalance: numeric('remaining_balance', { precision: 15, scale: 2 }).default('0.00').notNull(),
    createdBy: integer('created_by').references(() => users.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('vote_alloc_unique_idx').on(
      table.institutionId,
      table.financialYearId,
      table.voteNumber,
      table.expenditureCode,
    ),
  ],
);

export const voteAdjustments = pgTable('vote_adjustments', {
  id: serial('id').primaryKey(),
  voteAllocationId: integer('vote_allocation_id')
    .references(() => voteAllocations.id)
    .notNull(),
  adjustmentType: text('adjustment_type').notNull(), // additional | virement_in | virement_out | reduction
  amount: numeric('amount', { precision: 15, scale: 2 }).notNull(),
  reason: text('reason').notNull(),
  referenceNumber: text('reference_number').default('').notNull(),
  adjustedBy: integer('adjusted_by')
    .references(() => users.id)
    .notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const voteExpenditures = pgTable('vote_expenditures', {
  id: serial('id').primaryKey(),
  voteAllocationId: integer('vote_allocation_id')
    .references(() => voteAllocations.id)
    .notNull(),
  institutionId: integer('institution_id')
    .references(() => institutions.id)
    .notNull(),
  month: integer('month').notNull(),
  amount: numeric('amount', { precision: 15, scale: 2 }).notNull(),
  voucherNumber: text('voucher_number').default('').notNull(),
  description: text('description').default('').notNull(),
  recordedBy: integer('recorded_by')
    .references(() => users.id)
    .notNull(),
  recordedAt: timestamp('recorded_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 9. Monthly Account Summaries
export const monthlyAccounts = pgTable(
  'monthly_accounts',
  {
    id: serial('id').primaryKey(),
    institutionId: integer('institution_id')
      .references(() => institutions.id)
      .notNull(),
    financialYearId: integer('financial_year_id')
      .references(() => financialYears.id)
      .notNull(),
    month: integer('month').notNull(),
    accountSummaryType: text('account_summary_type').notNull(), // recurrent | capital | consolidated | deposit
    totalReceipts: numeric('total_receipts', { precision: 15, scale: 2 }).default('0.00').notNull(),
    totalExpenditure: numeric('total_expenditure', { precision: 15, scale: 2 }).default('0.00').notNull(),
    closingBalance: numeric('closing_balance', { precision: 15, scale: 2 }).default('0.00').notNull(),
    remarks: text('remarks').default('').notNull(),
    documentId: integer('document_id').references(() => documentAttachments.id),
    status: text('status').default('submitted').notNull(), // submitted | under_review | approved | returned_for_correction | resubmitted
    version: integer('version').default(1).notNull(),
    revisionRequestStatus: text('revision_request_status').default('none').notNull(), // none | requested | approved | rejected | completed
    revisionRequestReason: text('revision_request_reason').default('').notNull(),
    revisionRequestedAt: timestamp('revision_requested_at'),
    revisionRequestedBy: integer('revision_requested_by').references(() => users.id),
    revisionDecisionComments: text('revision_decision_comments').default('').notNull(),
    revisionDecisionAt: timestamp('revision_decision_at'),
    revisionDecisionBy: integer('revision_decision_by').references(() => users.id),
    submittedBy: integer('submitted_by').references(() => users.id),
    submittedAt: timestamp('submitted_at').defaultNow().notNull(),
    reviewedBy: integer('reviewed_by').references(() => users.id),
    reviewedAt: timestamp('reviewed_at'),
    reviewComments: text('review_comments').default('').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('monthly_acct_unique_idx').on(
      table.institutionId,
      table.financialYearId,
      table.month,
      table.accountSummaryType,
    ),
  ],
);

// 10. Notifications, Public CMS & Immutable Audit Logs
export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    recipientUserId: integer('recipient_user_id').references(() => users.id),
    recipientInstitutionId: integer('recipient_institution_id').references(
      () => institutions.id,
    ),
    recipientRole: text('recipient_role'),
    type: text('type').notNull(),
    titleEn: text('title_en').notNull(),
    titleSi: text('title_si').notNull(),
    titleTa: text('title_ta').default('').notNull(),
    messageEn: text('message_en').notNull(),
    messageSi: text('message_si').notNull(),
    messageTa: text('message_ta').default('').notNull(),
    linkModule: text('link_module').default('').notNull(),
    isRead: boolean('is_read').default(false).notNull(),
    emailStatus: text('email_status').default('not_configured').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('notif_inst_idx').on(table.recipientInstitutionId),
    index('notif_role_idx').on(table.recipientRole),
  ],
);

export const circulars = pgTable('circulars', {
  id: serial('id').primaryKey(),
  circularNumber: text('circular_number').notNull(),
  titleEn: text('title_en').notNull(),
  titleSi: text('title_si').notNull(),
  titleTa: text('title_ta').default('').notNull(),
  summaryEn: text('summary_en').notNull(),
  summarySi: text('summary_si').notNull(),
  summaryTa: text('summary_ta').default('').notNull(),
  issuedDate: text('issued_date').notNull(),
  category: text('category').default('Financial').notNull(),
  documentId: integer('document_id').references(() => documentAttachments.id),
  isPublished: boolean('is_published').default(true).notNull(),
  publishedBy: integer('published_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const notices = pgTable('notices', {
  id: serial('id').primaryKey(),
  titleEn: text('title_en').notNull(),
  titleSi: text('title_si').notNull(),
  titleTa: text('title_ta').default('').notNull(),
  bodyEn: text('body_en').notNull(),
  bodySi: text('body_si').notNull(),
  bodyTa: text('body_ta').default('').notNull(),
  priority: text('priority').default('normal').notNull(), // normal | urgent
  publishedDate: text('published_date').notNull(),
  expiryDate: text('expiry_date'),
  isPublished: boolean('is_published').default(true).notNull(),
  publishedBy: integer('published_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const publicDocuments = pgTable('public_documents', {
  id: serial('id').primaryKey(),
  titleEn: text('title_en').notNull(),
  titleSi: text('title_si').notNull(),
  titleTa: text('title_ta').default('').notNull(),
  descriptionEn: text('description_en').default('').notNull(),
  descriptionSi: text('description_si').default('').notNull(),
  descriptionTa: text('description_ta').default('').notNull(),
  category: text('category').notNull(), // template | guideline | form | report
  documentId: integer('document_id').references(() => documentAttachments.id),
  templateCode: text('template_code').default('').notNull(),
  isPublished: boolean('is_published').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id),
    userEmail: text('user_email').default('').notNull(),
    institutionId: integer('institution_id').references(() => institutions.id),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').default('').notNull(),
    previousValues: jsonb('previous_values'),
    newValues: jsonb('new_values'),
    ipAddress: text('ip_address').default('').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('audit_inst_idx').on(table.institutionId),
    index('audit_action_idx').on(table.action),
    index('audit_created_idx').on(table.createdAt),
  ],
);

export const systemSettings = pgTable('system_settings', {
  id: serial('id').primaryKey(),
  settingKey: text('setting_key').notNull().unique(),
  settingValue: text('setting_value').notNull(),
  description: text('description').default('').notNull(),
  updatedBy: integer('updated_by').references(() => users.id),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 11. Monthly Revenue Remittances (ආදායම් ප්‍රේෂණය)
export const revenueRemittances = pgTable(
  'revenue_remittances',
  {
    id: serial('id').primaryKey(),
    institutionId: integer('institution_id')
      .references(() => institutions.id)
      .notNull(),
    financialYearId: integer('financial_year_id')
      .references(() => financialYears.id)
      .notNull(),
    month: integer('month').notNull(),
    revenueCode: text('revenue_code').notNull(),
    revenueHeadEn: text('revenue_head_en').default('').notNull(),
    revenueHeadSi: text('revenue_head_si').default('').notNull(),
    revenueHeadTa: text('revenue_head_ta').default('').notNull(),
    collectedAmount: numeric('collected_amount', { precision: 15, scale: 2 }).default('0.00').notNull(),
    remittedAmount: numeric('remitted_amount', { precision: 15, scale: 2 }).default('0.00').notNull(),
    pendingBalance: numeric('pending_balance', { precision: 15, scale: 2 }).default('0.00').notNull(),
    treasuryReceiptNumber: text('treasury_receipt_number').default('').notNull(),
    remittanceDate: text('remittance_date').default('').notNull(),
    bankReference: text('bank_reference').default('').notNull(),
    remarks: text('remarks').default('').notNull(),
    documentId: integer('document_id').references(() => documentAttachments.id),
    headOfficeReceiptNumber: text('head_office_receipt_number').default('').notNull(),
    receiptIssuedAt: timestamp('receipt_issued_at'),
    receiptIssuedBy: integer('receipt_issued_by').references(() => users.id),
    receiptRemarks: text('receipt_remarks').default('').notNull(),
    receiptDocumentId: integer('receipt_document_id').references(() => documentAttachments.id),
    status: text('status').default('submitted').notNull(), // submitted | under_review | approved | returned_for_correction | resubmitted
    submittedBy: integer('submitted_by').references(() => users.id),
    submittedAt: timestamp('submitted_at').defaultNow().notNull(),
    reviewedBy: integer('reviewed_by').references(() => users.id),
    reviewedAt: timestamp('reviewed_at'),
    reviewComments: text('review_comments').default('').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('rev_remit_unique_idx').on(
      table.institutionId,
      table.financialYearId,
      table.month,
      table.revenueCode,
    ),
    index('rev_remit_inst_idx').on(table.institutionId),
  ],
);

// 12. Advance 'B' Account Returns (රාජ්‍ය නිලධාරීන්ගේ අත්තිකාරම් 'බී' ගිණුම)
export const advanceBAccounts = pgTable(
  'advance_b_accounts',
  {
    id: serial('id').primaryKey(),
    institutionId: integer('institution_id')
      .references(() => institutions.id)
      .notNull(),
    financialYearId: integer('financial_year_id')
      .references(() => financialYears.id)
      .notNull(),
    month: integer('month').notNull(),
    advanceAccountCode: text('advance_account_code').notNull(),
    accountTitleEn: text('account_title_en').default('').notNull(),
    accountTitleSi: text('account_title_si').default('').notNull(),
    accountTitleTa: text('account_title_ta').default('').notNull(),
    authorizedDebitLimit: numeric('authorized_debit_limit', { precision: 15, scale: 2 })
      .default('0.00')
      .notNull(),
    openingBalance: numeric('opening_balance', { precision: 15, scale: 2 }).default('0.00').notNull(),
    monthlyDebits: numeric('monthly_debits', { precision: 15, scale: 2 }).default('0.00').notNull(),
    monthlyCredits: numeric('monthly_credits', { precision: 15, scale: 2 }).default('0.00').notNull(),
    closingBalance: numeric('closing_balance', { precision: 15, scale: 2 }).default('0.00').notNull(),
    activeBorrowersCount: integer('active_borrowers_count').default(0).notNull(),
    overdueRecoveriesAmount: numeric('overdue_recoveries_amount', { precision: 15, scale: 2 })
      .default('0.00')
      .notNull(),
    reconciledWithTreasury: boolean('reconciled_with_treasury').default(false).notNull(),
    remarks: text('remarks').default('').notNull(),
    documentId: integer('document_id').references(() => documentAttachments.id),
    status: text('status').default('submitted').notNull(), // submitted | under_review | approved | returned_for_correction | resubmitted
    submittedBy: integer('submitted_by').references(() => users.id),
    submittedAt: timestamp('submitted_at').defaultNow().notNull(),
    reviewedBy: integer('reviewed_by').references(() => users.id),
    reviewedAt: timestamp('reviewed_at'),
    reviewComments: text('review_comments').default('').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('adv_b_unique_idx').on(
      table.institutionId,
      table.financialYearId,
      table.month,
      table.advanceAccountCode,
    ),
    index('adv_b_inst_idx').on(table.institutionId),
  ],
);

// 13. FR 66 Virement / Vote Transfer Requests (1->N, N->1, N->M)
export const fr66Transfers = pgTable(
  'fr66_transfers',
  {
    id: serial('id').primaryKey(),
    requestNumber: text('request_number').notNull().unique(),
    institutionId: integer('institution_id')
      .references(() => institutions.id)
      .notNull(),
    financialYearId: integer('financial_year_id')
      .references(() => financialYears.id)
      .notNull(),
    totalTransferAmount: numeric('total_transfer_amount', { precision: 15, scale: 2 }).notNull(),
    transferMode: text('transfer_mode').notNull(), // one_to_one | one_to_many | many_to_one | many_to_many
    justification: text('justification').default('').notNull(),
    status: text('status').default('pending_feasibility').notNull(), // pending_feasibility | feasible | not_feasible | documents_submitted | approved | returned_for_correction | rejected
    feasibilityComments: text('feasibility_comments').default('').notNull(),
    feasibilityCheckedBy: integer('feasibility_checked_by').references(() => users.id),
    feasibilityCheckedAt: timestamp('feasibility_checked_at'),
    fr66DocumentId: integer('fr66_document_id').references(() => documentAttachments.id),
    supportingDocumentId: integer('supporting_document_id').references(() => documentAttachments.id),
    documentReference: text('document_reference').default('').notNull(),
    documentsSubmittedAt: timestamp('documents_submitted_at'),
    finalReviewComments: text('final_review_comments').default('').notNull(),
    submittedBy: integer('submitted_by').references(() => users.id),
    approvedBy: integer('approved_by').references(() => users.id),
    approvedAt: timestamp('approved_at'),
    executedToVotes: boolean('executed_to_votes').default(false).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('fr66_inst_idx').on(table.institutionId),
    index('fr66_status_idx').on(table.status),
  ],
);

export const fr66TransferItems = pgTable(
  'fr66_transfer_items',
  {
    id: serial('id').primaryKey(),
    fr66TransferId: integer('fr66_transfer_id')
      .references(() => fr66Transfers.id)
      .notNull(),
    direction: text('direction').notNull(), // 'from' | 'to'
    voteAllocationId: integer('vote_allocation_id')
      .references(() => voteAllocations.id)
      .notNull(),
    voteNumber: text('vote_number').notNull(),
    expenditureCode: text('expenditure_code').notNull(),
    amount: numeric('amount', { precision: 15, scale: 2 }).notNull(),
    remarks: text('remarks').default('').notNull(),
  },
  (table) => [index('fr66_items_transfer_idx').on(table.fr66TransferId)],
);

// 14. End-of-Month Closing & ZIP Backup Registry
export const monthEndBackups = pgTable(
  'month_end_backups',
  {
    id: serial('id').primaryKey(),
    closingType: text('closing_type').default('month_end').notNull(), // month_end | year_end
    financialYearId: integer('financial_year_id')
      .references(() => financialYears.id)
      .notNull(),
    yearCode: text('year_code').notNull(),
    month: integer('month').notNull(),
    backupFilename: text('backup_filename').notNull(),
    storedFilename: text('stored_filename').notNull(),
    fileSize: integer('file_size').notNull(),
    recordCounts: jsonb('record_counts').$type<Record<string, number>>().notNull(),
    totalsSummary: jsonb('totals_summary').$type<Record<string, string | number>>().notNull(),
    resetPerformed: boolean('reset_performed').default(true).notNull(),
    nextActiveMonth: integer('next_active_month').notNull(),
    remarks: text('remarks').default('').notNull(),
    closedBy: integer('closed_by')
      .references(() => users.id)
      .notNull(),
    closedAt: timestamp('closed_at').defaultNow().notNull(),
  },
  (table) => [
    index('month_end_fy_month_idx').on(table.financialYearId, table.month),
    index('month_end_closed_at_idx').on(table.closedAt),
  ],
);

// Relations
export const institutionsRelations = relations(institutions, ({ one, many }) => ({
  category: one(institutionCategories, {
    fields: [institutions.categoryId],
    references: [institutionCategories.id],
  }),
  bankAccounts: many(bankAccounts),
  users: many(users),
}));

export const cashRequirementsRelations = relations(cashRequirements, ({ many, one }) => ({
  items: many(cashRequirementItems),
  releases: many(cashReleases),
  institution: one(institutions, {
    fields: [cashRequirements.institutionId],
    references: [institutions.id],
  }),
}));

export const cashRequirementItemsRelations = relations(cashRequirementItems, ({ one }) => ({
  cashRequirement: one(cashRequirements, {
    fields: [cashRequirementItems.cashRequirementId],
    references: [cashRequirements.id],
  }),
}));

export const annualBudgetsRelations = relations(annualBudgets, ({ many, one }) => ({
  items: many(annualBudgetItems),
  institution: one(institutions, {
    fields: [annualBudgets.institutionId],
    references: [institutions.id],
  }),
}));

export const annualBudgetItemsRelations = relations(annualBudgetItems, ({ one }) => ({
  annualBudget: one(annualBudgets, {
    fields: [annualBudgetItems.annualBudgetId],
    references: [annualBudgets.id],
  }),
}));

export const fr66TransfersRelations = relations(fr66Transfers, ({ many, one }) => ({
  items: many(fr66TransferItems),
  institution: one(institutions, {
    fields: [fr66Transfers.institutionId],
    references: [institutions.id],
  }),
}));

export const fr66TransferItemsRelations = relations(fr66TransferItems, ({ one }) => ({
  fr66Transfer: one(fr66Transfers, {
    fields: [fr66TransferItems.fr66TransferId],
    references: [fr66Transfers.id],
  }),
  voteAllocation: one(voteAllocations, {
    fields: [fr66TransferItems.voteAllocationId],
    references: [voteAllocations.id],
  }),
}));

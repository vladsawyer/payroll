import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

/* ============================================================================
 * ENUMs (data-model §1.7 + idempotency_status G-15 + email_status G-16)
 * ==========================================================================*/

export const userRole = pgEnum('user_role', ['curator', 'fd', 'docrole']);
export const paymentStatus = pgEnum('payment_status', [
  'not_ready',
  'ready',
  'deferred',
  'payment_ready',
  'paid',
]);
// FINDING-011 / INV-17: paymentsplit_status has NO `deferred`.
export const paymentSplitStatus = pgEnum('paymentsplit_status', [
  'not_ready',
  'ready',
  'payment_ready',
  'paid',
]);
// INV-21 / TR-3: reimbursement_status has NO `ready`.
export const reimbursementStatus = pgEnum('reimbursement_status', [
  'pending',
  'sent',
  'approved',
  'rejected',
  'returned',
  'paid',
]);
export const docTaskStatus = pgEnum('doc_task_status', ['pending', 'done']);
export const docTaskReady = pgEnum('doc_task_ready', ['not_ready', 'ready']);
export const jurisdiction = pgEnum('jurisdiction', ['RU', 'US']);
export const orgFormRuPerformer = pgEnum('org_form_ru_performer', [
  'Самозанятый',
  'ИП',
  'ООО',
  'ФЛ',
]);
export const orgFormUsPerformer = pgEnum('org_form_us_performer', [
  'LLC',
  'Sole Proprietorship',
  'INC',
  'Other',
]);
export const orgFormRuContractor = pgEnum('org_form_ru_contractor', ['ИП', 'ООО']);
export const orgFormUsContractor = pgEnum('org_form_us_contractor', ['LLC', 'INC', 'Other']);
export const rateType = pgEnum('rate_type', ['daily', 'hourly', 'monthly']);
export const assignmentRateType = pgEnum('assignment_rate_type', ['monthly', 'hourly']);
export const eventType = pgEnum('event_type', [
  'onboard',
  'offboard',
  'rate_change',
  'note',
  'access',
]);
export const systemAccess = pgEnum('system_access', ['Jira', 'Claude', 'Confluence', 'Zoom']);
export const reimbCategory = pgEnum('reimb_category', [
  'flight',
  'hotel',
  'food',
  'fuel',
  'equipment',
  'representation',
  'other',
]);
export const chargeTarget = pgEnum('charge_target', ['project', 'company']);
// G-15: idempotency_keys.status
export const idempotencyStatus = pgEnum('idempotency_status', ['in_progress', 'completed']);
// G-16 / simplify C-1: notifications.email_status. `none` = in-app-only sentinel (never polled).
export const emailStatus = pgEnum('email_status', ['none', 'pending', 'sent', 'failed']);

/* ============================================================================
 * Audit-column helpers (G-11 tiers). All timestamps timestamptz UTC.
 * `updated_by` self/FK -> user.id ON DELETE SET NULL (audit pointer).
 * ==========================================================================*/

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/* ============================================================================
 * 1.1 Identity / Access — Better Auth tables (extended in place)
 * ==========================================================================*/

export const user = pgTable(
  'user',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    emailVerified: boolean('email_verified')
      .$defaultFn(() => !1)
      .notNull(),
    image: text('image'),
    // Domain + Better Auth admin-plugin columns (G-14). NO is_active (banned owns disable).
    role: userRole('role').default('docrole').notNull(),
    banned: boolean('banned'),
    banReason: text('ban_reason'),
    banExpires: ts('ban_expires'),
    createdAt: ts('created_at')
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: ts('updated_at')
      .$defaultFn(() => new Date())
      .notNull(),
    // Tier-1 audit pointer (the one allowed non-RESTRICT user FK — SET NULL).
    updatedBy: text('updated_by').references((): any => user.id, { onDelete: 'set null' }),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('idx_user_role').on(t.role)]
);

export const session = pgTable('session', {
  id: text('id').primaryKey(),
  expiresAt: ts('expires_at').notNull(),
  token: text('token').notNull().unique(),
  createdAt: ts('created_at')
    .$defaultFn(() => new Date())
    .notNull(),
  updatedAt: ts('updated_at')
    .$defaultFn(() => new Date())
    .notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  // Better Auth admin plugin requires impersonated_by on session.
  impersonatedBy: text('impersonated_by'),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
});

export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: ts('access_token_expires_at'),
  refreshTokenExpiresAt: ts('refresh_token_expires_at'),
  scope: text('scope'),
  password: text('password'),
  createdAt: ts('created_at')
    .$defaultFn(() => new Date())
    .notNull(),
  updatedAt: ts('updated_at')
    .$defaultFn(() => new Date())
    .notNull(),
});

export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: ts('expires_at').notNull(),
  createdAt: ts('created_at').$defaultFn(() => new Date()),
  updatedAt: ts('updated_at').$defaultFn(() => new Date()),
});

export const userInvites = pgTable(
  'user_invites',
  {
    id: text('id').primaryKey(),
    email: varchar('email', { length: 255 }).notNull(),
    role: userRole('role').notNull(),
    tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
    invitedBy: text('invited_by')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    expiresAt: ts('expires_at').notNull(),
    acceptedAt: ts('accepted_at'),
    acceptedUserId: text('accepted_user_id').references(() => user.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_user_invites_email').on(t.email)]
);

/* ============================================================================
 * 1.2 Hierarchy: Clients / Projects / Developers
 * ==========================================================================*/

export const clients = pgTable(
  'clients',
  {
    id: text('id').primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    curatorUserId: text('curator_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    defaultCurrency: varchar('default_currency', { length: 3 }),
    description: text('description'),
    createdAt: ts('created_at').defaultNow().notNull(),
    updatedAt: ts('updated_at').defaultNow().notNull(),
    updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    index('idx_clients_curator').on(t.curatorUserId).where(sql`${t.deletedAt} is null`),
    index('idx_clients_name').on(t.name),
  ]
);

export const clientRoles = pgTable(
  'client_roles',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => clients.id, { onDelete: 'restrict' }),
    roleName: varchar('role_name', { length: 255 }).notNull(),
    rateType: rateType('rate_type').notNull(),
    rate: numeric('rate', { precision: 20, scale: 4 }).notNull(),
    currency: varchar('currency', { length: 3 }).notNull(),
    createdAt: ts('created_at').defaultNow().notNull(),
    updatedAt: ts('updated_at').defaultNow().notNull(),
    updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
  },
  (t) => [
    index('idx_client_roles_client_id').on(t.clientId),
    uniqueIndex('uq_client_roles_client_role').on(t.clientId, t.roleName), // INV-5
    check('client_roles_rate_nonneg', sql`${t.rate} >= 0`),
  ]
);

export const projects = pgTable(
  'projects',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => clients.id, { onDelete: 'restrict' }),
    curatorUserId: text('curator_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    subprojects: jsonb('subprojects'),
    createdAt: ts('created_at').defaultNow().notNull(),
    updatedAt: ts('updated_at').defaultNow().notNull(),
    updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    index('idx_projects_client').on(t.clientId).where(sql`${t.deletedAt} is null`),
    index('idx_projects_curator').on(t.curatorUserId),
  ]
);

export const developers = pgTable(
  'developers',
  {
    id: text('id').primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    createdAt: ts('created_at').defaultNow().notNull(),
    updatedAt: ts('updated_at').defaultNow().notNull(),
    updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('idx_developers_name_trgm').using('gin', sql`${t.name} gin_trgm_ops`)]
);

/* ============================================================================
 * 1.4 Performers / Contractors (declared before assignments for FK refs)
 * ==========================================================================*/

export const performers = pgTable(
  'performers',
  {
    id: text('id').primaryKey(),
    devId: text('dev_id').references(() => developers.id, { onDelete: 'restrict' }),
    workEmail: varchar('work_email', { length: 255 }),
    // ---- RU block (18, no prefix) — G-07 ----
    orgForm: orgFormRuPerformer('org_form'),
    fullName: varchar('full_name', { length: 255 }),
    phone: varchar('phone', { length: 64 }),
    email: varchar('email', { length: 255 }),
    region: varchar('region', { length: 255 }),
    district: varchar('district', { length: 255 }),
    city: varchar('city', { length: 255 }),
    street: varchar('street', { length: 255 }),
    inn: varchar('inn', { length: 255 }),
    kpp: varchar('kpp', { length: 255 }),
    ogrnip: varchar('ogrnip', { length: 255 }),
    rs: varchar('rs', { length: 255 }),
    bankName: varchar('bank_name', { length: 255 }),
    bik: varchar('bik', { length: 255 }),
    ks: varchar('ks', { length: 255 }),
    emergencyName: varchar('emergency_name', { length: 255 }),
    emergencyRelation: varchar('emergency_relation', { length: 255 }),
    emergencyPhone: varchar('emergency_phone', { length: 255 }),
    // ---- US block (13, asymmetric us_ prefix) — G-07 ----
    usOrgForm: orgFormUsPerformer('us_org_form'),
    orgName: varchar('org_name', { length: 255 }),
    usFullName: varchar('us_full_name', { length: 255 }),
    regAddress: text('reg_address'),
    regBody: text('reg_body'),
    regDate: date('reg_date'),
    regNumber: varchar('reg_number', { length: 64 }),
    beneficiary: varchar('beneficiary', { length: 255 }),
    usBankName: varchar('us_bank_name', { length: 255 }),
    swift: varchar('swift', { length: 255 }),
    iban: varchar('iban', { length: 255 }),
    usPhone: varchar('us_phone', { length: 255 }),
    usEmail: varchar('us_email', { length: 255 }),
    // ---- System ----
    edoEnabled: boolean('edo_enabled').notNull().default(false),
    version: integer('version').notNull().default(1),
    createdAt: ts('created_at').defaultNow().notNull(),
    updatedAt: ts('updated_at').defaultNow().notNull(),
    updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    index('idx_performers_full_name_trgm').using('gin', sql`${t.fullName} gin_trgm_ops`),
    index('idx_performers_dev').on(t.devId),
    index('idx_performers_work_email').on(t.workEmail),
  ]
);

export const performerPersonalDataHistory = pgTable(
  'performer_personal_data_history',
  {
    id: text('id').primaryKey(),
    performerId: text('performer_id')
      .notNull()
      .references(() => performers.id, { onDelete: 'cascade' }),
    savedAt: ts('saved_at').defaultNow().notNull(),
    savedBy: text('saved_by').references(() => user.id, { onDelete: 'set null' }),
    snapshot: jsonb('snapshot').notNull(), // 31 PII fields, full object (INV-43)
  },
  (t) => [index('idx_pdh_performer_saved').on(t.performerId, t.savedAt.desc())]
);

export const contractors = pgTable(
  'contractors',
  {
    id: text('id').primaryKey(),
    jurisdiction: jurisdiction('jurisdiction').notNull(),
    // ---- RU sub-fields ----
    orgForm: orgFormRuContractor('org_form'),
    companyName: varchar('company_name', { length: 255 }),
    ruPhone: varchar('ru_phone', { length: 255 }),
    ruEmail: varchar('ru_email', { length: 255 }),
    ruBankAccount: varchar('ru_bank_account', { length: 255 }),
    ruBankBik: varchar('ru_bank_bik', { length: 255 }),
    ruBankCorrAccount: varchar('ru_bank_corr_account', { length: 255 }),
    ruBankName: varchar('ru_bank_name', { length: 255 }),
    ruAddress: text('ru_address'),
    // ---- US sub-fields ----
    usOrgForm: orgFormUsContractor('us_org_form'),
    usCompanyName: varchar('us_company_name', { length: 255 }),
    usRegAuthority: text('us_reg_authority'),
    usBank: varchar('us_bank', { length: 255 }),
    usBeneficiary: varchar('us_beneficiary', { length: 255 }),
    usSwift: varchar('us_swift', { length: 255 }),
    usIban: varchar('us_iban', { length: 255 }),
    usFullName: varchar('us_full_name', { length: 255 }),
    createdAt: ts('created_at').defaultNow().notNull(),
    updatedAt: ts('updated_at').defaultNow().notNull(),
    updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    // INV-13: jurisdiction RU XOR US.
    check(
      'contractors_jurisdiction_xor',
      sql`(${t.jurisdiction} = 'RU' AND ${t.usCompanyName} IS NULL) OR (${t.jurisdiction} = 'US' AND ${t.companyName} IS NULL)`
    ),
    index('idx_contractors_company_trgm').using('gin', sql`${t.companyName} gin_trgm_ops`),
    index('idx_contractors_us_company_trgm').using('gin', sql`${t.usCompanyName} gin_trgm_ops`),
  ]
);

export const performerContracts = pgTable(
  'performer_contracts',
  {
    id: text('id').primaryKey(),
    performerId: text('performer_id')
      .notNull()
      .references(() => performers.id, { onDelete: 'cascade' }),
    jurisdiction: jurisdiction('jurisdiction').notNull(),
    contractorId: text('contractor_id')
      .notNull()
      .references(() => contractors.id, { onDelete: 'restrict' }),
    contractExists: boolean('contract_exists').notNull().default(false),
    template: varchar('template', { length: 255 }),
    contractDate: date('contract_date'),
  },
  (t) => [
    index('idx_pc_performer').on(t.performerId),
    uniqueIndex('uq_pc_performer_contractor_jurisdiction').on(
      t.performerId,
      t.contractorId,
      t.jurisdiction
    ), // INV-6
  ]
);

/* ============================================================================
 * 1.3 Assignments + Project Team
 * ==========================================================================*/

export const assignments = pgTable(
  'assignments',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    devId: text('dev_id')
      .notNull()
      .references(() => developers.id, { onDelete: 'restrict' }),
    role: varchar('role', { length: 255 }).notNull(),
    rateType: assignmentRateType('rate_type').notNull(),
    rate: numeric('rate', { precision: 20, scale: 4 }).notNull(),
    rateCurrency: varchar('rate_currency', { length: 3 }).notNull(),
    payoutCurrency: varchar('payout_currency', { length: 3 }).notNull(),
    contractorId: text('contractor_id').references(() => contractors.id, { onDelete: 'restrict' }),
    performerId: text('performer_id').references(() => performers.id, { onDelete: 'restrict' }),
    createdAt: ts('created_at').defaultNow().notNull(),
    updatedAt: ts('updated_at').defaultNow().notNull(),
    updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    // INV-1: UNIQUE (dev_id, project_id, role) WHERE deleted_at IS NULL.
    uniqueIndex('uq_assignments_dev_project_role')
      .on(t.devId, t.projectId, t.role)
      .where(sql`${t.deletedAt} is null`),
    index('idx_assignments_project').on(t.projectId),
    index('idx_assignments_dev').on(t.devId),
  ]
);

export const assignmentRateHistory = pgTable(
  'assignment_rate_history',
  {
    id: text('id').primaryKey(),
    assignmentId: text('assignment_id')
      .notNull()
      .references(() => assignments.id, { onDelete: 'cascade' }),
    rate: numeric('rate', { precision: 20, scale: 4 }).notNull(),
    rateCurrency: varchar('rate_currency', { length: 3 }).notNull(),
    effectiveFrom: date('effective_from').notNull(),
    changedAt: ts('changed_at').defaultNow().notNull(),
    changedBy: text('changed_by').references(() => user.id, { onDelete: 'set null' }),
  },
  (t) => [index('idx_arh_assignment_effective').on(t.assignmentId, t.effectiveFrom.desc())]
);

export const projectTeamMembers = pgTable(
  'project_team_members',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    devId: text('dev_id')
      .notNull()
      .references(() => developers.id, { onDelete: 'restrict' }),
    performerId: text('performer_id').references(() => performers.id, { onDelete: 'restrict' }),
    clientRoleId: text('client_role_id').references(() => clientRoles.id, { onDelete: 'restrict' }),
    curatorUserId: text('curator_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    startDate: date('start_date').notNull(),
    endDate: date('end_date'),
    active: boolean('active').notNull().default(true),
    rate: numeric('rate', { precision: 20, scale: 4 }).notNull(),
    rateType: rateType('rate_type').notNull(),
    rateCurrency: varchar('rate_currency', { length: 3 }).notNull(),
    rateEffectiveFrom: date('rate_effective_from').notNull(),
    version: integer('version').notNull().default(1),
    createdAt: ts('created_at').defaultNow().notNull(),
    updatedAt: ts('updated_at').defaultNow().notNull(),
    updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    index('idx_ptm_project_active').on(t.projectId, t.active),
    index('idx_ptm_curator').on(t.curatorUserId),
    index('idx_ptm_dev').on(t.devId),
  ]
);

export const projectTeamRateHistory = pgTable(
  'project_team_rate_history',
  {
    id: text('id').primaryKey(),
    memberId: text('member_id')
      .notNull()
      .references(() => projectTeamMembers.id, { onDelete: 'cascade' }),
    rate: numeric('rate', { precision: 20, scale: 4 }).notNull(),
    rateCurrency: varchar('rate_currency', { length: 3 }).notNull(),
    rateType: rateType('rate_type').notNull(),
    effectiveFrom: date('effective_from').notNull(),
    effectiveTo: date('effective_to'),
    changedAt: ts('changed_at').defaultNow().notNull(),
    changedBy: text('changed_by').references(() => user.id, { onDelete: 'set null' }),
  },
  (t) => [index('idx_ptrh_member_range').on(t.memberId, t.effectiveFrom, t.effectiveTo)]
);

export const projectTeamSystemAccess = pgTable(
  'project_team_system_access',
  {
    id: text('id').primaryKey(),
    memberId: text('member_id')
      .notNull()
      .references(() => projectTeamMembers.id, { onDelete: 'cascade' }),
    system: systemAccess('system').notNull(),
    grantedDate: date('granted_date').notNull(),
    revokedDate: date('revoked_date'),
  },
  (t) => [
    index('idx_ptsa_member').on(t.memberId),
    // INV-8: UNIQUE (member_id, system) WHERE revoked_date IS NULL.
    uniqueIndex('uq_ptsa_member_system')
      .on(t.memberId, t.system)
      .where(sql`${t.revokedDate} is null`),
  ]
);

export const projectTeamNotes = pgTable(
  'project_team_notes',
  {
    id: text('id').primaryKey(),
    memberId: text('member_id')
      .notNull()
      .references(() => projectTeamMembers.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    text: text('text').notNull(),
    createdAt: ts('created_at').defaultNow().notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
  },
  (t) => [index('idx_ptn_member_date').on(t.memberId, t.date.desc())]
);

export const projectTeamEvents = pgTable(
  'project_team_events',
  {
    id: text('id').primaryKey(),
    memberId: text('member_id')
      .notNull()
      .references(() => projectTeamMembers.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    eventType: eventType('event_type').notNull(),
    text: text('text'),
    createdAt: ts('created_at').defaultNow().notNull(),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
  },
  (t) => [
    index('idx_pte_member_date').on(t.memberId, t.date.desc()),
    index('idx_pte_event_type').on(t.eventType),
  ]
);

/* ============================================================================
 * 1.5 Monthly operations
 * ==========================================================================*/

export const monthlyEntries = pgTable(
  'monthly_entries',
  {
    id: text('id').primaryKey(),
    month: date('month').notNull(),
    curatorUserId: text('curator_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    assignmentId: text('assignment_id')
      .notNull()
      .references(() => assignments.id, { onDelete: 'restrict' }),
    // G-10: denormalized dev_id (stored, NOT NULL, FK developers RESTRICT).
    devId: text('dev_id')
      .notNull()
      .references(() => developers.id, { onDelete: 'restrict' }),
    worked: numeric('worked', { precision: 10, scale: 2 }).notNull().default('0'),
    paymentStatus: paymentStatus('payment_status').notNull().default('not_ready'),
    deferredToMonth: date('deferred_to_month'),
    adjustment: numeric('adjustment', { precision: 20, scale: 4 }).notNull().default('0'),
    comment: text('comment'),
    paymentDate: date('payment_date'),
    performerId: text('performer_id').references(() => performers.id, { onDelete: 'restrict' }),
    version: integer('version').notNull().default(1),
    createdAt: ts('created_at').defaultNow().notNull(),
    updatedAt: ts('updated_at').defaultNow().notNull(),
    updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
  },
  (t) => [
    // INV-2: UNIQUE (month, curator_user_id, assignment_id).
    uniqueIndex('uq_me_month_curator_assignment').on(t.month, t.curatorUserId, t.assignmentId),
    index('idx_me_curator_month').on(t.curatorUserId, t.month),
    // G-10: real column-backed index (supersedes "через JOIN assignments").
    index('idx_me_dev_month').on(t.devId, t.month),
    index('idx_me_deferred_to_month')
      .on(t.deferredToMonth)
      .where(sql`${t.deferredToMonth} is not null`),
  ]
);

export const timesheetEntries = pgTable(
  'timesheet_entries',
  {
    id: text('id').primaryKey(),
    month: date('month').notNull(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    teamMemberId: text('team_member_id')
      .notNull()
      .references(() => projectTeamMembers.id, { onDelete: 'restrict' }),
    days: jsonb('days').notNull().default({}),
    version: integer('version').notNull().default(1),
    createdAt: ts('created_at').defaultNow().notNull(),
    updatedAt: ts('updated_at').defaultNow().notNull(),
    updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
  },
  (t) => [
    // INV-3: UNIQUE (month, project_id, team_member_id).
    uniqueIndex('uq_ts_month_project_member').on(t.month, t.projectId, t.teamMemberId),
    index('idx_ts_project_month').on(t.projectId, t.month),
  ]
);

export const docTasks = pgTable(
  'doc_tasks',
  {
    id: text('id').primaryKey(),
    month: date('month').notNull(),
    curatorUserId: text('curator_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    devId: text('dev_id')
      .notNull()
      .references(() => developers.id, { onDelete: 'restrict' }),
    task: text('task'),
    docReady: docTaskReady('doc_ready').notNull().default('not_ready'),
    status: docTaskStatus('status').notNull().default('pending'),
    edoSigned: boolean('edo_signed').notNull().default(false),
    edoSignedAt: date('edo_signed_at'),
    version: integer('version').notNull().default(1),
    createdAt: ts('created_at').defaultNow().notNull(),
    updatedAt: ts('updated_at').defaultNow().notNull(),
    updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
  },
  (t) => [
    // INV-4: UNIQUE (month, curator_user_id, dev_id).
    uniqueIndex('uq_doc_tasks_month_curator_dev').on(t.month, t.curatorUserId, t.devId),
  ]
);

export const paymentSplits = pgTable(
  'payment_splits',
  {
    id: text('id').primaryKey(),
    month: date('month').notNull(),
    devId: text('dev_id')
      .notNull()
      .references(() => developers.id, { onDelete: 'restrict' }),
    // G-09: contractor_id / performer_id are NOT NULL (authoritative routing).
    contractorId: text('contractor_id')
      .notNull()
      .references(() => contractors.id, { onDelete: 'restrict' }),
    performerId: text('performer_id')
      .notNull()
      .references(() => performers.id, { onDelete: 'restrict' }),
    amount: numeric('amount', { precision: 20, scale: 4 }).notNull(),
    currency: varchar('currency', { length: 3 }).notNull(),
    payDate: date('pay_date'),
    status: paymentSplitStatus('status').notNull().default('not_ready'),
    version: integer('version').notNull().default(1),
    createdAt: ts('created_at').defaultNow().notNull(),
    updatedAt: ts('updated_at').defaultNow().notNull(),
    updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
  },
  (t) => [index('idx_ps_month_dev').on(t.month, t.devId), index('idx_ps_status').on(t.status)]
);

export const rates = pgTable('rates', {
  id: text('id').primaryKey(),
  month: date('month').notNull().unique(),
  workDays: smallint('work_days').notNull().default(0),
  lastAutoFetch: ts('last_auto_fetch'),
  createdAt: ts('created_at').defaultNow().notNull(),
  updatedAt: ts('updated_at').defaultNow().notNull(),
  updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
});

export const rateCurrencies = pgTable(
  'rate_currencies',
  {
    id: text('id').primaryKey(),
    ratesId: text('rates_id')
      .notNull()
      .references(() => rates.id, { onDelete: 'cascade' }),
    currencyCode: varchar('currency_code', { length: 3 }).notNull(),
    rate: numeric('rate', { precision: 20, scale: 6 }).notNull().default('0'),
    nominal: smallint('nominal').notNull().default(1),
    buy: numeric('buy', { precision: 8, scale: 4 }).notNull().default('0'),
    sell: numeric('sell', { precision: 8, scale: 4 }).notNull().default('0'),
  },
  (t) => [
    // INV-7: UNIQUE (rates_id, currency_code).
    uniqueIndex('uq_rate_currencies_rates_code').on(t.ratesId, t.currencyCode),
  ]
);

export const reimbursements = pgTable(
  'reimbursements',
  {
    id: text('id').primaryKey(),
    month: date('month').notNull(),
    curatorUserId: text('curator_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    devId: text('dev_id').references(() => developers.id, { onDelete: 'restrict' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'restrict' }),
    performerId: text('performer_id').references(() => performers.id, { onDelete: 'restrict' }),
    category: reimbCategory('category').notNull(),
    otherText: varchar('other_text', { length: 255 }),
    amount: numeric('amount', { precision: 20, scale: 4 }).notNull(),
    currency: varchar('currency', { length: 3 }).notNull(),
    description: text('description'),
    status: reimbursementStatus('status').notNull().default('pending'),
    desiredPayDate: date('desired_pay_date'),
    chargeTarget: chargeTarget('charge_target'),
    returnComment: text('return_comment'),
    // Bespoke audit shape: created_by NOT NULL + updated_by + approved_by; no deleted_at.
    createdBy: text('created_by')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    createdAt: ts('created_at').defaultNow().notNull(),
    approvedBy: text('approved_by').references(() => user.id, { onDelete: 'set null' }),
    approvedAt: ts('approved_at'),
    version: integer('version').notNull().default(1),
    updatedAt: ts('updated_at').defaultNow().notNull(),
    updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
  },
  (t) => [
    index('idx_reimb_curator_month').on(t.curatorUserId, t.month),
    index('idx_reimb_project').on(t.projectId),
    index('idx_reimb_status').on(t.status),
    check('reimb_amount_positive', sql`${t.amount} > 0`),
  ]
);

export const notifications = pgTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    type: varchar('type', { length: 64 }).notNull(),
    message: text('message').notNull(),
    forRole: userRole('for_role').notNull(),
    readAt: ts('read_at'),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').defaultNow().notNull(),
    // ---- email-queue tracking (G-16 / simplify C-1; canonical owner) ----
    emailStatus: emailStatus('email_status').notNull().default('none'),
    emailAttempts: integer('email_attempts').notNull().default(0),
    emailLastError: text('email_last_error'),
    emailNextAttemptAt: ts('email_next_attempt_at'),
    emailTo: text('email_to'),
    emailPayload: jsonb('email_payload'),
  },
  (t) => [
    index('idx_notif_role_unread').on(t.forRole).where(sql`${t.readAt} is null`),
    // Worker poll: pending/failed rows only ('none'/'sent' excluded).
    index('idx_notif_email_pending')
      .on(t.emailNextAttemptAt)
      .where(sql`${t.emailStatus} in ('pending', 'failed')`),
  ]
);

/* ============================================================================
 * 1.6 Seed reference tables (Tier-4: natural PKs, NO audit columns)
 * ==========================================================================*/

export const prodCalendar = pgTable('prod_calendar', {
  month: date('month').primaryKey(),
  workDays: smallint('work_days').notNull(),
});

export const cbrCurrencies = pgTable('cbr_currencies', {
  code: varchar('code', { length: 3 }).primaryKey(),
  name: varchar('name', { length: 255 }).notNull(),
});

export const lastWorkDays = pgTable('last_work_days', {
  month: date('month').primaryKey(),
  lastWorkDay: date('last_work_day').notNull(),
});

export const reimbCategories = pgTable('reimb_categories', {
  value: varchar('value', { length: 32 }).primaryKey(),
  label: varchar('label', { length: 255 }).notNull(),
});

export const onboardSystems = pgTable('onboard_systems', {
  value: varchar('value', { length: 32 }).primaryKey(),
});

/* ============================================================================
 * Idempotency keys (G-15 / F-36)
 * ==========================================================================*/

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    key: varchar('key', { length: 255 }).primaryKey(),
    scope: varchar('scope', { length: 128 }).notNull(),
    requestHash: varchar('request_hash', { length: 64 }).notNull(),
    status: idempotencyStatus('status').notNull().default('in_progress'),
    responseJson: jsonb('response_json'),
    statusCode: integer('status_code'),
    createdAt: ts('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_idempotency_created').on(t.createdAt)]
);

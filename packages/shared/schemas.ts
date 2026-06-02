import { z } from 'zod';
import {
  assignmentRateTypeEnum,
  chargeTargetEnum,
  docTaskReadyEnum,
  docTaskStatusEnum,
  emailStatusEnum,
  eventTypeEnum,
  idempotencyStatusEnum,
  jurisdictionEnum,
  orgFormRuContractorEnum,
  orgFormRuPerformerEnum,
  orgFormUsContractorEnum,
  orgFormUsPerformerEnum,
  paymentSplitStatusEnum,
  paymentStatusEnum,
  rateTypeEnum,
  reimbCategoryEnum,
  reimbursementStatusEnum,
  roleEnum,
  systemAccessEnum,
} from './enums';
import { currencyCode, fx, id, isoDate, isoDateTime, money, monthKey, spread } from './primitives';

/* ============================================================================
 * Better Auth schemas (legacy; auth/app-shell imports these). Untouched.
 * They keep `z.date()` (the auth client passes Date objects, not wire JSON).
 * ==========================================================================*/

export const userSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().email(),
  emailVerified: z.boolean(),
  image: z.string().optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const sessionSchema = z.object({
  id: z.string(),
  expiresAt: z.date(),
  token: z.string(),
  createdAt: z.date(),
  updatedAt: z.date(),
  ipAddress: z.string().optional(),
  userAgent: z.string().optional(),
  userId: z.string(),
});

export const accountSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  providerId: z.string(),
  userId: z.string(),
  accessToken: z.string().optional(),
  refreshToken: z.string().optional(),
  idToken: z.string().optional(),
  accessTokenExpiresAt: z.date().optional(),
  refreshTokenExpiresAt: z.date().optional(),
  scope: z.string().optional(),
  password: z.string().optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const verificationSchema = z.object({
  id: z.string(),
  identifier: z.string(),
  value: z.string(),
  expiresAt: z.date(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

/* ============================================================================
 * Domain wire contracts (camelCase) mirroring packages/database/schema.ts.
 *
 * Per entity we publish a select/insert/patch triple, composed from ONE base
 * `select` shape so the three variants can never drift:
 *   - xSelectSchema : full server->client row (id + audit cols required;
 *                     nullable columns -> `.nullable()`).
 *   - xInsertSchema : client->server create. Server-managed columns (id,
 *                     created_at/updated_at, updated_by, deleted_at, version,
 *                     and bespoke audit like created_by/approved_*) are omitted;
 *                     nullable / DEFAULTed columns become `.optional()`.
 *   - xPatchSchema  : xInsertSchema.partial() (PATCH; presence relaxed, not
 *                     validity).
 *
 * Money/FX/spread are STRING decimals (money/fx/spread codecs); timestamptz ->
 * isoDateTime; Drizzle `date` -> isoDate. No z.number() for money, no z.date().
 * ==========================================================================*/

// Server-managed audit columns common to most Tier-1/2/3 domain tables.
const AUDIT_SERVER_KEYS = {
  id: true,
  createdAt: true,
  updatedAt: true,
  updatedBy: true,
  deletedAt: true,
  version: true,
} as const;

/**
 * Build an insert schema from a select schema by reconstructing its shape:
 *  1. drop the given server-managed keys (a key absent from the shape is a no-op,
 *     so a shared mask like AUDIT_SERVER_KEYS can carry `version` for tables that
 *     lack it),
 *  2. make the given keys optional (nullable / DEFAULTed columns),
 * leaving everything else required. One select shape feeds all three variants,
 * so select/insert/patch can never drift.
 */
function makeInsert<Shape extends z.ZodRawShape>(
  select: z.ZodObject<Shape>,
  omit: Readonly<Record<string, true>>,
  optional: ReadonlyArray<keyof Shape>
) {
  const next: z.ZodRawShape = {};
  const optSet = new Set<string>(optional as readonly string[]);
  for (const [key, value] of Object.entries(select.shape)) {
    if (omit[key]) continue;
    next[key] = optSet.has(key) ? (value as z.ZodTypeAny).optional() : (value as z.ZodTypeAny);
  }
  return z.object(next);
}

/* ---- 1.2 Hierarchy: clients / client_roles / projects / developers ------- */

export const clientSelectSchema = z.object({
  id,
  name: z.string(),
  curatorUserId: id,
  defaultCurrency: z.string().nullable(),
  description: z.string().nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  updatedBy: id.nullable(),
  deletedAt: isoDateTime.nullable(),
});
export const clientInsertSchema = makeInsert(clientSelectSchema, AUDIT_SERVER_KEYS, [
  'defaultCurrency',
  'description',
]);
export const clientPatchSchema = clientInsertSchema.partial();

export const clientRoleSelectSchema = z.object({
  id,
  clientId: id,
  roleName: z.string(),
  rateType: rateTypeEnum,
  rate: money,
  currency: z.string(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  updatedBy: id.nullable(),
});
export const clientRoleInsertSchema = makeInsert(
  clientRoleSelectSchema,
  { id: true, createdAt: true, updatedAt: true, updatedBy: true },
  []
);
export const clientRolePatchSchema = clientRoleInsertSchema.partial();

export const projectSelectSchema = z.object({
  id,
  clientId: id,
  curatorUserId: id,
  name: z.string(),
  description: z.string().nullable(),
  subprojects: z.unknown().nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  updatedBy: id.nullable(),
  deletedAt: isoDateTime.nullable(),
});
export const projectInsertSchema = makeInsert(projectSelectSchema, AUDIT_SERVER_KEYS, [
  'description',
  'subprojects',
]);
export const projectPatchSchema = projectInsertSchema.partial();

/* ---- Clients + roles request schemas (F-05 / payroll-7lo) ---------------
 * Wire bodies use snake_case keys; `curator_user_id` is server-set (self) and is
 * NOT accepted from the client — strict objects drop/ reject it. Money is a
 * string decimal (G-19); currency is a 3-letter code (varchar(3)).
 * ----------------------------------------------------------------------- */

const clientName = z.string().trim().min(1, 'Название обязательно');

/** POST /clients body. */
export const createClientInput = z
  .object({
    name: clientName,
    default_currency: currencyCode.optional(),
    description: z.string().optional(),
  })
  .strict();
export type CreateClientInput = z.infer<typeof createClientInput>;

/** PATCH /clients/:id body (partial, no version — Tier-1 master). */
export const updateClientInput = createClientInput.partial().strict();
export type UpdateClientInput = z.infer<typeof updateClientInput>;

/** POST /clients/:id/roles body. */
export const createClientRoleInput = z
  .object({
    role_name: z.string().trim().min(1, 'Название роли обязательно'),
    rate_type: rateTypeEnum,
    rate: money,
    currency: currencyCode,
  })
  .strict();
export type CreateClientRoleInput = z.infer<typeof createClientRoleInput>;

/** PATCH /clients/:id/roles/:roleId body (partial). */
export const updateClientRoleInput = createClientRoleInput.partial().strict();
export type UpdateClientRoleInput = z.infer<typeof updateClientRoleInput>;

/* ---- Projects request schemas (F-06 / payroll-ymx) ----------------------
 * subprojects is a whole jsonb string[] (replacement, never a merge). client_id
 * is FK-validated server-side; curator_user_id is server-set (rejected here).
 * ----------------------------------------------------------------------- */

const subprojects = z.array(z.string().trim().min(1, 'Подпроект не может быть пустым'));

/** POST /projects body. */
export const createProjectInput = z
  .object({
    client_id: id,
    name: z.string().trim().min(1, 'Название обязательно'),
    description: z.string().optional(),
    subprojects: subprojects.optional(),
  })
  .strict();
export type CreateProjectInput = z.infer<typeof createProjectInput>;

/** PATCH /projects/:id body (partial; subprojects replaced wholesale, [] clears). */
export const updateProjectInput = z
  .object({
    name: z.string().trim().min(1).optional(),
    description: z.string().optional(),
    subprojects: subprojects.optional(),
  })
  .strict();
export type UpdateProjectInput = z.infer<typeof updateProjectInput>;

/* ---- Project team members request schemas (F-07 / payroll-dfn) ----------
 * curator_user_id is the NOT-NULL routing key (INV-50) — mandatory in the
 * payload even though routes are unscoped (G-01). Rate changes go through the
 * dedicated rate endpoint (patchMemberInput rejects a rate field). Dates are
 * YYYY-MM-DD; money is a string decimal.
 * ----------------------------------------------------------------------- */

/** POST /projects/:projectId/team body (add + onboard). */
export const createMemberInput = z
  .object({
    project_id: id,
    dev_id: id,
    performer_id: id.optional(),
    client_role_id: id.optional(),
    curator_user_id: id, // routing key (INV-50) — required
    start_date: isoDate,
    rate: money,
    rate_type: rateTypeEnum,
    rate_currency: currencyCode,
  })
  .strict();
export type CreateMemberInput = z.infer<typeof createMemberInput>;

/** POST /projects/:projectId/team/:memberId/rate body (INV-34 rate change). */
export const changeMemberRateInput = z
  .object({
    rate: money,
    rate_type: rateTypeEnum,
    rate_currency: currencyCode,
    effective_from: isoDate,
  })
  .strict();
export type ChangeMemberRateInput = z.infer<typeof changeMemberRateInput>;

/**
 * PATCH /projects/:projectId/team/:memberId body. Non-rate mutable fields + the
 * optimistic-lock `version` (If-Match). A `rate` field is rejected — rate changes
 * only flow through the rate endpoint.
 */
export const patchMemberInput = z
  .object({
    performer_id: id.nullable().optional(),
    client_role_id: id.nullable().optional(),
    curator_user_id: id.optional(),
    start_date: isoDate.optional(),
    version: z.number().int().nonnegative(),
  })
  .strict();
export type PatchMemberInput = z.infer<typeof patchMemberInput>;

/** POST /projects/:projectId/team/:memberId/offboard body. */
export const offboardMemberInput = z.object({ end_date: isoDate }).strict();
export type OffboardMemberInput = z.infer<typeof offboardMemberInput>;

/* ---- System-access (onboarding) request schemas (F-08 / payroll-i9j) ----
 * Fixed-list ENUM (systemAccessEnum). granted_date/revoked_date default to today
 * server-side when omitted. Dates YYYY-MM-DD.
 * ----------------------------------------------------------------------- */

/** POST /…/access body (grant). */
export const grantAccessInput = z
  .object({
    system: systemAccessEnum,
    granted_date: isoDate.optional(),
  })
  .strict();
export type GrantAccessInput = z.infer<typeof grantAccessInput>;

/** POST /…/access/:accessId/revoke body. */
export const revokeAccessInput = z.object({ revoked_date: isoDate.optional() }).strict();
export type RevokeAccessInput = z.infer<typeof revokeAccessInput>;

/* ---- 1:1 notes + events feed request schemas (F-09 / payroll-w55) -------
 * Notes are Tier-3 (created_* only) but support hard update/delete. The
 * project_team_events feed is append-only (never mutated). Dates YYYY-MM-DD.
 * ----------------------------------------------------------------------- */

/** POST /…/notes body. */
export const createNoteInput = z
  .object({
    date: isoDate,
    text: z.string().trim().min(1, 'Текст обязателен'),
  })
  .strict();
export type CreateNoteInput = z.infer<typeof createNoteInput>;

/** PATCH /…/notes/:noteId body (partial). */
export const updateNoteInput = z
  .object({
    date: isoDate.optional(),
    text: z.string().trim().min(1).optional(),
  })
  .strict();
export type UpdateNoteInput = z.infer<typeof updateNoteInput>;

/** GET /…/events query filter (read-only, append-only feed). */
export const eventsQueryInput = z.object({ type: eventTypeEnum.optional() }).strict();
export type EventsQueryInput = z.infer<typeof eventsQueryInput>;

export const developerSelectSchema = z.object({
  id,
  name: z.string(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  updatedBy: id.nullable(),
  deletedAt: isoDateTime.nullable(),
});
export const developerInsertSchema = makeInsert(developerSelectSchema, AUDIT_SERVER_KEYS, []);
export const developerPatchSchema = developerInsertSchema.partial();

/* ---- Developer directory request schemas (F-13 / payroll-tpp) ----------- */

/** Trimmed, non-empty name (whitespace-only rejected). */
const nonEmptyName = z.string().trim().min(1, 'Имя обязательно');

/** POST /developers body. */
export const developerCreateSchema = z.object({ name: nonEmptyName });
export type DeveloperCreate = z.infer<typeof developerCreateSchema>;

/** PATCH /developers/:id body. Developers carry NO version column (data-model §1.2) → plain update. */
export const developerUpdateSchema = z.object({ name: nonEmptyName.optional() });
export type DeveloperUpdate = z.infer<typeof developerUpdateSchema>;

/** GET /developers query. */
export const developerListQuerySchema = z.object({
  q: z.string().optional(),
  includeDeleted: z.coerce.boolean().optional(),
});
export type DeveloperListQuery = z.infer<typeof developerListQuerySchema>;

/* ---- 1.4 Performers / Contractors --------------------------------------- */

export const performerSelectSchema = z.object({
  id,
  devId: id.nullable(),
  workEmail: z.string().nullable(),
  // RU block (18)
  orgForm: orgFormRuPerformerEnum.nullable(),
  fullName: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  region: z.string().nullable(),
  district: z.string().nullable(),
  city: z.string().nullable(),
  street: z.string().nullable(),
  inn: z.string().nullable(),
  kpp: z.string().nullable(),
  ogrnip: z.string().nullable(),
  rs: z.string().nullable(),
  bankName: z.string().nullable(),
  bik: z.string().nullable(),
  ks: z.string().nullable(),
  emergencyName: z.string().nullable(),
  emergencyRelation: z.string().nullable(),
  emergencyPhone: z.string().nullable(),
  // US block (13)
  usOrgForm: orgFormUsPerformerEnum.nullable(),
  orgName: z.string().nullable(),
  usFullName: z.string().nullable(),
  regAddress: z.string().nullable(),
  regBody: z.string().nullable(),
  regDate: isoDate.nullable(),
  regNumber: z.string().nullable(),
  beneficiary: z.string().nullable(),
  usBankName: z.string().nullable(),
  swift: z.string().nullable(),
  iban: z.string().nullable(),
  usPhone: z.string().nullable(),
  usEmail: z.string().nullable(),
  // System
  edoEnabled: z.boolean(),
  version: z.number().int(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  updatedBy: id.nullable(),
  deletedAt: isoDateTime.nullable(),
});
// All PII columns are nullable; edoEnabled is DEFAULTed -> all optional on insert.
export const performerInsertSchema = makeInsert(performerSelectSchema, AUDIT_SERVER_KEYS, [
  'devId',
  'workEmail',
  'orgForm',
  'fullName',
  'phone',
  'email',
  'region',
  'district',
  'city',
  'street',
  'inn',
  'kpp',
  'ogrnip',
  'rs',
  'bankName',
  'bik',
  'ks',
  'emergencyName',
  'emergencyRelation',
  'emergencyPhone',
  'usOrgForm',
  'orgName',
  'usFullName',
  'regAddress',
  'regBody',
  'regDate',
  'regNumber',
  'beneficiary',
  'usBankName',
  'swift',
  'iban',
  'usPhone',
  'usEmail',
  'edoEnabled',
]);
export const performerPatchSchema = performerInsertSchema.partial();

/* ---- Performer registry request schemas (F-10 / payroll-05e) ------------ */

/**
 * POST /performers body. All 31 PII fields optional/nullable (any/both blocks
 * fillable, FACT-013) + the operational columns (devId, workEmail, edoEnabled).
 * Mirrors `performerInsertSchema` (built from the field tuple — never restated).
 */
export const performerCreateSchema = performerInsertSchema;
export type PerformerCreate = z.infer<typeof performerCreateSchema>;

/**
 * PATCH /performers/:id body. Same partial shape; `version` is required for the
 * optimistic If-Match compound guard (INV-14).
 */
export const performerUpdateSchema = performerPatchSchema.extend({
  version: z.coerce.number().int().nonnegative(),
});
export type PerformerUpdate = z.infer<typeof performerUpdateSchema>;

export const performerListQuerySchema = z.object({
  q: z.string().optional(),
  includeDeleted: z.coerce.boolean().optional(),
});
export type PerformerListQuery = z.infer<typeof performerListQuerySchema>;

export const performerPersonalDataHistorySelectSchema = z.object({
  id,
  performerId: id,
  savedAt: isoDateTime,
  savedBy: id.nullable(),
  snapshot: z.record(z.string(), z.unknown()),
});
// History is written server-side via performerToSnapshot; insert carries performerId + snapshot.
export const performerPersonalDataHistoryInsertSchema = makeInsert(
  performerPersonalDataHistorySelectSchema,
  { id: true, savedAt: true, savedBy: true },
  []
);

export const contractorSelectSchema = z.object({
  id,
  jurisdiction: jurisdictionEnum,
  orgForm: orgFormRuContractorEnum.nullable(),
  companyName: z.string().nullable(),
  ruPhone: z.string().nullable(),
  ruEmail: z.string().nullable(),
  ruBankAccount: z.string().nullable(),
  ruBankBik: z.string().nullable(),
  ruBankCorrAccount: z.string().nullable(),
  ruBankName: z.string().nullable(),
  ruAddress: z.string().nullable(),
  usOrgForm: orgFormUsContractorEnum.nullable(),
  usCompanyName: z.string().nullable(),
  usRegAuthority: z.string().nullable(),
  usBank: z.string().nullable(),
  usBeneficiary: z.string().nullable(),
  usSwift: z.string().nullable(),
  usIban: z.string().nullable(),
  usFullName: z.string().nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  updatedBy: id.nullable(),
  deletedAt: isoDateTime.nullable(),
});
export const contractorInsertSchema = makeInsert(contractorSelectSchema, AUDIT_SERVER_KEYS, [
  'orgForm',
  'companyName',
  'ruPhone',
  'ruEmail',
  'ruBankAccount',
  'ruBankBik',
  'ruBankCorrAccount',
  'ruBankName',
  'ruAddress',
  'usOrgForm',
  'usCompanyName',
  'usRegAuthority',
  'usBank',
  'usBeneficiary',
  'usSwift',
  'usIban',
  'usFullName',
]);
export const contractorPatchSchema = contractorInsertSchema.partial();

/* ---- Contractor registry request schemas (F-12 / payroll-34e) ----------- */

/**
 * Discriminated union on `jurisdiction` (INV-13 RU XOR US, defense in depth).
 * The RU variant declares ONLY the RU block + a `.strict()` body so any `us_*`
 * key is a ZodError; the US variant mirrors it. The DB CHECK remains the source
 * of truth; this makes the XOR a 422 at the edge.
 */
const contractorRuFields = {
  jurisdiction: z.literal('RU'),
  orgForm: orgFormRuContractorEnum,
  companyName: z.string().min(1),
  ruPhone: z.string().nullish(),
  ruEmail: z.string().nullish(),
  ruBankAccount: z.string().nullish(),
  ruBankBik: z.string().nullish(),
  ruBankCorrAccount: z.string().nullish(),
  ruBankName: z.string().nullish(),
  ruAddress: z.string().nullish(),
} as const;

const contractorUsFields = {
  jurisdiction: z.literal('US'),
  usOrgForm: orgFormUsContractorEnum,
  usCompanyName: z.string().min(1),
  usRegAuthority: z.string().nullish(),
  usBank: z.string().nullish(),
  usBeneficiary: z.string().nullish(),
  usSwift: z.string().nullish(),
  usIban: z.string().nullish(),
  usFullName: z.string().nullish(),
} as const;

export const contractorCreateSchema = z.discriminatedUnion('jurisdiction', [
  z.object(contractorRuFields).strict(),
  z.object(contractorUsFields).strict(),
]);
export type ContractorCreate = z.infer<typeof contractorCreateSchema>;

/**
 * PATCH variant: same discriminated union (jurisdiction is fixed at create), but
 * the block fields become optional. `jurisdiction` stays required so the correct
 * branch is selected; foreign-block keys are still rejected by `.strict()`.
 */
export const contractorUpdateSchema = z.discriminatedUnion('jurisdiction', [
  z
    .object({ jurisdiction: z.literal('RU') })
    .merge(z.object(contractorRuFields).partial().omit({ jurisdiction: true }))
    .strict(),
  z
    .object({ jurisdiction: z.literal('US') })
    .merge(z.object(contractorUsFields).partial().omit({ jurisdiction: true }))
    .strict(),
]);
export type ContractorUpdate = z.infer<typeof contractorUpdateSchema>;

export const contractorListQuerySchema = z.object({
  q: z.string().optional(),
  jurisdiction: jurisdictionEnum.optional(),
  includeDeleted: z.coerce.boolean().optional(),
});
export type ContractorListQuery = z.infer<typeof contractorListQuerySchema>;

export const performerContractSelectSchema = z.object({
  id,
  performerId: id,
  jurisdiction: jurisdictionEnum,
  contractorId: id,
  contractExists: z.boolean(),
  template: z.string().nullable(),
  contractDate: isoDate.nullable(),
});
export const performerContractInsertSchema = makeInsert(
  performerContractSelectSchema,
  { id: true },
  ['contractExists', 'template', 'contractDate']
);
export const performerContractPatchSchema = performerContractInsertSchema.partial();

/* ---- Performer-contracts request schemas (F-11 / payroll-1ho) ----------- */

/**
 * POST body for /performers/:performerId/contracts. `performerId` comes from the
 * path, never the body. `contractExists` defaults to false; template/contractDate
 * are nullable. Jurisdiction-consistency (RU contract → RU contractor) and the
 * UNIQUE(performer,contractor,jurisdiction) are enforced in the service.
 */
export const performerContractCreateSchema = z.object({
  contractorId: id,
  jurisdiction: jurisdictionEnum,
  contractExists: z.boolean().optional().default(false),
  template: z.string().nullish(),
  contractDate: isoDate.nullish(),
});
// Use the INPUT type so callers may omit defaulted fields (contractExists).
export type PerformerContractCreate = z.input<typeof performerContractCreateSchema>;

export const performerContractUpdateSchema = z.object({
  contractorId: id.optional(),
  jurisdiction: jurisdictionEnum.optional(),
  contractExists: z.boolean().optional(),
  template: z.string().nullish(),
  contractDate: isoDate.nullish(),
});
export type PerformerContractUpdate = z.infer<typeof performerContractUpdateSchema>;

/* ---- 1.3 Assignments + Project Team ------------------------------------- */

export const assignmentSelectSchema = z.object({
  id,
  projectId: id,
  devId: id,
  role: z.string(),
  rateType: assignmentRateTypeEnum,
  rate: money,
  rateCurrency: z.string(),
  payoutCurrency: z.string(),
  contractorId: id.nullable(),
  performerId: id.nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  updatedBy: id.nullable(),
  deletedAt: isoDateTime.nullable(),
});
export const assignmentInsertSchema = makeInsert(assignmentSelectSchema, AUDIT_SERVER_KEYS, [
  'contractorId',
  'performerId',
]);
export const assignmentPatchSchema = assignmentInsertSchema.partial();

export const assignmentRateHistorySelectSchema = z.object({
  id,
  assignmentId: id,
  rate: money,
  rateCurrency: z.string(),
  effectiveFrom: isoDate,
  changedAt: isoDateTime,
  changedBy: id.nullable(),
});
export const assignmentRateHistoryInsertSchema = makeInsert(
  assignmentRateHistorySelectSchema,
  { id: true, changedAt: true, changedBy: true },
  []
);

/* ---- Assignment request schemas (F-14 / payroll-tx7) --------------------
 * Curator-facing CRUD inputs (distinct from the DB select/insert schemas
 * above). Money is a string decimal (`money` codec, never JS float). The dedup
 * triple is (dev_id, project_id, role) — INV-1 partial-unique. Rate edits flow
 * through the dedicated `/:id/rate` endpoint (assignmentRateEditInput); the
 * generic patch rejects rate fields so a rate change always appends history.
 * ----------------------------------------------------------------------- */

/** POST /assignments body (create). Seeds an assignment_rate_history row. */
export const assignmentCreateInput = z
  .object({
    dev_id: id,
    project_id: id,
    role: z.string().trim().min(1, 'Роль обязательна'),
    rate_type: assignmentRateTypeEnum,
    rate: money,
    rate_currency: currencyCode,
    payout_currency: currencyCode,
    contractor_id: id.nullable().optional(),
    performer_id: id.nullable().optional(),
    /** Optional override for the seeded history row's effective_from (YYYY-MM-DD). */
    effective_from: isoDate.optional(),
  })
  .strict();
export type AssignmentCreateInput = z.infer<typeof assignmentCreateInput>;

/**
 * PATCH /assignments/:id body (non-rate fields). A `role` change re-enters the
 * INV-1 dedup space. NO `rate`/`rate_currency` here — those go through the rate
 * endpoint so history is always appended (Tier-3 append-only).
 */
export const assignmentPatchInput = z
  .object({
    role: z.string().trim().min(1).optional(),
    rate_type: assignmentRateTypeEnum.optional(),
    payout_currency: currencyCode.optional(),
    contractor_id: id.nullable().optional(),
    performer_id: id.nullable().optional(),
  })
  .strict();
export type AssignmentPatchInput = z.infer<typeof assignmentPatchInput>;

/** PATCH /assignments/:id/rate body (inline rate edit → appends history). */
export const assignmentRateEditInput = z
  .object({
    rate: money,
    rate_currency: currencyCode,
    /** Optional; defaults to first-of-month server-side when omitted. */
    effective_from: isoDate.optional(),
  })
  .strict();
export type AssignmentRateEditInput = z.infer<typeof assignmentRateEditInput>;

export const projectTeamMemberSelectSchema = z.object({
  id,
  projectId: id,
  devId: id,
  performerId: id.nullable(),
  clientRoleId: id.nullable(),
  curatorUserId: id,
  startDate: isoDate,
  endDate: isoDate.nullable(),
  active: z.boolean(),
  rate: money,
  rateType: rateTypeEnum,
  rateCurrency: z.string(),
  rateEffectiveFrom: isoDate,
  version: z.number().int(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  updatedBy: id.nullable(),
  deletedAt: isoDateTime.nullable(),
});
export const projectTeamMemberInsertSchema = makeInsert(
  projectTeamMemberSelectSchema,
  AUDIT_SERVER_KEYS,
  ['performerId', 'clientRoleId', 'endDate', 'active']
);
export const projectTeamMemberPatchSchema = projectTeamMemberInsertSchema.partial();

export const projectTeamRateHistorySelectSchema = z.object({
  id,
  memberId: id,
  rate: money,
  rateCurrency: z.string(),
  rateType: rateTypeEnum,
  effectiveFrom: isoDate,
  effectiveTo: isoDate.nullable(),
  changedAt: isoDateTime,
  changedBy: id.nullable(),
});
export const projectTeamRateHistoryInsertSchema = makeInsert(
  projectTeamRateHistorySelectSchema,
  { id: true, changedAt: true, changedBy: true },
  ['effectiveTo']
);

export const projectTeamSystemAccessSelectSchema = z.object({
  id,
  memberId: id,
  system: systemAccessEnum,
  grantedDate: isoDate,
  revokedDate: isoDate.nullable(),
});
export const projectTeamSystemAccessInsertSchema = makeInsert(
  projectTeamSystemAccessSelectSchema,
  { id: true },
  ['revokedDate']
);
export const projectTeamSystemAccessPatchSchema = projectTeamSystemAccessInsertSchema.partial();

export const projectTeamNoteSelectSchema = z.object({
  id,
  memberId: id,
  date: isoDate,
  text: z.string(),
  createdAt: isoDateTime,
  createdBy: id,
});
export const projectTeamNoteInsertSchema = makeInsert(
  projectTeamNoteSelectSchema,
  { id: true, createdAt: true, createdBy: true },
  []
);
export const projectTeamNotePatchSchema = projectTeamNoteInsertSchema.partial();

export const projectTeamEventSelectSchema = z.object({
  id,
  memberId: id,
  date: isoDate,
  eventType: eventTypeEnum,
  text: z.string().nullable(),
  createdAt: isoDateTime,
  createdBy: id.nullable(),
});
export const projectTeamEventInsertSchema = makeInsert(
  projectTeamEventSelectSchema,
  { id: true, createdAt: true, createdBy: true },
  ['text']
);
export const projectTeamEventPatchSchema = projectTeamEventInsertSchema.partial();

/* ---- 1.5 Monthly operations --------------------------------------------- */

export const monthlyEntrySelectSchema = z.object({
  id,
  month: isoDate,
  curatorUserId: id,
  assignmentId: id,
  devId: id,
  worked: z.string().regex(/^-?\d+(\.\d{1,2})?$/), // numeric(10,2)
  paymentStatus: paymentStatusEnum,
  deferredToMonth: isoDate.nullable(),
  adjustment: money,
  comment: z.string().nullable(),
  paymentDate: isoDate.nullable(),
  performerId: id.nullable(),
  version: z.number().int(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  updatedBy: id.nullable(),
});
export const monthlyEntryInsertSchema = makeInsert(
  monthlyEntrySelectSchema,
  { id: true, createdAt: true, updatedAt: true, updatedBy: true, version: true },
  [
    'worked',
    'paymentStatus',
    'deferredToMonth',
    'adjustment',
    'comment',
    'paymentDate',
    'performerId',
  ]
);
export const monthlyEntryPatchSchema = monthlyEntryInsertSchema.partial();

export const timesheetEntrySelectSchema = z.object({
  id,
  month: isoDate,
  projectId: id,
  teamMemberId: id,
  days: z.record(z.string(), z.unknown()),
  version: z.number().int(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  updatedBy: id.nullable(),
});
export const timesheetEntryInsertSchema = makeInsert(
  timesheetEntrySelectSchema,
  { id: true, createdAt: true, updatedAt: true, updatedBy: true, version: true },
  ['days']
);
export const timesheetEntryPatchSchema = timesheetEntryInsertSchema.partial();

export const docTaskSelectSchema = z.object({
  id,
  month: isoDate,
  curatorUserId: id,
  devId: id,
  task: z.string().nullable(),
  docReady: docTaskReadyEnum,
  status: docTaskStatusEnum,
  edoSigned: z.boolean(),
  edoSignedAt: isoDate.nullable(),
  version: z.number().int(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  updatedBy: id.nullable(),
});
export const docTaskInsertSchema = makeInsert(
  docTaskSelectSchema,
  { id: true, createdAt: true, updatedAt: true, updatedBy: true, version: true },
  ['task', 'docReady', 'status', 'edoSigned', 'edoSignedAt']
);
export const docTaskPatchSchema = docTaskInsertSchema.partial();

/**
 * Curator write-path body (payroll-icw / F-27): the curator may set the free-text
 * `task` and toggle `docReady` ONLY. `status` (DocRole's form-docs) and the edo
 * fields are NEVER curator-writable — `.strict()` rejects them. The
 * non-empty-task-before-`ready` rule (UR-27/G-03) is a server-side domain check
 * (422), not encoded here, because it may depend on the stored value.
 */
export const docTaskCuratorPatchSchema = z
  .object({
    task: z.string().nullable(),
    docReady: docTaskReadyEnum,
  })
  .partial()
  .strict();
export type DocTaskCuratorPatch = z.infer<typeof docTaskCuratorPatchSchema>;

export const paymentSplitSelectSchema = z.object({
  id,
  month: isoDate,
  devId: id,
  contractorId: id,
  performerId: id,
  amount: money,
  currency: z.string(),
  payDate: isoDate.nullable(),
  status: paymentSplitStatusEnum,
  version: z.number().int(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  updatedBy: id.nullable(),
});
export const paymentSplitInsertSchema = makeInsert(
  paymentSplitSelectSchema,
  { id: true, createdAt: true, updatedAt: true, updatedBy: true, version: true },
  ['payDate', 'status']
);
export const paymentSplitPatchSchema = paymentSplitInsertSchema.partial();

export const rateSelectSchema = z.object({
  id,
  month: isoDate,
  workDays: z.number().int(),
  lastAutoFetch: isoDateTime.nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  updatedBy: id.nullable(),
});
export const rateInsertSchema = makeInsert(
  rateSelectSchema,
  { id: true, createdAt: true, updatedAt: true, updatedBy: true },
  ['workDays', 'lastAutoFetch']
);
export const ratePatchSchema = rateInsertSchema.partial();

export const rateCurrencySelectSchema = z.object({
  id,
  ratesId: id,
  currencyCode: z.string(),
  rate: fx,
  nominal: z.number().int(),
  buy: spread,
  sell: spread,
});
export const rateCurrencyInsertSchema = makeInsert(rateCurrencySelectSchema, { id: true }, [
  'rate',
  'nominal',
  'buy',
  'sell',
]);
export const rateCurrencyPatchSchema = rateCurrencyInsertSchema.partial();

export const reimbursementSelectSchema = z.object({
  id,
  month: isoDate,
  curatorUserId: id,
  devId: id.nullable(),
  projectId: id.nullable(),
  performerId: id.nullable(),
  category: reimbCategoryEnum,
  otherText: z.string().nullable(),
  amount: money,
  currency: z.string(),
  description: z.string().nullable(),
  status: reimbursementStatusEnum,
  desiredPayDate: isoDate.nullable(),
  chargeTarget: chargeTargetEnum.nullable(),
  returnComment: z.string().nullable(),
  createdBy: id,
  createdAt: isoDateTime,
  approvedBy: id.nullable(),
  approvedAt: isoDateTime.nullable(),
  version: z.number().int(),
  updatedAt: isoDateTime,
  updatedBy: id.nullable(),
});
// Bespoke audit: created_by NOT NULL + approved_by/at server-managed; no deleted_at.
export const reimbursementInsertSchema = makeInsert(
  reimbursementSelectSchema,
  {
    id: true,
    createdBy: true,
    createdAt: true,
    approvedBy: true,
    approvedAt: true,
    version: true,
    updatedAt: true,
    updatedBy: true,
  },
  [
    'devId',
    'projectId',
    'performerId',
    'otherText',
    'description',
    'status',
    'desiredPayDate',
    'chargeTarget',
    'returnComment',
  ]
);
export const reimbursementPatchSchema = reimbursementInsertSchema.partial();

/* ============================================================================
 * Reimbursement API contracts (F-24/F-25/F-26 — payroll-9kq).
 *
 * These are the WIRE contracts the curator/FD/project-tab endpoints validate,
 * distinct from the DB-row mirror schemas above. `month`, `curator_user_id`,
 * `created_by`, `status`, `charge_target`, `version`, `approved_*` are NEVER
 * client inputs — they are server-derived (ED-008 / INV-22 / G-18). Money/date
 * are string-decimal / ISO strings (G-19). The `category === 'other' ⇒
 * other_text non-empty` rule (UR-24) is enforced via superRefine and mirrors
 * the service belt-and-suspenders check.
 * ==========================================================================*/

/** Shared `other ⇒ other_text` superRefine (UR-24, INV). */
function refineOtherText(
  data: { category?: string; other_text?: string | null },
  ctx: z.RefinementCtx
): void {
  if (data.category === 'other' && (data.other_text ?? '').trim().length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['other_text'],
      message: 'Укажите описание категории',
    });
  }
}

/** Curator create-reimbursement input (UR-24). POST omits month/status/etc. */
export const createReimbursementInput = z
  .object({
    dev_id: id,
    project_id: id,
    category: reimbCategoryEnum,
    amount: money.refine((v) => Number.parseFloat(v) > 0, 'amount must be > 0'),
    currency: currencyCode,
    description: z.string().optional(),
    desired_pay_date: isoDate.optional(),
    other_text: z.string().optional(),
  })
  .strict()
  .superRefine(refineOtherText);
export type CreateReimbursementInput = z.infer<typeof createReimbursementInput>;

/** Curator edit-reimbursement input — partial of create, NO status (UR-24). */
export const updateReimbursementInput = z
  .object({
    dev_id: id.optional(),
    project_id: id.optional(),
    category: reimbCategoryEnum.optional(),
    amount: money.refine((v) => Number.parseFloat(v) > 0, 'amount must be > 0').optional(),
    currency: currencyCode.optional(),
    description: z.string().optional(),
    desired_pay_date: isoDate.optional(),
    other_text: z.string().optional(),
  })
  .strict()
  .superRefine(refineOtherText);
export type UpdateReimbursementInput = z.infer<typeof updateReimbursementInput>;

/** Optimistic-concurrency version carried in the action body (mirrors If-Match). */
const reimbursementVersion = z.coerce.number().int().nonnegative();

/** Curator «Отправить ФД» / «Исправить и переотправить» (pending|returned → sent). */
export const sendReimbursementInput = z.object({ version: reimbursementVersion }).strict();
export type SendReimbursementInput = z.infer<typeof sendReimbursementInput>;

/** FD «Утвердить» — charge_target MANDATORY (G-18, sent|pending → approved). */
export const approveReimbursementInput = z
  .object({ charge_target: chargeTargetEnum, version: reimbursementVersion })
  .strict();
export type ApproveReimbursementInput = z.infer<typeof approveReimbursementInput>;

/** FD «Отклонить» (→ rejected). */
export const rejectReimbursementInput = z.object({ version: reimbursementVersion }).strict();
export type RejectReimbursementInput = z.infer<typeof rejectReimbursementInput>;

/** FD «Вернуть на доработку» — return_comment required (sent → returned). */
export const returnReimbursementInput = z
  .object({ return_comment: z.string().trim().min(1), version: reimbursementVersion })
  .strict();
export type ReturnReimbursementInput = z.infer<typeof returnReimbursementInput>;

/** FD «Оплачено» (approved → paid). */
export const payReimbursementInput = z.object({ version: reimbursementVersion }).strict();
export type PayReimbursementInput = z.infer<typeof payReimbursementInput>;

/** FD standalone set charge_target (any status EXCEPT rejected, UR-25). */
export const setChargeTargetInput = z
  .object({ charge_target: chargeTargetEnum, version: reimbursementVersion })
  .strict();
export type SetChargeTargetInput = z.infer<typeof setChargeTargetInput>;

/**
 * Project-tab grouped read model (UR-26 / F-26). Per-status sums grouped by
 * currency (never cross-currency summed); rows grouped by created_by (curator).
 */
const statusSumSchema = z.object({
  count: z.number().int().nonnegative(),
  amountByCurrency: z.record(z.string(), money),
});
export const projectReimbursementsSummarySchema = z.object({
  rows: z.array(reimbursementSelectSchema),
  byCurator: z.array(
    z.object({
      curatorUserId: id,
      curatorName: z.string(),
      statusSums: z.record(reimbursementStatusEnum, statusSumSchema),
    })
  ),
  totals: z.record(reimbursementStatusEnum, statusSumSchema),
});
export type ProjectReimbursementsSummary = z.infer<typeof projectReimbursementsSummarySchema>;
export type ReimbursementStatusSum = z.infer<typeof statusSumSchema>;

export const notificationSelectSchema = z.object({
  id,
  type: z.string(),
  message: z.string(),
  forRole: roleEnum,
  readAt: isoDateTime.nullable(),
  createdBy: id.nullable(),
  createdAt: isoDateTime,
  emailStatus: emailStatusEnum,
  emailAttempts: z.number().int(),
  emailLastError: z.string().nullable(),
  emailNextAttemptAt: isoDateTime.nullable(),
  emailTo: z.string().nullable(),
  emailPayload: z.unknown().nullable(),
});
export const notificationInsertSchema = makeInsert(
  notificationSelectSchema,
  { id: true, createdAt: true, createdBy: true },
  [
    'readAt',
    'emailStatus',
    'emailAttempts',
    'emailLastError',
    'emailNextAttemptAt',
    'emailTo',
    'emailPayload',
  ]
);
export const notificationPatchSchema = notificationInsertSchema.partial();

/* ---- 1.6 Seed reference tables (natural PKs, no audit columns) ----------- */

export const prodCalendarSelectSchema = z.object({
  month: isoDate,
  workDays: z.number().int(),
});
export const prodCalendarInsertSchema = prodCalendarSelectSchema;
export const prodCalendarPatchSchema = prodCalendarSelectSchema.partial();

export const cbrCurrencySelectSchema = z.object({
  code: z.string(),
  name: z.string(),
});
export const cbrCurrencyInsertSchema = cbrCurrencySelectSchema;
export const cbrCurrencyPatchSchema = cbrCurrencySelectSchema.partial();

export const lastWorkDaySelectSchema = z.object({
  month: isoDate,
  lastWorkDay: isoDate,
});
export const lastWorkDayInsertSchema = lastWorkDaySelectSchema;
export const lastWorkDayPatchSchema = lastWorkDaySelectSchema.partial();

export const reimbCategorySeedSelectSchema = z.object({
  value: z.string(),
  label: z.string(),
});
export const reimbCategorySeedInsertSchema = reimbCategorySeedSelectSchema;
export const reimbCategorySeedPatchSchema = reimbCategorySeedSelectSchema.partial();

export const onboardSystemSelectSchema = z.object({
  value: z.string(),
});
export const onboardSystemInsertSchema = onboardSystemSelectSchema;
export const onboardSystemPatchSchema = onboardSystemSelectSchema.partial();

/* ---- 1.1 user_invites (Tier-1 identity) --------------------------------- */

export const userInviteSelectSchema = z.object({
  id,
  email: z.string(),
  role: roleEnum,
  tokenHash: z.string(),
  invitedBy: id,
  expiresAt: isoDateTime,
  acceptedAt: isoDateTime.nullable(),
  acceptedUserId: id.nullable(),
  createdAt: isoDateTime,
});
// token_hash, invited_by, expires_at are server-derived from the invite flow.
export const userInviteInsertSchema = z.object({
  email: z.string().email(),
  role: roleEnum,
});

/* ---- Idempotency keys (G-15) -------------------------------------------- */

export const idempotencyKeySelectSchema = z.object({
  key: z.string(),
  scope: z.string(),
  requestHash: z.string(),
  status: idempotencyStatusEnum,
  responseJson: z.unknown().nullable(),
  statusCode: z.number().int().nullable(),
  createdAt: isoDateTime,
});

/* ============================================================================
 * 1.5 Timesheet grid (payroll-cd8 / F-22) + syncToPayments (payroll-nat / F-23)
 * ==========================================================================*/

/** A valid timesheet day key: "1".."31" (no leading zero, no day 0/32+). */
const dayKey = z.string().regex(/^([1-9]|[12]\d|3[01])$/, 'must be a day number "1".."31"');

/**
 * The `timesheet_entries.days` JSONB shape: `{ "1": 8, "3": 4.5, ... }`
 * (data-model §1.5). Keys are day numbers "1".."31"; values are hours in 0.5
 * steps, 0..24 per day. Empty `{}` is valid (the DEFAULT). The single source of
 * truth for both the web client and the server-side re-check (defence-in-depth).
 */
export const daysMapSchema = z.record(
  dayKey,
  z
    .number()
    .min(0, 'hours must be >= 0')
    .max(24, 'hours must be <= 24')
    .multipleOf(0.5, 'hours must be in 0.5 steps')
);
export type DaysMap = z.infer<typeof daysMapSchema>;

/** Cell-edit / FT-toggle upsert body: the whole `days` map for one member. */
export const timesheetUpsertSchema = z.object({ days: daysMapSchema }).strict();
export type TimesheetUpsertInput = z.infer<typeof timesheetUpsertSchema>;

/** `?month=YYYY-MM` query for the grid GET (normalised to first-of-month in the route). */
export const timesheetMonthQuerySchema = z.object({ month: monthKey }).strict();

/** One grid row (one project_team_member × the month's days). */
export type TimesheetGridRow = {
  teamMemberId: string;
  devId: string;
  /** ФИО display (developers.name). */
  name: string;
  /** client_roles.role_name label, or null. */
  roleName: string | null;
  performerId: string | null;
  days: DaysMap;
  totalHours: number;
  overtime: boolean;
  /**
   * Optimistic-version of this member's timesheet entry. 0 when the member has
   * NO row yet — the cell-upsert sends this as `If-Match` (0 → "expect no row,
   * create v1"). Without it the web grid would send `If-Match: "undefined"` (428).
   */
  version: number;
  /** Effective MEMBER rate at YYYY-MM-15 (INV-28) — string-decimal money. */
  rate: string | null;
  rateType: 'daily' | 'hourly' | 'monthly' | null;
  rateCurrency: string | null;
};

/** One currency bucket in the «Исполнителю»/«Заказчику» totals (string-decimal money). */
export type CurrencyAmount = { currency: string; amount: string };

/** The per-project grid response (one Card on the web page). */
export type TimesheetGridResponse = {
  month: string;
  projectId: string;
  projectName: string;
  workDays: number;
  /** `resolveWorkDays * 8` (INV-40), or 0 when unset. */
  workHours: number;
  workHoursSource: 'rates' | 'prod_calendar' | 'unset';
  monthDays: number;
  members: TimesheetGridRow[];
  /** Column sums across members, keyed by day number. */
  dayTotals: Record<string, number>;
  totalsToPerformer: CurrencyAmount[];
  totalsToClient: CurrencyAmount[];
  /** Sum of every member's totalHours (gates the «→ В выплаты» button, payroll-nat). */
  totalFilledHours: number;
};

/** The `{ projects: [...] }` envelope for GET /clients/:id/timesheet. */
export type ClientTimesheetResponse = {
  clientId: string;
  clientName: string;
  month: string;
  projects: TimesheetGridResponse[];
};

/* ---- syncToPayments (payroll-nat / F-23) -------------------------------- */

/** One soft-error note in the sync result (NULL client_role, 23505 race, …). */
export const syncErrorSchema = z.object({
  teamMemberId: z.string(),
  devId: z.string(),
  reason: z.string(),
});
export type SyncError = z.infer<typeof syncErrorSchema>;

/** The sync result: counts + soft errors (G-15 stored/replayed response). */
export const syncToPaymentsResponseSchema = z.object({
  created: z.number().int(),
  updated: z.number().int(),
  skipped: z.number().int(),
  errors: z.array(syncErrorSchema),
});
export type SyncToPaymentsResult = z.infer<typeof syncToPaymentsResponseSchema>;

/** `?month=YYYY-MM` query for POST .../sync-to-payments. */
export const syncMonthQuerySchema = z.object({ month: monthKey }).strict();

/* ============================================================================
 * Notifications — append-only feed wire contract (F-32 / payroll-qfe).
 *
 * Distinct from the DB-mirror `notificationSelectSchema` above: this is the
 * SLIM client-facing shape the bell consumes. `forRole` is the shared `roleEnum`
 * (G-06, single role); dates are serialized as strings (CLAUDE.md). The feed is
 * read/mark-only — no client-facing create/update/delete shape lives here.
 * ==========================================================================*/

export const notificationSchema = z.object({
  id,
  type: z.string(),
  message: z.string(),
  forRole: roleEnum,
  readAt: isoDateTime.nullable(),
  createdAt: isoDateTime,
});
export type Notification = z.infer<typeof notificationSchema>;

/** GET /api/v1/notifications envelope: the capped feed + authoritative count. */
export const notificationListResponseSchema = z.object({
  items: z.array(notificationSchema),
  unreadCount: z.number().int().nonnegative(),
});
export type NotificationListResponse = z.infer<typeof notificationListResponseSchema>;

/* ============================================================================
 * FD dashboard — read-only month aggregates wire contract (F-31 / payroll-c85).
 *
 * `?month=YYYY-MM` (defaulted server-side). Money totals are STRING decimals
 * carrying full numeric(20,4) precision (INV-30/31) — never JS `number`.
 * `byStatus` always carries all 5 paymentStatus buckets, zero-filled, in enum
 * order. `byCurrency` is per-currency only (INV-31, never cross-summed).
 * ==========================================================================*/

export const dashboardQuerySchema = z.object({ month: monthKey.optional() }).strict();
export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;

export const dashboardByCurrencySchema = z.object({
  currency: currencyCode,
  total: money,
});

export const dashboardByStatusSchema = z.object({
  status: paymentStatusEnum,
  count: z.number().int().nonnegative(),
  total: money,
});

export const dashboardEdoPendingSchema = z.object({
  docTaskId: id,
  devId: id,
  devName: z.string(),
  month: isoDate,
  edoSignedAt: z.null(),
});

export const dashboardResponseSchema = z.object({
  month: monthKey,
  byCurrency: z.array(dashboardByCurrencySchema),
  byStatus: z.array(dashboardByStatusSchema),
  edoPending: z.array(dashboardEdoPendingSchema),
});
export type DashboardResponse = z.infer<typeof dashboardResponseSchema>;
export type DashboardByCurrency = z.infer<typeof dashboardByCurrencySchema>;
export type DashboardByStatus = z.infer<typeof dashboardByStatusSchema>;
export type DashboardEdoPending = z.infer<typeof dashboardEdoPendingSchema>;

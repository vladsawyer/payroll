import type { z } from 'zod';
import type {
  assignmentInsertSchema,
  assignmentRateHistoryInsertSchema,
  assignmentRateHistorySelectSchema,
  assignmentSelectSchema,
  cbrCurrencySelectSchema,
  clientInsertSchema,
  clientPatchSchema,
  clientRoleInsertSchema,
  clientRoleSelectSchema,
  clientSelectSchema,
  contractorInsertSchema,
  contractorSelectSchema,
  developerInsertSchema,
  developerSelectSchema,
  docTaskInsertSchema,
  docTaskSelectSchema,
  idempotencyKeySelectSchema,
  lastWorkDaySelectSchema,
  monthlyEntryInsertSchema,
  monthlyEntryPatchSchema,
  monthlyEntrySelectSchema,
  notificationInsertSchema,
  notificationSelectSchema,
  onboardSystemSelectSchema,
  paymentSplitInsertSchema,
  paymentSplitPatchSchema,
  paymentSplitSelectSchema,
  performerContractInsertSchema,
  performerContractSelectSchema,
  performerInsertSchema,
  performerPersonalDataHistoryInsertSchema,
  performerPersonalDataHistorySelectSchema,
  performerSelectSchema,
  prodCalendarSelectSchema,
  projectInsertSchema,
  projectSelectSchema,
  projectTeamEventInsertSchema,
  projectTeamEventSelectSchema,
  projectTeamMemberInsertSchema,
  projectTeamMemberSelectSchema,
  projectTeamNoteInsertSchema,
  projectTeamNoteSelectSchema,
  projectTeamRateHistoryInsertSchema,
  projectTeamRateHistorySelectSchema,
  projectTeamSystemAccessInsertSchema,
  projectTeamSystemAccessSelectSchema,
  rateCurrencyInsertSchema,
  rateCurrencySelectSchema,
  rateInsertSchema,
  rateSelectSchema,
  reimbCategorySeedSelectSchema,
  reimbursementInsertSchema,
  reimbursementPatchSchema,
  reimbursementSelectSchema,
  timesheetEntryInsertSchema,
  timesheetEntrySelectSchema,
  userInviteInsertSchema,
  userInviteSelectSchema,
} from './schemas';

/* ============================================================================
 * Better Auth types (legacy). The auth client passes Date objects.
 * ==========================================================================*/

export type User = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string;
  createdAt: Date;
  updatedAt: Date;
};

export type Session = {
  id: string;
  expiresAt: Date;
  token: string;
  createdAt: Date;
  updatedAt: Date;
  ipAddress?: string;
  userAgent?: string;
  userId: string;
};

export type Account = {
  id: string;
  accountId: string;
  providerId: string;
  userId: string;
  accessToken?: string;
  refreshToken?: string;
  idToken?: string;
  accessTokenExpiresAt?: Date;
  refreshTokenExpiresAt?: Date;
  scope?: string;
  password?: string;
  createdAt: Date;
  updatedAt: Date;
};

export type Verification = {
  id: string;
  identifier: string;
  value: string;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

/* ============================================================================
 * Domain wire types — inferred from the Zod entity schemas (single source).
 * ==========================================================================*/

export type ClientSelect = z.infer<typeof clientSelectSchema>;
export type ClientInsert = z.infer<typeof clientInsertSchema>;
export type ClientPatch = z.infer<typeof clientPatchSchema>;

export type ClientRoleSelect = z.infer<typeof clientRoleSelectSchema>;
export type ClientRoleInsert = z.infer<typeof clientRoleInsertSchema>;

export type ProjectSelect = z.infer<typeof projectSelectSchema>;
export type ProjectInsert = z.infer<typeof projectInsertSchema>;

export type DeveloperSelect = z.infer<typeof developerSelectSchema>;
export type DeveloperInsert = z.infer<typeof developerInsertSchema>;

export type PerformerSelect = z.infer<typeof performerSelectSchema>;
export type PerformerInsert = z.infer<typeof performerInsertSchema>;

export type PerformerPersonalDataHistorySelect = z.infer<
  typeof performerPersonalDataHistorySelectSchema
>;
export type PerformerPersonalDataHistoryInsert = z.infer<
  typeof performerPersonalDataHistoryInsertSchema
>;

export type ContractorSelect = z.infer<typeof contractorSelectSchema>;
export type ContractorInsert = z.infer<typeof contractorInsertSchema>;

export type PerformerContractSelect = z.infer<typeof performerContractSelectSchema>;
export type PerformerContractInsert = z.infer<typeof performerContractInsertSchema>;

export type AssignmentSelect = z.infer<typeof assignmentSelectSchema>;
export type AssignmentInsert = z.infer<typeof assignmentInsertSchema>;

export type AssignmentRateHistorySelect = z.infer<typeof assignmentRateHistorySelectSchema>;
export type AssignmentRateHistoryInsert = z.infer<typeof assignmentRateHistoryInsertSchema>;

export type ProjectTeamMemberSelect = z.infer<typeof projectTeamMemberSelectSchema>;
export type ProjectTeamMemberInsert = z.infer<typeof projectTeamMemberInsertSchema>;

export type ProjectTeamRateHistorySelect = z.infer<typeof projectTeamRateHistorySelectSchema>;
export type ProjectTeamRateHistoryInsert = z.infer<typeof projectTeamRateHistoryInsertSchema>;

export type ProjectTeamSystemAccessSelect = z.infer<typeof projectTeamSystemAccessSelectSchema>;
export type ProjectTeamSystemAccessInsert = z.infer<typeof projectTeamSystemAccessInsertSchema>;

export type ProjectTeamNoteSelect = z.infer<typeof projectTeamNoteSelectSchema>;
export type ProjectTeamNoteInsert = z.infer<typeof projectTeamNoteInsertSchema>;

export type ProjectTeamEventSelect = z.infer<typeof projectTeamEventSelectSchema>;
export type ProjectTeamEventInsert = z.infer<typeof projectTeamEventInsertSchema>;

export type MonthlyEntrySelect = z.infer<typeof monthlyEntrySelectSchema>;
export type MonthlyEntryInsert = z.infer<typeof monthlyEntryInsertSchema>;
export type MonthlyEntryPatch = z.infer<typeof monthlyEntryPatchSchema>;
/** Alias: a monthly_entries row IS the per-dev monthly payment (payment_status lives here). */
export type PaymentSelect = MonthlyEntrySelect;

export type TimesheetEntrySelect = z.infer<typeof timesheetEntrySelectSchema>;
export type TimesheetEntryInsert = z.infer<typeof timesheetEntryInsertSchema>;

export type DocTaskSelect = z.infer<typeof docTaskSelectSchema>;
export type DocTaskInsert = z.infer<typeof docTaskInsertSchema>;

export type PaymentSplitSelect = z.infer<typeof paymentSplitSelectSchema>;
export type PaymentSplitInsert = z.infer<typeof paymentSplitInsertSchema>;
export type PaymentSplitPatch = z.infer<typeof paymentSplitPatchSchema>;

export type RateSelect = z.infer<typeof rateSelectSchema>;
export type RateInsert = z.infer<typeof rateInsertSchema>;

export type RateCurrencySelect = z.infer<typeof rateCurrencySelectSchema>;
export type RateCurrencyInsert = z.infer<typeof rateCurrencyInsertSchema>;

export type ReimbursementSelect = z.infer<typeof reimbursementSelectSchema>;
export type ReimbursementInsert = z.infer<typeof reimbursementInsertSchema>;
export type ReimbursementPatch = z.infer<typeof reimbursementPatchSchema>;

export type NotificationSelect = z.infer<typeof notificationSelectSchema>;
export type NotificationInsert = z.infer<typeof notificationInsertSchema>;

export type ProdCalendarSelect = z.infer<typeof prodCalendarSelectSchema>;
export type CbrCurrencySelect = z.infer<typeof cbrCurrencySelectSchema>;
export type LastWorkDaySelect = z.infer<typeof lastWorkDaySelectSchema>;
export type ReimbCategorySeedSelect = z.infer<typeof reimbCategorySeedSelectSchema>;
export type OnboardSystemSelect = z.infer<typeof onboardSystemSelectSchema>;

export type UserInviteSelect = z.infer<typeof userInviteSelectSchema>;
export type UserInviteInsert = z.infer<typeof userInviteInsertSchema>;

export type IdempotencyKeySelect = z.infer<typeof idempotencyKeySelectSchema>;

import { z } from 'zod';

/**
 * Zod mirror of the Drizzle pgEnums in `packages/database/schema.ts`.
 *
 * Value sets and ORDER are a lockstep contract with the pgEnum tuples
 * (data-model.md §1.7 + G-15 idempotency_status + G-16 email_status). If the
 * Drizzle schema deviates, these enums must change in the same commit.
 *
 * Encoding note: the file is UTF-8 so Cyrillic org-form literals
 * ('Самозанятый'/'ИП'/'ООО'/'ФЛ') compare byte-exact with the DB.
 */

export const roleEnum = z.enum(['curator', 'fd', 'docrole']);
export type Role = z.infer<typeof roleEnum>;

// payment_status: 5 values incl. `deferred`.
export const paymentStatusEnum = z.enum([
  'not_ready',
  'ready',
  'deferred',
  'payment_ready',
  'paid',
]);
export type PaymentStatus = z.infer<typeof paymentStatusEnum>;

// paymentsplit_status: 4 values, NO `deferred` (FINDING-011 / INV-17). Distinct enum.
export const paymentSplitStatusEnum = z.enum(['not_ready', 'ready', 'payment_ready', 'paid']);
export type PaymentSplitStatus = z.infer<typeof paymentSplitStatusEnum>;

// reimbursement_status: 6 values, NO `ready` (INV-21 / TR-3).
export const reimbursementStatusEnum = z.enum([
  'pending',
  'sent',
  'approved',
  'rejected',
  'returned',
  'paid',
]);
export type ReimbursementStatus = z.infer<typeof reimbursementStatusEnum>;

export const docTaskStatusEnum = z.enum(['pending', 'done']);
export type DocTaskStatus = z.infer<typeof docTaskStatusEnum>;

export const docTaskReadyEnum = z.enum(['not_ready', 'ready']);
export type DocTaskReady = z.infer<typeof docTaskReadyEnum>;

export const jurisdictionEnum = z.enum(['RU', 'US']);
export type Jurisdiction = z.infer<typeof jurisdictionEnum>;

export const orgFormRuPerformerEnum = z.enum(['Самозанятый', 'ИП', 'ООО', 'ФЛ']);
export type OrgFormRuPerformer = z.infer<typeof orgFormRuPerformerEnum>;

export const orgFormUsPerformerEnum = z.enum(['LLC', 'Sole Proprietorship', 'INC', 'Other']);
export type OrgFormUsPerformer = z.infer<typeof orgFormUsPerformerEnum>;

export const orgFormRuContractorEnum = z.enum(['ИП', 'ООО']);
export type OrgFormRuContractor = z.infer<typeof orgFormRuContractorEnum>;

export const orgFormUsContractorEnum = z.enum(['LLC', 'INC', 'Other']);
export type OrgFormUsContractor = z.infer<typeof orgFormUsContractorEnum>;

export const rateTypeEnum = z.enum(['daily', 'hourly', 'monthly']);
export type RateType = z.infer<typeof rateTypeEnum>;

export const assignmentRateTypeEnum = z.enum(['monthly', 'hourly']);
export type AssignmentRateType = z.infer<typeof assignmentRateTypeEnum>;

export const eventTypeEnum = z.enum(['onboard', 'offboard', 'rate_change', 'note', 'access']);
export type EventType = z.infer<typeof eventTypeEnum>;

export const systemAccessEnum = z.enum(['Jira', 'Claude', 'Confluence', 'Zoom']);
export type SystemAccess = z.infer<typeof systemAccessEnum>;

export const reimbCategoryEnum = z.enum([
  'flight',
  'hotel',
  'food',
  'fuel',
  'equipment',
  'representation',
  'other',
]);
export type ReimbCategory = z.infer<typeof reimbCategoryEnum>;

export const chargeTargetEnum = z.enum(['project', 'company']);
export type ChargeTarget = z.infer<typeof chargeTargetEnum>;

// G-15: idempotency_keys.status
export const idempotencyStatusEnum = z.enum(['in_progress', 'completed']);
export type IdempotencyStatus = z.infer<typeof idempotencyStatusEnum>;

// G-16 / simplify C-1: notifications.email_status. `none` = in-app-only sentinel.
export const emailStatusEnum = z.enum(['none', 'pending', 'sent', 'failed']);
export type EmailStatus = z.infer<typeof emailStatusEnum>;

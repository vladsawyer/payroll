import { z } from 'zod';
import { paymentSplitStatusEnum, roleEnum } from './enums';
import { currencyCode, isoDate, money, monthKey } from './primitives';

/**
 * Payments feature schemas — epic payroll-b7w (F-16/F-17/F-18/F-21).
 *
 * The curator-editable PATCH (`monthlyEntryCuratorPatchSchema`) is DELIBERATELY
 * narrow: only `worked`/`adjustment`/`comment`. `payment_status` /
 * `deferred_to_month` are NEVER curator-PATCHable — those move through the
 * status (F-17) and defer (F-18) endpoints. The schema is `.strict()` so a
 * forbidden field FAILS rather than being silently stripped (load-bearing, 8uk #2).
 *
 * Money fields stay string-decimals (INV-41 money discipline) — numbers are
 * rejected.
 */

/** worked = numeric(10,2) as a string-decimal. */
const workedStr = z.string().regex(/^-?\d+(\.\d{1,2})?$/, 'must be a string decimal up to 2 dp');
/** adjustment = numeric(20,4) as a string-decimal. */
const adjustmentStr = z
  .string()
  .regex(/^-?\d+(\.\d{1,4})?$/, 'must be a string decimal up to 4 dp');

/** The 5-value payment_status enum (re-export shape for routes/web). */
export const paymentStatusValues = [
  'not_ready',
  'ready',
  'deferred',
  'payment_ready',
  'paid',
] as const;
export const paymentStatusSchema = z.enum(paymentStatusValues);
export type PaymentStatusValue = z.infer<typeof paymentStatusSchema>;

/**
 * 'YYYY-MM' → first-of-month 'YYYY-MM-01' (ED-008 / INV-27, the ASSIGNMENT
 * anchor). Never the YYYY-MM-15 member anchor.
 */
export function normalizeMonthToFirst(month: string): string {
  return `${month}-01`;
}

/* ---- F-16 (8uk) ---------------------------------------------------------- */

/** PATCH body — ONLY the three curator-editable fields. `.strict()` (8uk #2). */
export const monthlyEntryCuratorPatchSchema = z
  .object({
    worked: workedStr.optional(),
    adjustment: adjustmentStr.optional(),
    comment: z.string().nullable().optional(),
  })
  .strict();
export type MonthlyEntryCuratorPatch = z.infer<typeof monthlyEntryCuratorPatchSchema>;

/** GET /payments query — month (required), optional range/end_month. */
export const monthEntriesQuerySchema = z
  .object({
    month: monthKey.refine((m) => {
      const mm = Number(m.slice(5, 7));
      return mm >= 1 && mm <= 12;
    }, 'month must be 01–12'),
    range: z.boolean().optional(),
    end_month: monthKey.optional(),
  })
  .strict();
export type MonthEntriesQuery = z.infer<typeof monthEntriesQuerySchema>;

/** POST /payments body — explicit create from an assignment for a month. */
export const monthlyEntryCreateSchema = z
  .object({
    assignment_id: z.string().min(1),
    month: monthKey,
  })
  .strict();
export type MonthlyEntryCreate = z.infer<typeof monthlyEntryCreateSchema>;

/* ---- F-17 (eg8) ---------------------------------------------------------- */

/** PATCH /payments/:id/status body — { to }. Strict; from is server-resolved. */
export const statusChangeSchema = z.object({ to: paymentStatusSchema }).strict();
export type StatusChange = z.infer<typeof statusChangeSchema>;

/* ---- F-18 (3xp) ---------------------------------------------------------- */

/** POST /payments/:id/defer body — { deferred_to_month } (server-required). */
export const deferSchema = z.object({ deferred_to_month: monthKey }).strict();
export type Defer = z.infer<typeof deferSchema>;

/** One Reserve panel line (incoming or outgoing). Amounts at the source month. */
export const reserveLineSchema = z.object({
  entry_id: z.string(),
  developer: z.string(),
  project: z.string(),
  amount: z.string(),
  currency: z.string(),
  source_month: isoDate,
  target_month: isoDate,
});
export type ReserveLine = z.infer<typeof reserveLineSchema>;

export const reserveSchema = z.object({
  incoming: z.array(reserveLineSchema),
  outgoing: z.array(reserveLineSchema),
});
export type Reserve = z.infer<typeof reserveSchema>;

/* ---- F-19 (1uy) — PaymentSplits FD R/W ----------------------------------- */

/**
 * A positive money string-decimal (amount > 0). Reuses the `money` codec (4 dp,
 * string only — INV-41) and adds the `>0` rule the split create/edit needs.
 */
const positiveMoney = money.refine((v) => Number(v) > 0, 'amount must be > 0');

/**
 * POST /payments/:devId/splits body. `month` + `devId` come from path/query, so
 * they are DELIBERATELY absent from the body (`.strict()` rejects them). `amount`
 * is a positive string-decimal; `payDate` is a nullable ISO date.
 */
export const splitCreateSchema = z
  .object({
    contractorId: z.string().min(1),
    performerId: z.string().min(1),
    amount: positiveMoney,
    currency: currencyCode,
    payDate: isoDate.nullable().optional(),
  })
  .strict();
export type SplitCreate = z.infer<typeof splitCreateSchema>;

/**
 * PATCH /payments/splits/:splitId body. A field edit (amount/currency/payDate)
 * and a status transition (status + compound-guard `expectedFrom`/`version`) may
 * share one handler. `status` uses the 4-value `paymentSplitStatusEnum` —
 * `deferred` is absent, so `{status:'deferred'}` fails Zod with 422 BEFORE any
 * DB write (S7 / INV-17).
 */
export const splitUpdateSchema = z
  .object({
    amount: positiveMoney.optional(),
    currency: currencyCode.optional(),
    payDate: isoDate.nullable().optional(),
    status: paymentSplitStatusEnum.optional(),
    expectedFrom: paymentSplitStatusEnum.optional(),
    version: z.number().int().nonnegative().optional(),
  })
  .strict();
export type SplitUpdate = z.infer<typeof splitUpdateSchema>;

/** GET/POST/DELETE /payments/:devId/splits query — { month: YYYY-MM }. */
export const splitsQuerySchema = z.object({ month: monthKey }).strict();
export type SplitsQuery = z.infer<typeof splitsQuerySchema>;

/* ---- F-21 (2l5) ---------------------------------------------------------- */

export const allowedTransitionSchema = z.object({
  to: paymentStatusSchema,
  actor: roleEnum,
  disabled: z.boolean(),
  disabledHint: z.string().nullable(),
});
export type AllowedTransition = z.infer<typeof allowedTransitionSchema>;

export const entryGuardsSchema = z.object({
  is_rates_ready: z.object({ ready: z.boolean(), missing: z.array(z.string()) }),
  blocked_reason: z.string().nullable(),
  entry_edit_locked: z.boolean(),
  locked_for_reset: z.boolean(),
  allowed_transitions: z.array(allowedTransitionSchema),
});
export type EntryGuards = z.infer<typeof entryGuardsSchema>;

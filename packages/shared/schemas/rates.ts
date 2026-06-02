import { z } from 'zod';
import { fx } from '../primitives';

/**
 * Rates feature contracts (payroll-4r8 / F-29). Money/FX/spread are string
 * decimals (INV-41); the month param is a CALENDAR-VALID 'YYYY-MM' (unlike the
 * lax `monthKey` primitive, this rejects '2026-13'/'2026-00' per ED-008).
 *
 * Re-exported via packages/shared/index.ts → consumed by the API routes (which
 * mirror these in app-local zod v4) and the web client.
 */

/** 'YYYY-MM' with a calendar-valid 01–12 month. Rejects '2026-6'/'2026-13'/'2026-06-01'. */
export const monthParamSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, {
  message: 'месяц должен быть в формате YYYY-MM',
});

/** A percent spread (numeric(8,4)) constrained to the closed range [0, 100]. */
const spreadPercent = z
  .string()
  .regex(/^\d+(\.\d{1,4})?$/, 'спред 0–100')
  .refine(
    (s) => {
      const n = Number(s);
      return Number.isFinite(n) && n >= 0 && n <= 100;
    },
    { message: 'спред 0–100' }
  );

/** smallint nominal — a positive integer (the per-unit divisor; never ≤ 0). */
const nominalInt = z.number().int().positive();

/**
 * FD edit of a rate_currencies row (PATCH). All keys optional so a single field
 * can be patched; `rate` is FX (6 dp), `buy`/`sell` are [0,100] percent.
 */
export const rateCurrencyUpdateSchema = z
  .object({
    rate: fx,
    nominal: nominalInt,
    buy: spreadPercent,
    sell: spreadPercent,
  })
  .partial()
  .strict();

/** Activate a currency for a month. Body is just the 3-upper-letter code. */
export const activateCurrencySchema = z
  .object({
    currency_code: z.string().regex(/^[A-Z]{3}$/, 'must be a 3-letter uppercase currency code'),
  })
  .strict();

/** PATCH the rates row. `work_days` is 0..31 (0 = the lazy "unset" sentinel). */
export const ratesPatchSchema = z
  .object({
    work_days: z.number().int().min(0).max(31),
  })
  .strict();

export type MonthParam = z.infer<typeof monthParamSchema>;
export type RateCurrencyUpdateInput = z.infer<typeof rateCurrencyUpdateSchema>;
export type ActivateCurrencyInput = z.infer<typeof activateCurrencySchema>;
export type RatesPatchInput = z.infer<typeof ratesPatchSchema>;

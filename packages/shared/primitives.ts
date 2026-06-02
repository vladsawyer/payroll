import { z } from 'zod';

/**
 * Wire-contract value codecs shared by every entity schema.
 *
 * Monetary/FX values are ALWAYS string decimals, never JS `number`
 * (G-19 / INV-30/31) — float coercion would lose precision and break the
 * numeric(20,4)/(20,6)/(8,4) DB columns. Dates are ISO strings, never `Date`.
 */

// numeric(20,4) — up to 4 decimal places. The flagship money codec.
export const money = z.string().regex(/^-?\d+(\.\d{1,4})?$/, 'must be a string decimal up to 4 dp');

// numeric(20,6) — FX rates, up to 6 decimal places.
export const fx = z.string().regex(/^-?\d+(\.\d{1,6})?$/, 'must be a string decimal up to 6 dp');

// numeric(8,4) — buy/sell spreads, up to 4 decimal places.
export const spread = z
  .string()
  .regex(/^-?\d+(\.\d{1,4})?$/, 'must be a string decimal up to 4 dp');

// timestamptz (UTC). e.g. '2026-06-02T00:00:00.000Z'. Rejects bare dates.
export const isoDateTime = z.string().datetime();

// Drizzle `date` columns (reg_date, contract_date, month, …). 'YYYY-MM-DD'.
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be an ISO calendar date (YYYY-MM-DD)');

// Month key 'YYYY-MM'. Regex-level only; no calendar validity (e.g. '2026-13' passes).
export const monthKey = z.string().regex(/^\d{4}-\d{2}$/, 'must be a month key (YYYY-MM)');

// text UUID PK — any non-empty string (no format enforcement per plan).
export const id = z.string().min(1);

// ISO-4217-style 3-letter currency code (e.g. 'USD', 'RUB'). Exactly 3 chars;
// the DB column is varchar(3). Used by clients/roles/members request inputs.
export const currencyCode = z.string().regex(/^[A-Za-z]{3}$/, 'must be a 3-letter currency code');

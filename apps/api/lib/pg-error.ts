/**
 * Postgres SQLSTATE extraction + mapping helpers.
 *
 * The bun-sql driver puts the generic 'ERR_POSTGRES_SERVER_ERROR' on `.code`
 * and the real 5-char SQLSTATE on `.errno`; node-pg puts the SQLSTATE on
 * `.code`. `pgCode` normalises across both so service-layer catches can map a
 * raw constraint violation to a typed 422 instead of leaking a 500.
 */

/** Common SQLSTATEs the directory services map to a friendly 422. */
export const PG_UNIQUE_VIOLATION = '23505';
export const PG_CHECK_VIOLATION = '23514';
export const PG_FK_VIOLATION = '23503';

const isSqlState = (v: unknown): v is string => typeof v === 'string' && /^[0-9A-Z]{5}$/.test(v);

/** Return the 5-char Postgres SQLSTATE of a thrown error, or undefined. */
// biome-ignore lint/suspicious/noExplicitAny: error shape varies by driver
export function pgCode(err: any): string | undefined {
  for (const v of [err?.errno, err?.code, err?.cause?.code, err?.cause?.errno]) {
    if (isSqlState(v)) return v;
  }
  return undefined;
}

/** Does the error carry the given SQLSTATE? */
// biome-ignore lint/suspicious/noExplicitAny: error shape varies by driver
export function isPgError(err: any, sqlState: string): boolean {
  return pgCode(err) === sqlState;
}

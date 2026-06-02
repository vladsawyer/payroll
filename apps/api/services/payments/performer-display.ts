/**
 * payroll-2pp / M1 — the single coalesce for a performer's DISPLAY name in
 * payment list views (payout summary, splits). A performer is one block (RU XOR
 * US, G-07): the RU block names it via `full_name`, the US block via
 * `us_full_name` (individual) or `org_name` (org). Mirror the directory's order
 * (`apps/web/.../performers.tsx`: full_name → us_full_name) and extend it with
 * `org_name` for US orgs, so a US-jurisdiction performer never renders blank.
 *
 * Returns null only when ALL three are empty, so callers keep the graceful "—"
 * fallback. NEVER inline this coalesce — both list queries call it so labels are
 * identical everywhere.
 */
export interface DisplayablePerformer {
  fullName?: string | null;
  usFullName?: string | null;
  orgName?: string | null;
}

export function displayPerformer(p: DisplayablePerformer): string | null {
  // `||` (not `??`) so an empty string also falls through, matching the
  // directory's `full_name || us_full_name || '—'`.
  return p.fullName || p.usFullName || p.orgName || null;
}

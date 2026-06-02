import { type SQL, eq } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { UserRole } from './rbac';

/**
 * Participant-curator service-layer auto-scoping (rbac §2.5, question G-01).
 *
 * `requireRole` gates *module* access (who can hit a route at all); these
 * helpers gate *row* visibility within an allowed module. They are orthogonal
 * and both apply to curator-owned routes.
 */

/** The minimal user shape these helpers read (shared with `requireRole`). */
type ScopeUser = { id: string; role: UserRole };

/**
 * Tables that are auto-scoped to the current curator. Every read/update/delete
 * over these passes its `curator_user_id` column through `curatorScope`.
 * (These ship in the schema epic; the helper is column-agnostic so it can be
 * authored/tested ahead of the concrete tables.)
 */
export const CURATOR_SCOPED_TABLES = [
  'monthly_entries',
  'doc_tasks',
  'reimbursements',
] as const;

/**
 * Shared modules: visible/editable to ALL curators (G-01). These must NEVER
 * call `curatorScope`. Note: rbac §2.3 mentions scoping `assignments` by
 * `projects.curator_user_id`, but the authoritative answer (G-01) OVERRIDES
 * that — assignments are shared.
 */
export const CURATOR_SHARED_TABLES = [
  'assignments',
  'clients',
  'projects',
  'project_team_members',
  'timesheet_entries',
] as const;

export type CuratorScopedTable = (typeof CURATOR_SCOPED_TABLES)[number];
export type CuratorSharedTable = (typeof CURATOR_SHARED_TABLES)[number];

/**
 * Returns a Drizzle predicate restricting rows to the current curator, or
 * `undefined` (a no-op) for fd/docrole.
 *
 *   curator         → eq(column, user.id)
 *   fd | docrole    → undefined
 *
 * Callers compose it into `and(...)`: Drizzle's `and()` ignores `undefined`,
 * so the same call site is correct for curator (scoped) and fd/docrole
 * (unscoped) without per-query branching. Pure and side-effect-free.
 *
 * Usage (in an owning epic):
 *   const where = and(eq(t.month, m), curatorScope(user, t.curatorUserId));
 *   db.select().from(t).where(where);
 */
export function curatorScope(
  user: ScopeUser,
  curatorUserIdColumn: PgColumn
): SQL | undefined {
  if (user.role === 'curator') {
    return eq(curatorUserIdColumn, user.id);
  }
  return undefined;
}

/**
 * Write-path defense in depth (INV-50). A `WHERE` predicate only scopes
 * reads/updates/deletes; for mutations by id, re-check ownership so Curator A
 * cannot mutate Curator B's row:
 *
 *   curator + row.curatorUserId === user.id → true
 *   curator + mismatch                      → false  (caller → 403/404)
 *   fd | docrole                            → true   (unscoped on writes)
 *
 * Owning epics should still stamp `curator_user_id` from
 * `project_team_members.curator_user_id` on insert (not blindly from the
 * caller), then guard updates/deletes with this check (or the equivalent
 * read-then-scope-on-write pattern).
 */
export function assertCuratorOwns(
  user: ScopeUser,
  row: { curatorUserId: string }
): boolean {
  if (user.role !== 'curator') {
    return true;
  }
  return row.curatorUserId === user.id;
}

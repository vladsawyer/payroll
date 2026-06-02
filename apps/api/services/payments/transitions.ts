import { ValidationError } from '../../lib/errors';
import type { UserRole } from '../../lib/rbac';

/**
 * The G-19.A ENTRY transition matrix (E1–E12), encoded as DATA — the single
 * source of truth shared by `changeEntryStatus` (eg8), `deferEntry` (3xp) and
 * `getEntryGuards`'s `allowed_transitions` (2l5). Transcribes decisions.md
 * §G-19.A verbatim. Any (from,to,actor) pair NOT in this table is an invalid
 * transition → 422 (covers the §G-19.A holes + INV-15 "ФД never out of
 * not_ready" + "paid has no curator move").
 */

export type TransitionActor = Extract<UserRole, 'curator' | 'fd'>;
export type EntryStatus = 'not_ready' | 'ready' | 'deferred' | 'payment_ready' | 'paid';
export type TransitionGuard = 'rates' | 'blocked_reason' | 'defer';
export type TransitionSideEffect = 'clear_defer' | 'reset_doc_tasks' | 'create_doc_task';

export type EntryTransition = {
  /** Reference id (E1..E12) for traceability against §G-19.A. */
  e: string;
  from: EntryStatus;
  to: EntryStatus;
  actor: TransitionActor;
  /** Precondition guard checked BEFORE the compound-guard, same txn. */
  guard?: TransitionGuard;
  /** Service-layer side effect (no FK) applied in the same write/txn. */
  sideEffect?: TransitionSideEffect;
};

export const ENTRY_TRANSITIONS: readonly EntryTransition[] = [
  { e: 'E1', from: 'not_ready', to: 'ready', actor: 'curator', guard: 'rates' },
  { e: 'E2', from: 'ready', to: 'not_ready', actor: 'curator' },
  { e: 'E3', from: 'not_ready', to: 'deferred', actor: 'curator', guard: 'defer' },
  { e: 'E4', from: 'ready', to: 'deferred', actor: 'curator', guard: 'defer' },
  { e: 'E5', from: 'deferred', to: 'not_ready', actor: 'curator', sideEffect: 'clear_defer' },
  { e: 'E6', from: 'ready', to: 'payment_ready', actor: 'fd', guard: 'blocked_reason' },
  { e: 'E7', from: 'ready', to: 'deferred', actor: 'fd', guard: 'defer' },
  { e: 'E8', from: 'deferred', to: 'ready', actor: 'fd' },
  { e: 'E9', from: 'deferred', to: 'payment_ready', actor: 'fd', guard: 'blocked_reason' },
  { e: 'E10', from: 'payment_ready', to: 'ready', actor: 'fd' },
  {
    e: 'E11',
    from: 'payment_ready',
    to: 'paid',
    actor: 'fd',
    guard: 'blocked_reason',
    // F-27 (payroll-icw): auto-create the closing-docs task for a paid RUB
    // payout, atomically with the paid write (same txn).
    sideEffect: 'create_doc_task',
  },
  { e: 'E12', from: 'paid', to: 'payment_ready', actor: 'fd', sideEffect: 'reset_doc_tasks' },
] as const;

export const invalidTransitionMessage = 'Недопустимый переход статуса';

/**
 * Resolve the matrix row for `(from, to, actor)` or throw `ValidationError` 422.
 * Enforces the actor partition: a curator asking for an FD-only target gets a
 * 422 "invalid transition" (NOT an RBAC 403 — the matrix, not the route, owns
 * actor enforcement).
 */
export function lookupTransition(from: string, to: string, actor: string): EntryTransition {
  const row = ENTRY_TRANSITIONS.find((t) => t.from === from && t.to === to && t.actor === actor);
  if (!row) {
    throw new ValidationError(invalidTransitionMessage);
  }
  return row;
}

/** The transitions a curator may perform (E1–E5). */
export function curatorTransitions(): EntryTransition[] {
  return ENTRY_TRANSITIONS.filter((t) => t.actor === 'curator');
}

/** The transitions FD may perform (E6–E12). */
export function fdTransitions(): EntryTransition[] {
  return ENTRY_TRANSITIONS.filter((t) => t.actor === 'fd');
}

/** All transitions out of `from` for a given `actor` (drives allowed_transitions). */
export function transitionsFrom(from: string, actor: string): EntryTransition[] {
  return ENTRY_TRANSITIONS.filter((t) => t.from === from && t.actor === actor);
}

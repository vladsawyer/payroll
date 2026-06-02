# Code review — epic payroll-b7w (payments: entry workflow)

Reviewer: code-reviewer (review-b7w). Baseline `d0bbb0c9`.
Scope reviewed: `apps/api/routes/payments/`, `apps/api/services/payments/`,
`apps/api/lib/{guards,tx}.ts`, `packages/shared/payments.ts`, wiring in
`apps/api/app.ts` + `packages/shared/index.ts`.

Verdict: **PASS**. Severity counts — Critical 0 / High 0 / Medium 0 / Low 3.

## Correctness verification against the Oracle (§G-19 + invariants)

All high-risk requirements verified and correct:

- **E1–E12 matrix (§G-19.A)** — `transitions.ts ENTRY_TRANSITIONS` transcribes the
  matrix verbatim: curator E1–E5 (not_ready↔ready, →deferred E3/E4, deferred→not_ready
  E5); FD E6–E12 (ready→{payment_ready,deferred}, deferred→{ready,payment_ready},
  payment_ready→{ready,paid}, paid→payment_ready). `lookupTransition` filters by
  `(from,to,actor)`; any hole → 422 `ValidationError`. Actor partition correct: FD has
  no transition out of `not_ready` (INV-15); `paid` has no curator move. Route-level
  F33 proves curator→FD-target = 422 (matrix owns actor), not 403.
- **Compound-guard (INV-14)** — `lib/guards.ts compoundGuardUpdate` is a single-statement
  `UPDATE … SET status=$new, version=version+1 WHERE id=$id AND status=$from AND
  version=$ver RETURNING *`; 0 rows → re-read in the same handle → `ConflictError` (409)
  or `NotFoundError`. Used by changeStatus, defer, undefer. Tests E30/E31/E32 confirm
  409-on-stale and guard-before-compound-guard precedence.
- **Two distinct predicates (lib/tx.ts)** — `hasReadyOrPaidSplit` (G-d, status ∈
  {payment_ready,paid}) vs `anySplitExists` (G-e, any split) are kept separate and used
  correctly: edit-lock (`entries.entryEditLocked`) uses `anySplitExists`; defer-guard +
  `locked_for_reset` use `hasReadyOrPaidSplit`. Not conflated. Tests B8 (defer not
  blocked by not_ready split) and B5–B8 (edit-lock locks on any split) prove the split.
- **Edit-lock (G-e/INV-24)** — editable iff `status ∉ {payment_ready,paid}` AND no split
  exists; FACT-018 "any split locks" branch present and tested (B7).
- **Defer (3xp)** — `deferEntry` wraps the G-d re-check + compound-guard inside
  `withMonthDevLock` (FOR UPDATE on (month,dev_id), deterministic lock order entries→
  splits, INV-33). Record stays in source month; only `deferred_to_month` set.
  `undeferEntry` (E5) clears `deferred_to_month`. E12 paid→payment_ready resets the
  linked `doc_tasks → pending` scoped to (month,curator,dev) in the same txn (INV-26);
  D28 proves other dev/month rows untouched.
- **is_rates_ready (G-a/INV-23)** — workDays>0 AND every non-RUB currency in
  (rate_currency,payout_currency) has rate>0; returns {ready,missing}. No-rates-row →
  not ready. RUB-only needs no currency rows. Tests B9–B12.
- **get_blocked_reason (G-b/INV-25)** — contractor→performer→EDO precedence; EDO branch
  fires only when performer.edo_enabled. Tests C13–C17 (incl. edo_enabled=false → null).
- **Curator scoping (G-01/INV-50)** — list filtered by curator_user_id; dev_id
  denormalized (G-10); INV-2 duplicate → 422; route ownership → 404 on foreign.
  `createEntry`/`ensureMonthSeeded` route curator_user_id from project_team_members
  (INV-50), not the caller.
- **«Ставка» = getEffectiveAssignmentRate** at YYYY-MM-01 (INV-27), NOT the member
  resolver — `payout.computeEntryPayout` calls `getEffectiveAssignmentRate` only;
  FACT-020 trap avoided. The two resolvers are kept distinct (INV-29) in effective-rate.ts.

## Tests
`bun test apps/api` → 563 pass / 0 fail. Payments slice → 137 pass.
`bun run type-check` → all 5 packages clean. No `any` leaks in new code (the one
`noExplicitAny` in lib/guards.ts is the documented driver-agnostic Drizzle handle idiom).

## Low (non-blocking)

- **L1 — TOCTOU test C11 (defer.test.ts:219)** asserts only `expect(true).toBe(true)`;
  it acknowledges it cannot deterministically interleave with a single connection. The
  *implementation* (FOR UPDATE in withMonthDevLock) is correct and the re-check logic is
  sound, but the test gives no real race coverage. Consider a 2-connection interleave in
  a follow-up. Test-quality only.
- **L2 — N+1 in listEntries / getReserve** (entries.ts:346, reserve.ts:106): per-row
  `computeEntryPayout` + `entryEditLocked` each issue several queries in a loop. Bounded
  by a single curator's assignment count (small), so acceptable for now; batch if a
  curator's monthly row count grows.
- **L3 — ensureMonthSeeded per-seed insert loop** (entries.ts:182) issues one INSERT per
  seed inside the txn. Idempotent and atomic; a multi-VALUES insert would be tidier but
  is not required.

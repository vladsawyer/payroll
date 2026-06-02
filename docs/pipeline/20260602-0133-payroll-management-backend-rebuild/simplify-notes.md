# Simplify-fixer notes — applied C/H findings

Role: `simplify-fixer`. Single pass over the `/simplify` findings in `simplify-findings.md`.
Applied **all CRITICAL + HIGH** findings (1 C + 4 H). Recorded MEDIUM/LOW as intentionally
left (some were incidentally resolved by the C/H edits — noted below). The judge gate (phase 9)
reads this file.

Dependency-edge direction convention (verified against `bd dep add`): an edge "X blocks Y"
means **Y depends on / is blocked by X — X lands first**. In `bd_wrap.py dep --from A --to B --type blocks`,
A depends on B (B lands first). All edits applied via `bd_wrap.py set-body` / `dep` / `dep remove`.
`bd dep cycles` → no cycles after all edits.

---

## CRITICAL — applied

### C-1 — `notifications.email_status` enum contradictory + double-owned → canonicalized on payroll-52k's 4-value enum
**Issues:** `payroll-52k` (now SOLE owner), `payroll-5bn` (now verify-only), `payroll-9uc` (base table).

- **Canonical enum:** `pgEnum('email_status', ['none','pending','sent','failed'])`, column NOT NULL
  DEFAULT `'none'` — payroll-52k's definition (it already had this). The `'none'` value is
  load-bearing: in-app-only notifications must never be polled by the email worker; a 3-value
  enum would force every row to look email-eligible.
- **payroll-52k** (`set-body`): added an explicit "THIS STORY IS THE SINGLE OWNER of the
  email-tracking columns + the `email_status` enum + the partial pending index" statement to plan
  item 3; replaced the "Coordinate with payroll-9uc: if already authored… if not yet landed…"
  hedge with a firm sequencing statement (9uc authors base table first, 52k extends; enforced by
  a `blocks` edge); noted payroll-5bn is verify-only.
- **payroll-5bn** (`set-body`): fully repurposed from a second column-author (with a *conflicting*
  3-value enum `['pending','failed','sent']` default `'pending'`) to a **verification-only** story.
  Its tests now assert the canonical 4-value enum `['none','pending','sent','failed']` default
  `'none'` and "exactly one definition / no duplicate columns." It no longer authors the columns.
- **Single owner declared:** payroll-52k owns the schema columns + enum + partial index + migration.
- **Deps:**
  - `9uc blocks 52k` (added) — base `notifications` table lands before the email-column migration.
  - `52k blocks 5bn` (added; upgraded the pre-existing `5bn → 52k discovered-from` to `blocks` via
    `dep remove` + re-add) — the verify story runs after the owner lands.

---

## HIGH — applied

### H-1 — Web vitest runner double-owned (payroll-2s0 + payroll-dcf) → payroll-2s0 is sole owner
**Issues:** `payroll-2s0` (sole owner), `payroll-dcf` (consumer).

- **payroll-2s0** (`set-body`): added a "SOLE OWNER of the apps/web vitest runner" statement
  (config + `"test": "vitest run"` + jsdom + RTL deps + `@` alias). Notes downstream stories
  (dcf, cjl, 7mk, d9w) are blocked behind it and run under it. (The separate `packages/shared`
  bun-test runner stays owned by payroll-huj — untouched.)
- **payroll-dcf** (`set-body`): stripped the "this story also lands the vitest config +
  `"test": "vitest run"` script as part of going GREEN" language from its TDD section. Its scope is
  now strictly the `@tanstack/react-table` dep + the `DataTable` wrapper + a smoke test that RUNS
  under 2s0's runner. Added a "vitest runner setup is out of scope (owned by payroll-2s0)" scope guard.
- **Deps:** `2s0 blocks dcf` (added), `2s0 blocks cjl` (added).

### H-2 — Shared web scaffolding unowned (`lib/api.ts`/`apiFetch`, `<Toaster/>`, `QueryClientProvider`) → payroll-cjl is sole owner
**Issues:** `payroll-cjl` (owner) + consumers `payroll-icw`, `payroll-qfe`, `payroll-c85`,
`payroll-7lo`, `payroll-cd8`.

- **payroll-cjl** (`set-body`): added a **Phase 0 — Shared web scaffolding (SINGLE OWNER)** block
  designating it the sole author of: the single `<Toaster richColors />` mount in `__root.tsx`;
  the single `QueryClientProvider` in `main.tsx`; and `apps/web/src/lib/api.ts`. **Converged the
  helper name on `apiFetch`** (the v80 name) with thin `api.get/patch/post` wrappers — resolving
  the `icw`'s `api.get/...` vs v80's `apiFetch` naming split. Added the three files to cjl's Files
  list.
- **Consumers updated to CONSUME (not create) — each says "provided by payroll-cjl (Phase 0)":**
  - **payroll-icw**: rewrote the "Mount `<Toaster/>`" + "Tiny fetch helper" pre-reqs into
    "consume from payroll-cjl"; moved `lib/api.ts`/`<Toaster/>` from its "Add" inventory to "Reuse."
  - **payroll-qfe**: plan item 6 + Files + Adjacent-impact now reuse cjl's `apiFetch` and
    `QueryClientProvider`; repointed the `QueryClientProvider` ownership note from payroll-0tg to
    cjl Phase 0. (Its sonner-Toaster notes already said "shell-owned, do not mount a second" — kept.)
  - **payroll-c85**: plan item 4 + Files + Adjacent-impact now reuse cjl's `apiFetch`/provider;
    superseded the prior implicit `lib/api.ts`-via-qfe dependency (this also resolves **M-3**).
  - **payroll-7lo**: Phase 0 `<Toaster/>` bullet and the `apiFetch` fetch-helper bullet rewritten
    to consume cjl's; per-feature `features/clients/api.ts` now built on the shared `apiFetch`;
    Files + component-inventory updated. (7lo still owns its v80-specific components: `PageHeader`,
    `EmptyState`, `DataTableSkeleton`, `lib/format.ts`, header nav.)
  - **payroll-cd8**: the two "mount `Toaster` in root" notes rewritten to reuse cjl's Toaster; its
    server calls noted to go through the shared `apiFetch`.
- **Deps:** `cjl blocks icw`, `cjl blocks qfe`, `cjl blocks c85`, `cjl blocks 7lo` (added — these
  truly need the api helper/role fix first). `cjl related cd8` (added — the timesheet grid's hard
  dependency is its own data, not the shell; the Toaster/apiFetch are foundational but not a build
  gate for the grid logic, so a `related` link is the right strength per the finding's "use judgment").
- **Stories the finding listed that did NOT need editing:** `payroll-eg8` and `payroll-3xp`
  (and `payroll-cd8`'s grep noise) — on inspection their only "Toaster/api/If-Match" matches were
  `If-Match`/`rates`-related, NOT shared-scaffolding self-create claims. eg8/3xp left unchanged.

### H-3 — Stale multi-role assumption in payroll-icw → rewritten to single-role (G-06)
**Issue:** `payroll-icw`.

- **payroll-icw** (`set-body`): rewrote the Design "Role gate" pre-req from
  `user.roles: string[]` / `const roles = session?.user.roles ?? []` / `isCurator`/`isDocRole`/`isFd`
  / "a user with multiple roles sees both panels stacked" to the **single-role G-06 model**: read
  the single `role` via `getRole(session)` (the helper authored by payroll-cjl); `role==='curator'`
  → CuratorPanel, `role==='docrole'||'fd'` → AuditPanel; exactly one panel, never stacked. Fixed the
  render-order line accordingly. Fixed the auth-client reference from `(useSession, roles)` →
  `(useSession, getRole — single role, NOT roles[])`. Fixed a test-fixture note that injected a
  `roles[]` array on the session to inject a single `role`.
- **Dep:** `cjl blocks icw` (added; shared with H-2) — the auth-client `roles:string[]`→`role:string`
  fix + `getRole` helper land in cjl first. (The fix is otherwise well-coordinated across
  cjl/3qa/drh, which untouched correctly say "do it once.")

### H-4 — payroll-2pp needs payroll-dcf (react-table) but no blocking edge → added
**Issues:** `payroll-2pp`, `payroll-dcf`.

- **payroll-2pp** (`set-body`): strengthened the Adjacent-impact note to state `@tanstack/react-table`
  + the `data-table.tsx` wrapper are owned by payroll-dcf (hard dependency, dcf lands first); fixed
  the Files line that said "`apps/web/package.json` — add `@tanstack/react-table`" to "added by
  payroll-dcf (REUSE, do NOT add here)."
- **Dep:** `dcf blocks 2pp` (added) — upgrades the prior `dcf discovered-from 2pp`-only link so a
  scheduler can't start 2pp before its table dependency lands.

---

## MEDIUM — incidentally resolved or intentionally left for the judge

- **M-1** (`payroll-5bn` extends `notifications` with no dep on author `payroll-9uc`) —
  **RESOLVED as a side effect of C-1.** After collapsing the email-column scope into payroll-52k,
  the base-table ordering is enforced by the new `9uc blocks 52k` edge (52k now owns the columns),
  and `52k blocks 5bn` chains the verify story behind both. 5bn no longer extends the table itself.
- **M-2** (v80 scaffolding `payroll-7lo` reused by ≥6 stories with no `blocks` edges to
  `payroll-ymx`/`payroll-dfn`/etc.) — **LEFT (medium).** Partially addressed: the `apiFetch`/`Toaster`
  ownership conflict it flagged was resolved by H-2 (7lo now consumes cjl's, doesn't re-create).
  The remaining piece — wiring `7lo blocks ymx`, `7lo blocks dfn`, and other named v80 reusers for
  the `PageHeader`/`EmptyState`/`DataTableSkeleton`/`format.ts` it still owns — was NOT applied: it's
  a medium scheduling-correctness nicety, the consumers' bodies already say "reuses v80 scaffolding
  from payroll-7lo," and adding the full fan-out of edges is beyond the C/H single-pass scope.
  Flagged for the judge.
- **M-3** (`payroll-c85` `lib/api.ts` dep implicit, riding on the notifications dep) —
  **RESOLVED as part of H-2.** c85 now depends on payroll-cjl for the api scaffolding (`cjl blocks c85`)
  and its "or create here" language is gone. The `qfe blocks c85` edge is retained (justified by the
  notification *data* the dashboard's EDO-pending aggregate reads, not the api client).

## LOW — intentionally left (cosmetic, no code/test impact)

- **L-1** (`features.md` prose still says "30 PII columns / 12 US"; authoritative is 31 / 13 US) —
  **LEFT.** Pure upstream doc hygiene. The load-bearing stories (`payroll-qas` schema,
  `payroll-9v6` serialization) already carry the "G-07 CARDINALITY (authoritative)" 30→31 / 12→13
  correction and assert `length === 31`, so the contradiction is neutralized where it matters. Editing
  `features.md` summary prose is out of scope for backlog C/H fixes (no issue body affected).
- **L-2** (three stories carry "notifications ownership coordination" prose for one decision) —
  **PARTIALLY pruned.** C-1 already firmed up `payroll-5bn`'s "Resolution (decide one)" into a settled
  single-owner decision and `payroll-52k`'s coordination note into a firm ownership statement. The
  remaining `payroll-9uc` "CONFIRM ownership / coordinate to avoid two definitions" note for
  `notifications` was LEFT as-is (it's accurate — 9uc owns the base table, 52k owns the email columns)
  and is harmless; fully de-duplicating the prose across all three is a low-value cleanup left for the judge.

---

## Confirmed-clean items (from findings) — untouched
No non-goal leakage; `idempotency_keys` single clean owner (`payroll-3hm`); `packages/shared`
bun-test runner (`payroll-huj`) correctly separate from the apps/web vitest runner; foundation
service conventions (`payroll-ko7` epic) appropriately scoped; the `auth-client.tsx`
`roles:string[]`→`role` fix well-coordinated across cjl/3qa/drh (only icw was the outlier — fixed in H-3).

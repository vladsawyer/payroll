# Simplify findings — payroll backend rebuild backlog

Lens: `/simplify` (reuse, simplification, de-complication, altitude) applied to the **planned** backlog (16 epics + 53 stories) before any code is written. Quality/coherence only — NOT a bug hunt.

Reviewed: `features.md` (incl. "Out of scope" non-goals), `plan-bundle.md`, and `bd show` for the contested issues.

**Headline:** The backlog is mostly clean and well-coordinated — the foundation epics are tightly scoped, dependency edges are largely correct, the performer 30→31 PII slip is already caught and corrected in the load-bearing stories, and there is **no non-goal leakage** (no Redis/Celery/WebSocket/SSE/S3/multi-tenant/PII-encryption work planned; every mention is in "no X / instead of X / phase-2" framing). The real issues cluster in two places: (1) the `notifications.email_status` schema is defined twice with **conflicting enums**, and (2) the shared web scaffolding (`lib/api.ts`/`apiFetch`, `<Toaster/>` mount, web vitest runner, `QueryClientProvider`) has **no single owner** — 4-5 stories each hedge "create it here if it doesn't exist yet."

---

## CRITICAL

### C-1 — `notifications.email_status` enum is contradictory across two stories (and double-owned)
- **Issues:** `payroll-5bn`, `payroll-52k` (table author: `payroll-9uc`).
- **Problem:** Both stories add the email-tracking columns to `notifications`, with **incompatible enum definitions**:
  - `payroll-5bn`: `email_status` = `['pending','failed','sent']` (3 values), `NOT NULL DEFAULT 'pending'`.
  - `payroll-52k`: `email_status` = `['none','pending','sent','failed']` (4 values), `NOT NULL DEFAULT 'none'` (where `'none'` = in-app-only notification).
  Whoever lands second either fails with a duplicate-column/enum migration or silently overwrites the other's contract. `payroll-5bn` itself flags this ("Resolution (decide one)") but **does not pick a winner**, so the contradiction is left live.
- **Fix:** Pick one owner and one enum. Recommend **`payroll-52k`'s 4-value `['none','pending','sent','failed']` default `'none'`** — the `'none'` value is load-bearing (most notification rows are in-app-only and must never be polled by the email worker; a 3-value enum forces every row to look email-eligible). Then: delete the email-column scope from `payroll-5bn` (or repurpose it to "verify the columns exist" only), and have `payroll-52k` own the column + enum definition. Update `payroll-5bn`'s test list (it currently asserts the 3-value set).

---

## HIGH

### H-1 — Web vitest test runner set up by two independent stories, no coordinating dep
- **Issues:** `payroll-2s0` (vitest in apps/web), `payroll-dcf` (react-table), plus consumer `payroll-cjl`.
- **Problem:** `payroll-2s0`'s entire scope is "Add vitest test runner to apps/web." `payroll-dcf` says verbatim: *"the web app has no test runner yet, so this story also lands the vitest config + `"test": "vitest run"` script as part of going GREEN."* So **both stories independently install/configure vitest in `apps/web`** — duplicated work, race to land first, divergent config risk. There is no `blocks`/`related` edge between them (2s0 is `discovered-from payroll-7mk`; dcf is `discovered-from payroll-2pp`). `payroll-cjl` further depends on "RTL + jsdom from payroll-2s0" implicitly.
- **Fix:** Make **`payroll-2s0` the sole owner** of the apps/web vitest runner (config + `test` script + jsdom + RTL deps). Strip the runner-setup language from `payroll-dcf` (it only adds `@tanstack/react-table` + the `DataTable` wrapper + its smoke test). Add `payroll-2s0 blocks payroll-dcf` and `payroll-2s0 blocks payroll-cjl`. (Note: `payroll-huj` already cleanly owns the *separate* `packages/shared` bun-test runner — leave it.)

### H-2 — `lib/api.ts` / `apiFetch` + `<Toaster/>` mount + `QueryClientProvider` have no single owner
- **Issues:** `payroll-icw`, `payroll-qfe`, `payroll-7lo`, `payroll-c85` (dashboard), plus `payroll-cd8`, `payroll-eg8`/`payroll-3xp` (Toaster).
- **Problem:** The shared web client primitives are claimed conditionally by several stories with "create it here if it doesn't exist yet" hedging instead of one designated owner:
  - **`lib/api.ts` / `apiFetch`:** `payroll-icw` ("there is no central client today… Centralize… `lib/api.ts`"), `payroll-qfe` ("Add a minimal typed fetch wrapper `apps/web/src/lib/api.ts`"), `payroll-c85` ("Extend `lib/api.ts` (NEW in payroll-qfe, or create here)"), and `payroll-7lo` (v80 scaffolding owner — "create if a shared client doesn't exist yet"). Note `icw` puts it at `lib/api.ts` while the v80 stories call it `apiFetch` — likely two different helpers.
  - **`<Toaster/>` mount in `__root.tsx`:** independently flagged as "mount it once" by `payroll-cd8`, `payroll-eg8`/`payroll-3xp`, `payroll-icw`, and the v80 stories — 5+ "mount once" claims, no owner.
  - **`QueryClientProvider` in `main.tsx`:** `payroll-qfe`, `payroll-c85`, `payroll-cjl` each say "add it if absent (flag)."
- **Fix:** Give the **app-shell story `payroll-cjl`** (or, if it must precede cjl, a tiny foundation web-scaffolding story) explicit ownership of: the `<Toaster/>` mount in `__root.tsx`, `QueryClientProvider` in `main.tsx`, and the single `lib/api.ts` typed fetch helper (`api.get/patch/post`, `credentials:'include'`, `If-Match` passthrough, typed non-2xx throw). Then add `blocks` edges from that owner to `payroll-icw`, `payroll-qfe`, `payroll-c85`, `payroll-7lo` and have every other story *reuse* it (delete their conditional-create language). Pick ONE name — `apiFetch` vs `api.get/...` — and converge.

### H-3 — Stale multi-role assumption in `payroll-icw` contradicts the single-role (G-06) model
- **Issues:** `payroll-icw` (vs `payroll-cjl` / `payroll-3qa` / `payroll-drh`).
- **Problem:** `payroll-icw`'s design says: *"`user.roles` is `string[]` (Better Auth additional field)… `const roles = session?.user.roles ?? []`… A user with multiple roles sees both panels stacked."* This directly contradicts the resolved model: `user.role` is a **single** enum value (G-06, "never an array"), and `payroll-cjl`/`payroll-3qa`/`payroll-drh` all apply the `auth-client.tsx` fix `roles: string[]` → `role: string` + a `getRole(session)` helper. As written, `icw` would read a field that the fix removes and ship multi-role UI logic that the MVP explicitly excludes (non-goal: "multi-role users").
- **Fix:** Rewrite `payroll-icw`'s role gate to read the single `role` via `getRole(session)` (curator → CuratorPanel, docrole/fd → AuditPanel — no "stacked panels"). Add `payroll-cjl blocks payroll-icw` (or at least `related`) so the auth-client `role` fix lands first. (The `roles → role` fix is otherwise well-coordinated — cjl/3qa/drh all correctly say "do it once.")

### H-4 — `payroll-2pp` needs `payroll-dcf` but no blocking edge exists
- **Issues:** `payroll-2pp` (FD payout summary), `payroll-dcf` (react-table).
- **Problem:** `payroll-2pp`'s grid is "NEW `payout-summary-table.tsx`, on `@tanstack/react-table`," and `payroll-dcf` exists **specifically** to add `@tanstack/react-table` + a `DataTable` wrapper for it. But the only edge is `payroll-dcf discovered-from payroll-2pp` — there is no `blocks`, so a scheduler could start 2pp before its table dependency lands.
- **Fix:** Add `payroll-dcf blocks payroll-2pp` (and `blocks` any other FD-grid consumer, e.g. payments/reimbursements grids that the dcf scope names).

---

## MEDIUM

### M-1 — `payroll-5bn` extends `notifications` but has no dependency on its author `payroll-9uc`
- **Issues:** `payroll-5bn` (and whichever story wins C-1).
- **Problem:** `payroll-5bn` (and `payroll-52k`) extend the `notifications` table authored by `payroll-9uc`, but `5bn`'s only edge is `discovered-from payroll-52k` — no `blocks`/`depends-on` link to `payroll-9uc`. The base table must exist before the email columns can be added.
- **Fix:** After resolving C-1, add `payroll-9uc blocks <email-column owner>` (likely `payroll-52k`). Remove the now-redundant `payroll-5bn` if its scope collapses into 52k.

### M-2 — v80 scaffolding (`payroll-7lo`) is reused by ≥6 stories with no `blocks` edges
- **Issues:** `payroll-7lo` (owner) → `payroll-ymx`, `payroll-dfn`, and other v80/consumer stories.
- **Problem:** Multiple stories say "Reuses v80 scaffolding from **payroll-7lo** (`PageHeader`, `EmptyState`, `DataTableSkeleton`, `apiFetch`, `Toaster`)," but `payroll-7lo` has **no `blocks` edges**, and `payroll-ymx`/`payroll-dfn` have **no dependency edges at all**. The shared components (`EmptyState`, `PageHeader`, `DataTableSkeleton`) are owned by 7lo but consumers aren't wired to wait for it.
- **Fix:** Add `payroll-7lo blocks payroll-ymx`, `payroll-7lo blocks payroll-dfn`, and `blocks` edges to the other named reusers. Also reconcile the `apiFetch`/`Toaster` ownership with H-2 (7lo should *consume* the shared owner's `lib/api.ts`/`Toaster`, not re-create them).

### M-3 — `payroll-c85` (dashboard) `lib/api.ts` dependency is implicit (rides on the notifications dep)
- **Issues:** `payroll-c85`, `payroll-qfe`.
- **Problem:** The dashboard story needs `lib/api.ts` and `QueryClientProvider` and says "NEW in payroll-qfe, or create here." It has `payroll-qfe blocks payroll-c85`, but that edge is justified by the notification *data*, not the api-client scaffolding contract. Once H-2 designates a scaffolding owner, this should depend on that owner, not implicitly on qfe.
- **Fix:** Folds into H-2 — repoint `payroll-c85`'s api-client dependency at the H-2 scaffolding owner and delete its "or create here" language.

---

## LOW

### L-1 — `features.md` prose still says "30 PII columns" (cosmetic; load-bearing stories already corrected)
- **Issues:** `features.md` (F-00, F-10 prose) vs `payroll-qas` / `payroll-9v6`.
- **Problem:** `features.md` repeatedly says "Performer 30 PII columns (18 RU + 12 US)." The authoritative field list enumerates **13** US rows → **31**. The schema (`payroll-qas`) and serialization (`payroll-9v6`) stories already carry an explicit "G-07 CARDINALITY (authoritative)" note correcting 30→31 / 12→13 US and assert `length === 31`. So the contradiction is **already neutralized where it matters** — only the upstream `features.md` summary text is stale.
- **Fix:** Optional doc hygiene — update the "30 / 12 US" mentions in `features.md` to "31 / 13 US" so the summary stops contradicting the (correct) stories. No code/test impact.

### L-2 — Two notification-table "ownership coordination" notes could collapse into one decision
- **Issues:** `payroll-9uc`, `payroll-5bn`, `payroll-52k`.
- **Problem:** `payroll-9uc` includes a "CONFIRM ownership / coordinate to avoid two definitions" note for `notifications`; `payroll-5bn` has a "Resolution (decide one)" note; `payroll-52k` has an "Adjacent impact" coordination note. Three stories carry coordination prose for one decision that C-1/M-1 will settle.
- **Fix:** Once C-1 is resolved, prune the now-stale coordination prose so only the single owner's story describes the columns.

---

## Confirmed clean (checked, no action)
- **No non-goal leakage.** No story plans Redis, Celery, WebSocket/SSE, S3/uploads, multi-tenant/`tenant_id`, PII encryption, a general audit log, a separate `is_active` column, or multi-replica infra. Every occurrence of those terms is in "no X / instead of X / must-switch-if-scaled / phase-2" framing. In-memory token-bucket rate-limit (`payroll-3qa`) and the single in-process Bun worker (`payroll-e9r`) match the non-goals exactly.
- **`idempotency_keys` has a single clean owner** (`payroll-3hm`); the generic `scope` column is justified by F-36/G-15, not speculative gold-plating. Consumed by `syncToPayments` (`payroll-nat`) and swept by the worker (`payroll-e9r`) — no second author.
- **`packages/shared` bun-test runner** (`payroll-huj`) is correctly separate from the apps/web vitest runner and cleanly `discovered-from` the two stories that need it (`payroll-314`, `payroll-9v6`).
- **Foundation service conventions** (`payroll-ko7` epic → `payroll-0zq`, `payroll-3m4`, `payroll-x0n`) are appropriately scoped (compound-guard, FOR-UPDATE wrapper, audit tiers, money helpers) — shared infra the BRD's INV-14/33 invariants genuinely require, not over-abstraction.
- **The `auth-client.tsx` `roles:string[]` → `role` fix** is well-coordinated across `payroll-cjl` / `payroll-3qa` / `payroll-drh` ("do it once") — the only outlier is `payroll-icw` (see H-3).

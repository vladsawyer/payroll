## TDD

Runner: **`bun test`** (Bun's built-in `bun:test`, `@types/bun` already present). New script `"test": "bun test"` in `apps/api/package.json`. Tests live next to source: `apps/api/services/payments/*.test.ts` (unit), `apps/api/routes/payments/splits.test.ts` (integration), `packages/shared/schemas.test.ts` (Zod contract). Write each test RED first (import does not exist / assertion fails), make it GREEN with the minimal slice, then refactor. Group strictly by invariant so a single 422-reason regression is a single failing test.

### Spec notes (contracts / invariants / fixtures)

- **Pure-first.** The G-c heart (`split-validation.ts`) is fully synchronous and DB-free except `assertContractExists`/`assertEntrySavable` which take already-loaded rows or a tiny query function — design them to be unit-testable without a live DB. Inject `activeCurrencies: string[]` and the loaded `performer`/`contractor` rows as plain args; do **not** reach into Drizzle inside the predicate functions.
- **Block-presence predicate (G-08, INV-13).** `ruPresent = performer.orgForm != null`; `usPresent = performer.usOrgForm != null`. `classifyBlockPresence` → `'ruOnly' | 'usOnly' | 'both' | 'neither'`. `contractor.jurisdiction ∈ {'RU','US'}` (RU XOR US).
- **Error contract.** `ValidationError(422, reason)` and `ConflictError(409, {current_state})` from `apps/api/lib/errors.ts` (payroll-3m4). Tests assert on `err.status` + `err.reason` (exact ru string) — the reason strings are load-bearing (the UI surfaces them verbatim), so assert them literally.
- **Status enum.** `paymentSplitStatusSchema = z.enum(['not_ready','ready','payment_ready','paid'])` — `deferred` is **absent**; Zod rejects it 422 *before* any service/DB call (S7/INV-17).
- **Compound guard.** `transitionSplit` uses `compoundGuardUpdate` (If-Match on `expectedFrom` + `expectedVersion`); 0 rows affected ⇒ `ConflictError(409)` with the row's current state. Legal S-matrix pairs only: `not_ready↔ready`, `ready↔payment_ready`, `payment_ready↔paid` (forward + rollback); everything else ⇒ 422 «invalid transition».
- **Fixtures / seed.** A `makePerformer({orgForm, usOrgForm})`, `makeContractor({jurisdiction})`, `makeEntry({paymentStatus, devId})` factory in `apps/api/services/payments/__fixtures__/splits.ts`. Integration tests seed a transactional test DB (or a mock `db` that returns these rows) for one `(month='2026-06-01', devId='dev-1')`: one `monthly_entries` row, one `performer_contracts` row (`contract_exists=true`), and active currencies `['RUB','USD','EUR']` for the month. Each integration test runs in its own transaction rolled back at teardown (no cross-test bleed).
- **Money.** `amount` is a string-decimal (`numeric(20,4)`); fixtures and assertions use strings (`'1000.0000'`), never JS floats.

### Test list (red → green order)

**A. Zod contract — `packages/shared/schemas.test.ts`**
1. `splitCreateSchema` accepts a valid body (contractorId, performerId, amount `'500.00'`, currency `'USD'`, payDate null) → parses; `month`/`devId` are NOT in the body schema.
2. `amount <= 0` or non-decimal string → parse error (money rule, `>0`).
3. `currency` not length-3 → parse error.
4. **S7/INV-17:** `splitUpdateSchema.parse({status:'deferred'})` → throws (`deferred` not in enum) — asserts the route rejects 422 «deferred неприменим к сплитам» before any DB write.
5. `splitsQuerySchema` accepts `month='2026-06'`, rejects `'2026-6'` / `'2026-06-01'`.

**B. Jurisdiction currency validation — `services/payments/split-validation.test.ts` (the INV-9/10/11 core)**
6. `classifyBlockPresence`: orgForm set + usOrgForm null → `'ruOnly'`; null + set → `'usOnly'`; both set → `'both'`; both null → `'neither'`.
7. **INV-9 (RU-only):** `ruOnly` performer + contractor RU + currency `'EUR'` → throws 422 «RU-исполнителю можно только RUB»; currency `'RUB'` → passes.
8. **INV-10 (US-only):** `usOnly` performer + contractor US + currency `'RUB'` → throws 422 «US-исполнителю нельзя RUB»; currency `'USD'` (active) → passes.
9. **INV-11 (mixed/both):** `both` (or `neither`) performer, any active currency (`'EUR' ∈ activeCurrencies`) → passes; a currency NOT in `activeCurrencies` → throws 422 «Валюта не активна в этом месяце».
10. **INV-11 edge:** US-only performer but contractor jurisdiction `RU` (mismatch) falls through to the active-currency rule, not INV-10 — assert it's gated only by `activeCurrencies`.
11. Inactive currency always rejected even when jurisdiction rule would otherwise allow it (e.g. RU/RU but `'RUB'` not in `activeCurrencies` for the month → 422 «Валюта не активна…»).

**C. Contract + entry preconditions — `services/payments/split-validation.test.ts`**
12. **INV-12:** `assertContractExists` passes when a `performer_contracts` row exists with matching `(performerId, contractorId)`, `jurisdiction === contractor.jurisdiction`, `contract_exists === true`.
13. **INV-12 fail:** no such row → 422 «Нет действующего договора для этой пары». Also: row exists but `contract_exists === false` → same 422. Also: row exists but jurisdiction differs → 422.
14. **INV-20:** `assertEntrySavable` passes for `paymentStatus ∈ {ready, payment_ready, paid}`; throws 422 «Выплата не готова к разнесению» for `'not_ready'` and for `'deferred'`.

**D. createSplit integration (S0 / G-c) — `routes/payments/splits.test.ts`**
15. **Happy path:** `POST /api/v1/payments/dev-1/splits?month=2026-06` with valid body (entry `ready`, RU/RU, RUB, contract exists, RUB active) → 201; row persisted with `status='not_ready'`, `version=1`, `contractor_id`/`performer_id` NOT NULL, `created_by` stamped.
16. **No entry for (month,dev):** create when no `monthly_entries` row → 422 «Нет выплаты для этого месяца» (G-10 rule 1, no orphan splits).
17. **Each G-c failure returns its specific reason** (table-driven over the entry-status, jurisdiction/currency, and missing-contract cases from B/C above) — asserts the route maps the thrown `ValidationError` to a 422 JSON body carrying the exact reason.
18. **dev_id consistency (G-10 rule 2):** path `devId` is used as the split's `dev_id` and equals `entry.devId`; a defensive mismatch path throws.
19. **RBAC:** a curator (non-FD) session → 403 (route is `requireRole('fd')`); unauthenticated → 401.

**E. Transitions S1–S6 — `routes/payments/splits.test.ts` + `services/payments/splits.test.ts`**
20. **Legal transition:** `PATCH /payments/splits/:id` `{status:'ready', expectedFrom:'not_ready', version:1}` on a `not_ready` v1 split → 200, status `ready`, version 2.
21. **Rollback legal:** `payment_ready → ready` allowed (reversible) → 200.
22. **Illegal pair:** `not_ready → paid` → 422 «invalid transition» (skips a step).
23. **Version conflict (409):** `expectedFrom`/`version` stale (someone else moved it) → `compoundGuardUpdate` affects 0 rows → 409 with `current_state` body.
24. **deferred via PATCH:** `{status:'deferred'}` → 422 at Zod (never reaches `transitionSplit`) — guards S7 end-to-end through the route.

**F. updateSplitFields — `services/payments/splits.test.ts`**
25. Non-status edit (amount/payDate) with matching `version` → 200, version+1, `updated_by`/`updated_at` touched.
26. Currency change re-runs `validateJurisdictionCurrency` → an illegal currency change → 422 (same reasons as B), DB unchanged.
27. Stale version on a field edit → 409.

**G. deleteSplits / reset lock (G-d / INV-18) — `routes/payments/splits.test.ts`**
28. **Blocked:** any split for `(month,dev)` in `payment_ready` or `paid` → `DELETE …/splits` returns 422 «Нельзя сбросить: есть готовые/оплаченные сплиты»; NO rows deleted (verify count unchanged).
29. **Allowed:** all splits `not_ready`/`ready` → 200 `{deleted: n}`; all splits for `(month,dev)` hard-deleted (Tier-2, INV-38); other `(month,dev)` pairs untouched.
30. **TOCTOU re-check:** the lock-held re-check is the authority — a split flipped to `paid` concurrently still blocks (assert the inside-lock `NOT EXISTS` predicate, mockable by toggling the seeded status between the guard read and delete).

**H. listSplits — `routes/payments/splits.test.ts`**
31. `GET /payments/dev-1/splits?month=2026-06` (FD) → returns all curators' splits for `(month,dev)` ordered by `created_at`, joined to contractor/performer display names + each split's status/version. No participant-curator filter (FD aggregate view).

# Code review — payroll-ko7 (service-layer financial + concurrency helpers)

**Verdict: PASS**  |  **Findings: C0 / H0 / M0 / L2**

Scope reviewed (working-tree, base = HEAD `a83819c`):
`apps/api/lib/{money,guards,tx,errors,audit,format}.ts` (+ their tests) and the
`apps/api/app.ts` `onError` wiring.

Tests: `bun test` over the 5 ko7 lib files → **58 pass / 0 fail**.
Type-check: `tsc --noEmit` on `apps/api` → **clean** (no errors in any ko7 file).

## Correctness verification (the load-bearing parts)

### money.ts — exact-decimal layer (INV-30, INV-31, INV-41)
- **No JS float in arithmetic.** All math is on a scaled `BigInt` mantissa
  (`SCALE = 18` guard digits). `add/sub/mul/div` are pure BigInt; `formatMoney`
  quantises to 4 dp at the boundary only. The only `Number()` is in
  `format.ts:formatMoneyRu` and is explicitly DISPLAY-ONLY (documented).
- **Guard digits prevent intermediate pre-rounding.** Verified `(1/3)*3 → 1.0000`
  (truncation absorbed by guard) and cross-currency `USD→EUR = 91.4063` matches a
  full-precision two-step; intermediate RUB is NOT rounded. ✔ matches INV-31 note.
- **convertCurrency exactly INV-31:**
  `FOO→RUB = amount*(rate/nominal − buy/100)`; `RUB→FOO = amount/(rate/nominal + sell/100)`;
  `FOO→BAR` via RUB; `X→X` identity (no spread). Operation order (divide
  rate/nominal first, then ±spread/100) matches the spec. Verified: USD→RUB(1)=90.4950,
  RUB→USD(9056.35)=100.0624, JPY nominal=100 → 600.0000, missing currency throws.
- **calcPayout INV-30:** monthly `(rate/workDays)*worked`, hourly `rate*worked`,
  then convert, then round. `workDays<=0` guarded for monthly. Verified
  80000 / 4000 / cross-currency 4094900 cases.
- **roundPayout rounding mode is HALF_UP away from zero (NOT banker's).** Verified:
  RUB nearest-10 `15→20, 14→10, 25→30 (tie), 5→10, 0→0, −15→−20, −25→−30`,
  `24.9999→20, 25.0001→30`; non-RUB nearest-int `2.5→3, −100.5→−101, 100.49→100`.
  4-dp quantiser ties also away from zero (`0.00005→0.0001`, `−0.00005→−0.0001`).
  Negative and tie behaviour all correct.
- Large `numeric(20,4)` values (`99999999999999.9999`) round-trip and multiply
  exactly (BigInt, no overflow).

### guards.ts — compound-guard (INV-14) + If-Match (428)
- `compoundGuardUpdate` is a **single** `UPDATE … SET status, version=version+1,
  updated_at, updated_by WHERE id=$id AND status=$from AND version=$ver RETURNING *`
  — the WHERE is the concurrency seam, no read-then-write race. ✔
- 0-rows path re-reads in the SAME handle and correctly distinguishes
  **404 (row gone)** vs **409 (row exists, stale)**. Real-Postgres tests confirm
  exactly-one-winner on concurrent same-version updates (version→2, never 3) and
  rollback of the increment when composed inside a throwing outer tx.
- `parseIfMatch` → **428** on missing/malformed; strips `W/` and quotes; accepts
  `0`; rejects `1.5/-1/abc/""/+3`.

### tx.ts — cross-aggregate lock (INV-32/33/34)
- `withMonthDevLock` locks **monthly_entries BEFORE payment_splits** for every
  caller (deterministic order → deadlock-safe; the two-connection test completes
  without deadlock). Uses `db.transaction` so a throw auto-ROLLBACKs (verified:
  write-then-throw leaves row untouched; early throw leaves no lock leak — next
  lock proceeds). Predicates (`hasReadyOrPaidSplit`, `anySplitExists`) run against
  the locked snapshot. The defer-vs-split TOCTOU test shows exactly one winner.

### errors.ts / app.ts onError
- Status map correct: Conflict 409 (`{current_state}`), NotFound 404, Validation
  422, PreconditionRequired 428. `app.onError` checks `err instanceof ServiceError`
  and serialises via `.toResponse()`; **non-ServiceError is NOT swallowed** — it is
  `console.error`-logged and returned as a generic 500 (no leak of internals to the
  client). ✔

## Low-severity notes (non-blocking)
- **L1 — `parseIfMatch` has no int32 upper bound.** A version like
  `"99999999999999"` is accepted and later compared via `eq(version, n)` against a
  Postgres `integer` column. No real row can carry such a version, so the WHERE
  simply fails to match → re-read → 409 ConflictError. Behaviourally correct (the
  precondition genuinely fails); only the error class is arguably "should be 428".
  Not worth blocking — the outcome is a correct rejection.
- **L2 — `formatMoneyRu` uses `Number(formatMoney(...))`** which loses precision
  for `numeric(20,4)` magnitudes beyond 2^53. It is DISPLAY-ONLY and documented as
  such; never feeds arithmetic or a DB write, so no financial-correctness risk.

## What looks good
- Guard digits chosen deliberately (18) and reasoned about in the banner comment;
  intermediate-precision contract for INV-31 is honoured and tested.
- Rounding mode (HALF_UP away-from-zero) is consistent across all three rounding
  surfaces (RUB step-10, integer, 4-dp quantiser) and tested on negatives/ties.
- Concurrency: single-statement compound-guard + deterministic lock order +
  auto-rollback, all exercised against real Postgres including true concurrent
  races.

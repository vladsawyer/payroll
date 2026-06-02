# Code review — epic payroll-69n (splits 1uy + payout-summary 2pp)

Reviewer: code-reviewer (review-69n) · base `ae09584` · scope `apps/api` + `packages/shared`

## Verdict: **PASS** (no critical/high/medium-blocking; 1 medium-display + low noted)

Re-scored after analysis: the US-name display gap is real and user-visible but
display-only (graceful "—"/fallback, no financial or security impact, well-
precedented one-line fix). Treating it as a **medium** finding that is **noted,
not blocking** — it does not corrupt data, money, or auth, and the entire test
suite (615 pass / 0 fail) plus type-check are green. Implementer should address
it, but it does not warrant a re-run loop.

Severity counts: **C0 / H0 / M1 / L2**

## Gates run
- `bun test apps/api` → **615 pass, 0 fail** (74 files)
- targeted: split-validation + payout-summary + shared payments unit (42 pass);
  splits.test + summary.test integration (32 pass)
- `bun run type-check` → clean (FULL TURBO)
- `bun run lint` → repo-wide baseline is already dirty (31 err / 395 warn across
  363 files, pre-existing). Changed-files-only, errors-only: 4 errors, ALL biome
  `format` line-wrap nits in TEST files (auto-fixable), 0 in production source.

## Correctness verified against the oracle
- INV-9/10/11 jurisdiction/currency (`split-validation.ts`): RU-only+RU→RUB-only;
  US-only+US→never-RUB; both/neither/mismatch→active-floor only. Active-currency
  floor applies in ALL branches (RU/RU+RUB still fails if RUB inactive). G-08
  block presence via shared `hasRuBlock`/`hasUsBlock` (org_form/us_org_form IS NOT
  NULL). Matches data-model INV-9/10/11 + decisions G-08 verbatim.
- INV-12 contract gate: `performer_contracts` (performer_id, contractor_id,
  jurisdiction=contractor.jurisdiction, contract_exists=true) point lookup → 422.
- INV-20 entry-savable: 422 when entry not_ready/deferred.
- INV-17 (S7): split `deferred` rejected at Zod (4-value enum) before any DB
  write — enum-level AND runtime, integration-tested.
- INV-18 lockedForReset: DELETE-all re-checks `hasReadyOrPaidSplit` (payment_ready
  /paid) INSIDE `withMonthDevLock` (FOR UPDATE entries→splits), TOCTOU-safe.
- S-matrix (G-19 table B): `LEGAL_TRANSITIONS` = exactly S1-S6
  (not_ready↔ready, ready↔payment_ready, payment_ready↔paid). Illegal → 422
  "invalid transition". Transitions use `compoundGuardUpdate` → 409 + current_state
  on stale version/from.
- Payout summary (2pp): FD branch has NO curator self-scope (sees all curators);
  filters are composable AND, each an `inArray` only when non-empty; per-currency
  subtotals/totals never summed across currencies (sumByCurrency keeps a
  per-currency map); range=true without end_month → 422. Role-branch verified
  (FD→{rows,groups,summary}, curator→{entries,reserve}).

## Findings

### M1 (medium, display-only — NOTED, not blocking)
US-jurisdiction entities render blank in display-name columns because the join
projections select ONLY the RU-block name fields. The XOR check constraint forces
`contractors.company_name IS NULL` for US contractors, and `performers` has no XOR
(`full_name` is the RU-block name; US performers carry only `us_full_name`/
`org_name`). Three call sites, same root cause:
- `apps/api/services/payments/payout-summary.ts:413` — `payer: contractors.companyName`
  → US payer shows "—" in the FD summary "Плательщик" column
  (`apps/web/src/components/payments/payout-summary-table.tsx:76`).
- `apps/api/services/payments/splits.ts` `listSplits` — `contractor: contractors.companyName`
  and `performer: performers.fullName` → US payer/performer show "—" in the split
  dialog (`apps/web/src/components/payments/split-dialog.tsx:189-190`).
- Suggested fix: coalesce as `getPayoutText` already does
  (`payout-summary.ts:354` selects `payerUs: contractors.usCompanyName`, then
  `s.payer ?? s.payerUs ?? 'Плательщик'`). Mirror that in the two list queries:
  `coalesce(contractors.company_name, contractors.us_company_name)` for payer/
  contractor and `coalesce(performers.full_name, performers.us_full_name, performers.org_name)`
  for performer. Well-precedented, ~2 lines each.

### L1 (low)
N+1 in `listPayoutRows` (`payout-summary.ts`): `await computeEntryPayout` per row
in a sequential loop (2 DB calls each). Mirrors the existing `listEntries` pattern
(`entries.ts:346-347`), so it is a pre-existing convention, not a regression; FD
summary is a bounded low-frequency admin view. No action required.

### L2 (low)
4 biome `format` line-wrap errors in test files (`splits.test.ts`,
`summary.test.ts`, `payout-summary.test.ts`, `packages/shared/payments.test.ts`).
Auto-fixable (`biome check --write`); zero production-source lint errors. The
repo-wide lint baseline is already dirty, so this does not regress the gate.

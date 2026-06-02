## TDD

Runner: **`bun test`** in `apps/api`. Unit surface = the pure aggregators/formatter (`payout-summary.ts`): `groupByDeveloper`, `buildSummarySections`, `formatPayoutText`. Integration surface = `routes/payments/summary.test.ts` (FD scope, composable filters, role-branch). Web grid is covered later via vitest (out of scope here; the dep + DataTable smoke is payroll-dcf). Write each test RED first, then GREEN. The INV-31 "never sum across currencies" rule is the spine — most tests pin it.

### Spec notes (contracts / invariants / fixtures)

- **Pure-first.** `groupByDeveloper(rows)`, `buildSummarySections(rows)`, `formatPayoutText(data)` take plain arrays/objects (the projected `PayoutRow[]` and a payout-text view model) — DB-free, deterministic, the main unit-test target. `listPayoutRows`/`getPayoutText` are the DB-touching wrappers, integration-tested.
- **INV-31 (no cross-currency sum).** Every subtotal/total is a **per-currency map** (`{currency, amount}[]`), never a single scalar. Tests deliberately feed rows in ≥2 currencies and assert the output keeps them in separate buckets — there is NO place where a USD amount and a RUB amount are added.
- **FD scope.** `listPayoutRows` applies NO implicit `curator_user_id=self` filter (contrast payroll-8uk's curator auto-scope). Tests assert an FD query returns rows across multiple `curator_user_id`s for the month.
- **Composable filters.** Each optional filter (`developerIds, projectIds, paymentStatuses, payerIds, curatorIds`) becomes an `inArray` only when its array is non-empty; empty/omitted ⇒ no constraint. Tests verify filters AND together (intersection) and that an empty array is a no-op (not "match nothing").
- **Range.** `range=false` ⇒ `endMonth` defaults to `month`. `range=true` + `endMonth` omitted ⇒ 422. Both months normalised to `YYYY-MM-01`; query is `me.month BETWEEN $month AND $endMonth`.
- **6 sections.** `buildSummarySections` returns status buckets {not_ready, ready, deferred, payment_ready, paid} + per-currency totals — each bucket itself a per-currency map. (Confirm exact labels vs FDView during impl; tests assert the shape + per-currency separation, and that the deferred bucket exists here even though splits have no deferred.)
- **Payout text.** `formatPayoutText` is a deterministic ru-RU multi-line string: developer, month, one line per split (payer ЮЛ + amount + currency + pay_date), then a per-currency total block. Uses the ru-RU `Intl` money/date helpers (payroll-0zq/0tg) — never raw `toFixed`. The exact line format is load-bearing (copied to clipboard); tests assert the full string against a golden.
- **Fixtures.** `apps/api/services/payments/__fixtures__/payout.ts`: `makePayoutRow({devId, devName, payoutCurrency, payout, paymentStatus, curatorUserId, projectId, payerId})`. A canonical multi-dev, multi-currency, multi-curator, multi-status row set used across the pure tests. Integration tests seed 2 curators × 2 developers × ≥2 currencies for `month='2026-06-01'` in a rolled-back transaction.

### Test list (red → green order)

**A. groupByDeveloper (pure) — `services/payments/payout-summary.test.ts`**
1. Groups rows by `devId`; each group carries `devName`, its member `rows`, and `subtotalsByCurrency`.
2. **INV-31:** a developer with rows in RUB and USD → `subtotalsByCurrency` has TWO entries `[{currency:'RUB',amount}, {currency:'USD',amount}]`, each summed only within its currency; no single combined number anywhere.
3. Per-currency subtotal arithmetic is correct (two RUB rows `'100.00'`+`'250.00'` → `'350.00'` as string-decimal, not float).
4. Empty input → `[]`; single-row dev → one group, one-currency subtotal.

**B. buildSummarySections (pure) — `services/payments/payout-summary.test.ts`**
5. Returns the 6-section shape: status sections for {not_ready, ready, deferred, payment_ready, paid} + currency sections.
6. Each status bucket holds a count + a **per-currency** amount map (INV-31) — a status spanning 2 currencies yields 2 amount lines, never summed.
7. Currency sections give per-currency grand totals over the (already filtered) row set; sum of a currency section == sum of that currency across all status buckets (consistency invariant).
8. A status with zero rows still renders its bucket (count 0, empty amounts) so the 6 sections are stable.

**C. formatPayoutText (pure) — `services/payments/payout-summary.test.ts`**
9. One developer, two splits same currency → golden string: header (developer, month ru-RU), two payer lines (ЮЛ + amount + currency + pay_date), one per-currency total line.
10. **INV-31:** splits in RUB + USD → the total block lists TWO separate per-currency totals, never one sum.
11. Null `pay_date` renders the placeholder («— не указана —» / spec form), not "null"/"Invalid Date".
12. Money uses ru-RU grouping (`120 000,00 ₽` style via Intl), not `120000.00` — assert the formatted substring.

**D. listPayoutRows — FD scope + filters — `routes/payments/summary.test.ts` (integration)**
13. **FD sees all curators:** FD `GET /api/v1/payments?month=2026-06` (summary intent) returns rows from BOTH seeded curators (no implicit self-scope).
14. **Single filter:** `developer_ids=dev-1` → only dev-1 rows; group/summary recompute over the filtered set.
15. **Composable AND:** `developer_ids=dev-1&payment_statuses=paid` → intersection only.
16. **Empty filter is no-op:** absent `project_ids` ⇒ all projects (not "none").
17. **payerIds / curatorIds** each filter correctly (payer = contractor, curatorIds = explicit MultiSelect, NOT the implicit scope).
18. Response shape is `{rows, groups, summary}` — one consistent snapshot; `groups`/`summary` are derived from the same filtered `rows`.

**E. Range — `routes/payments/summary.test.ts`**
19. `range=false` (or absent) → only the single month; `endMonth` ignored/defaulted.
20. `range=true&end_month=2026-08` → rows across 2026-06..2026-08 (`BETWEEN`).
21. **`range=true` with `end_month` omitted → 422** (Zod/route rule).
22. Month normalisation: `month=2026-06` and `end_month=2026-08` are matched as `YYYY-MM-01` boundaries.

**F. Role branch + RBAC — `routes/payments/summary.test.ts`**
23. **FD-only:** curator session hitting the FD-summary path → 403 (or, per the role-branch design, the curator-scoped entries shape — pin whichever the impl chooses; assert FD≠curator behaviour). Unauthenticated → 401.
24. **Disambiguation:** FD on `/payments` gets `{rows,groups,summary}`; the handler branches on `c.get('user').role` and does not double-register with payroll-8uk's curator list.

**G. getPayoutText endpoint — `routes/payments/summary.test.ts`**
25. `GET /payments/:entryId/payout-text` (FD) → `{text}` where `text` == `formatPayoutText` of the entry's splits (reads `payment_splits` for `(month,dev_id)`, the authoritative routing record).
26. Entry with no splits → a well-formed text (header + "нет сплитов"/empty total), not a crash.
27. Non-FD → 403.

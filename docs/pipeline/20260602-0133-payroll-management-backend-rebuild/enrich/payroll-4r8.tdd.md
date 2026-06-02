## TDD

Runner: **`bun test`** (Bun's built-in `bun:test`, `@types/bun` present). Add `"test": "bun test"` to `apps/api/package.json` if missing. Tests live next to source: `apps/api/lib/cbr/convert.test.ts` + `apps/api/lib/calc/work-days.test.ts` (pure unit), `apps/api/services/rates.test.ts` (service / DB), `apps/api/routes/rates/index.test.ts` (integration / RBAC), `packages/shared/schemas/rates.test.ts` (Zod contract). Write each test RED first (import does not exist / assertion fails), make it GREEN with the minimal slice, then refactor. The two pure libs (`convert.ts`, `work-days.ts`) are the foundation — write and green them first, since the service + splits both consume them.

### Spec notes (contracts / invariants / fixtures)

- **Pure-first.** `convertCurrency`/`calcPayout`/`roundPayout` (INV-30/31) and `resolveWorkDays`/`workHours` (INV-39/40) are fully synchronous and DB-free. They take a plain `currency_map` (`Record<code, {rate, nominal, buy, sell}>`) and plain row args — never reach into Drizzle inside the math. `resolveWorkDays` is injected its `rates` row + `prod_calendar` row (or a tiny loader fn) so it is unit-testable without a live DB.
- **Money is string-decimal (INV-41).** All amounts `numeric(20,4)`, rates `numeric(20,6)`, spreads `numeric(8,4)` (percent). Fixtures and assertions use **strings** (`'1000.0000'`), never JS floats. The math routes through `apps/api/lib/money.ts` (payroll-ko7) — assert no float drift (e.g. `0.1+0.2` style). If payroll-ko7 is unlanded, tests still assert exact decimal-string outputs so the eventual helper is constrained.
- **Two senses of "rate".** In `calcPayout`, the `rate`/`workDays` inputs are the *assignment* rate and the *month* work_days — NOT the FX rate. The FX `rate` lives only inside `map[code]`. Tests name them `assignmentRate` vs `fxRate` to keep them distinct and catch a swap.
- **RUB is implicit base.** RUB need NOT appear in `map`; when absent it is treated as `{rate:1, nominal:1, buy:0, sell:0}`. Tests cover both "RUB absent from map" and "RUB present as 1/1/0/0" → identical results.
- **INV-31 formulas (exact).** `FOO→RUB = amount * (rate/nominal − buy/100)`; `RUB→FOO = amount / (rate/nominal + sell/100)`; `FOO→BAR` composes via RUB (`FOO→RUB` then `RUB→BAR`). `from === to` is identity (no spread applied).
- **INV-30 formulas (exact).** monthly gross `= (assignmentRate / workDays) * worked`; hourly gross `= assignmentRate * worked` — both in the assignment's `rateCurrency`; then `convertCurrency(gross, rateCurrency, payoutCurrency, map)`; then `roundPayout(amount, payoutCurrency)` — **RUB → nearest 10**, all others → `round(half_up)` to integer.
- **work_days `0` = "unset" sentinel (G-20/INV-39).** Precedence is `rates.work_days (row exists AND >0) → prod_calendar[month].work_days → UNSET`. A freshly lazy-created row has `work_days=0`, which the precedence MUST treat as unset so the prod_calendar fallback still applies. `workHours = resolveWorkDays*8` (INV-40); `UNSET` ⇒ no calc / UI prompt.
- **Lazy create (G-20).** `getOrCreateRates(month)` = `INSERT INTO rates (month, work_days) VALUES (?, 0) ON CONFLICT (month) DO NOTHING` then SELECT back — idempotent; a second GET must NOT change `work_days` nor create a duplicate. `:month` (`YYYY-MM`) normalizes to first-of-month `date` (ED-008).
- **CBR fetch never touches spreads/work_days (G-20).** `fetchCbrForMonth(month)` updates **only** `rate`+`nominal` on ACTIVE currencies + sets `rates.last_auto_fetch`; `buy`/`sell`/`work_days`/`prod_calendar` are invariant. CBR feed is **MOCKED** (inject a `fetchCbrDaily` stub returning a fixed `Valute` map — no live HTTP).
- **Error contract.** `ValidationError(422, reason)` / `ConflictError(409, {current_state})` from `apps/api/lib/errors.ts`. Assert on `err.status` + reason. If-Match version mismatch on PATCH ⇒ 409 via the compound-guard helper (payroll-ko7).
- **RBAC.** GET = `requireRole(['fd','curator'])`; PATCH / currency activate/update/delete / fetch-cbr = `requireRole('fd')`. Curator write attempts ⇒ 403; unauthenticated ⇒ 401. Rates are NOT curator-scoped (all curators see all months read-only).
- **Fixtures / seed.** `makeCurrencyMap({USD:{rate,nominal,buy,sell}, EUR:{...}})` factory in `apps/api/lib/cbr/__fixtures__/`. A fixed feed fixture `cbrDailyFixture` (subset of real `daily_json.js`: USD, EUR with `Nominal`/`Value`/`Name`). DB tests seed one month `'2026-06-01'`: a `prod_calendar` row (`work_days=19`), `cbr_currencies` containing `RUB/USD/EUR`, and (per test) a `rates` row + active `rate_currencies`. Each DB test runs in its own transaction rolled back at teardown.

### Test list (red → green order)

**A. Zod contract — `packages/shared/schemas/rates.test.ts`**
1. `monthParamSchema` accepts `'2026-06'`; rejects `'2026-6'`, `'2026-13'`, `'2026-06-01'`.
2. `rateCurrencyUpdateSchema` accepts `{rate:'74.500000', nominal:'1', buy:'0.5', sell:'0.5'}` (string decimals); rejects non-decimal `rate`, negative `nominal`, and `buy`/`sell` outside `[0,100]` (422 «спред 0–100»).
3. `activateCurrencySchema` accepts `{currency_code:'USD'}`; rejects a 2-char or 4-char code and a non-uppercase code.
4. `ratesPatchSchema` accepts `{work_days: 19}`; rejects negative / non-integer / >31.

**B. convert_currency (INV-31) — `apps/api/lib/cbr/convert.test.ts`**
5. **FOO→RUB with buy spread:** `convertCurrency('100', 'USD', 'RUB', map)` with `USD={rate:'74',nominal:'1',buy:'1',sell:'0'}` → `100*(74 − 0.74) = '7326.0000'`.
6. **RUB→FOO with sell spread:** `convertCurrency('7400', 'RUB', 'USD', map)` with `USD={rate:'74',nominal:'1',buy:'0',sell:'1'}` → `7400/(74+0.74)` (exact decimal-string), and NEVER applies `buy`.
7. **Nominal ≠ 1:** `JPY={rate:'52',nominal:'100',buy:'0',sell:'0'}` → `FOO→RUB` uses `rate/nominal = 0.52` per unit.
8. **FOO→BAR via RUB:** `USD→EUR` composes `USD→RUB` then `RUB→EUR`, applying USD.buy then EUR.sell — assert it equals the hand-computed two-step value, not a direct ratio.
9. **RUB implicit base:** `convertCurrency('500','USD','RUB', map)` is identical whether RUB is absent from `map` or present as `{rate:'1',nominal:'1',buy:'0',sell:'0'}`.
10. **Identity:** `from === to` returns the input unchanged with NO spread applied.
11. **Unknown currency (not in map, not RUB)** → throws (cannot convert without a rate row).
12. **No float drift:** a case engineered to expose binary-float error (e.g. `0.1`-ish spreads) yields the exact decimal string (guards the money-lib requirement).

**C. calc_payout + round_payout (INV-30) — `apps/api/lib/cbr/convert.test.ts`**
13. **Monthly:** `calcPayout({rateType:'monthly', assignmentRate:'100000', workDays:20, worked:'10'}, 'RUB', map)` with rateCurrency RUB → `(100000/20)*10 = 50000` → roundPayout RUB nearest-10 → `'50000'`.
14. **Hourly:** `calcPayout({rateType:'hourly', assignmentRate:'500', workDays:20, worked:'160'}, 'RUB', map)` → `500*160 = 80000`.
15. **Cross-currency gross→payout:** assignment in USD, payout RUB → gross computed in USD then `convertCurrency` to RUB then rounded — assert the chained result.
16. **round_payout RUB nearest-10:** `'50004'→'50000'`, `'50005'→'50010'` (half rounds up to the 10), `'50006'→'50010'`.
17. **round_payout non-RUB half-up to integer:** `'123.50'→'124'` (USD), `'123.49'→'123'`.
18. **Monthly with `workDays=0` guard:** calc with `workDays=0` must NOT divide-by-zero — throws/returns UNSET-style error «work_days не задан» (ties to resolveWorkDays sentinel).

**D. resolve_work_days + work_hours (INV-39/40, G-20) — `apps/api/lib/calc/work-days.test.ts`**
19. **rates wins when >0:** `rates.work_days=18`, `prod_calendar=19` → `resolveWorkDays` = 18.
20. **`0` is unset → prod_calendar fallback:** `rates.work_days=0` (lazy sentinel), `prod_calendar=19` → 19 (the `>0` rule).
21. **No rates row → prod_calendar:** rates row absent, `prod_calendar=21` → 21.
22. **Neither → UNSET:** no rates row AND no prod_calendar row → `UNSET` sentinel (UI-prompt marker), NOT 0.
23. **work_hours:** `resolveWorkDays=19 → workHours=152` (×8); `UNSET → workHours` is UNSET (no calc).

**E. Rates service — lazy create + readiness — `apps/api/services/rates.test.ts`**
24. **Lazy create (G-20):** `getOrCreateRates('2026-06')` on an empty table inserts one row `work_days=0`, returns `{rates, currencies:[], suggestedWorkDays:19(=prod_calendar), isRatesReady:false}`.
25. **Idempotent:** calling `getOrCreateRates` twice creates exactly one row and does NOT reset a previously-saved `work_days` (set to 18 between calls → still 18, no duplicate).
26. **isRatesReady (G-a/INV-23):** false when `work_days=0` OR no active currencies; true only when `work_days>0` AND ≥1 active currency.
27. **suggestedWorkDays** always reflects `prod_calendar[month]` regardless of stored `work_days` (so the form can prompt).

**F. Rates service — currency activate/update + CBR — `apps/api/services/rates.test.ts`**
28. **activateCurrency defaults (UR-29):** `activateCurrency('2026-06','USD')` inserts a `rate_currencies` row with `buy='0'`, `sell='0'` and `rate`/`nominal` from latest-known-or-0; UNIQUE `(rates_id, currency_code)` — a second activate of `'USD'` is a no-op/idempotent (no duplicate).
29. **activate rejects unknown code:** `'ZZZ' ∉ cbr_currencies` → 422 «неизвестная валюта».
30. **updateCurrency (FD edit):** sets `rate/nominal/buy/sell` to provided strings; persists exactly (string-decimal round-trip, no float).
31. **fetchCbrForMonth touches ONLY rate+nominal (G-20):** seed `USD` active with `buy='0.5',sell='0.7',rate='70',nominal='1'`; run `fetchCbrForMonth` with a **mocked** feed giving USD `rate='80',nominal='1'` → row now `rate='80'` but `buy='0.5'`/`sell='0.7'` UNCHANGED; `rates.work_days` UNCHANGED; `rates.last_auto_fetch` set to the injected clock value.
32. **fetchCbrForMonth ignores inactive currencies:** an EUR present in the feed but NOT active in the month is NOT inserted (only active currencies updated).
33. **fetchCbrForMonth upserts the rates parent:** if no `rates` row exists it `ON CONFLICT DO NOTHING` creates one (so `last_auto_fetch`/currencies have a parent) WITHOUT setting `work_days>0`.
34. **deactivateCurrency** (if in scope) removes the `rate_currencies` row for the month; surfaces a 409 from the API if referenced by existing splits (do not silently delete).

**G. listActiveCurrencies contract (consumed by splits payroll-69n) — `apps/api/services/rates.test.ts`**
35. `listActiveCurrencies('2026-06')` returns exactly the set of `currency_code`s with a `rate_currencies` row for that month (e.g. `['RUB','USD']`); a code in `cbr_currencies` but NOT activated is absent — this is the precise gate splits use to restrict the payout-currency picker.
36. Returns `[]` for a month with a lazy `rates` row but no activated currencies.

**H. Routes — RBAC + GET lazy + CBR end-to-end — `apps/api/routes/rates/index.test.ts`**
37. **GET (FD):** `GET /api/v1/rates/2026-06` → 200 with `{rates, currencies, suggestedWorkDays, isRatesReady, version}`; first call lazily created the row (verify a row now exists).
38. **GET (curator) read-only:** curator session → 200 (same payload); curator `PATCH /2026-06` → 403; `POST /2026-06/currencies` → 403; `POST /2026-06/fetch-cbr` → 403.
39. **Unauthenticated** → 401 on GET.
40. **PATCH work_days with If-Match (happy):** FD `PATCH /2026-06 {work_days:19}` with current `version` → 200, `work_days=19`, version+1, `isRatesReady` flips true once a currency is also active.
41. **PATCH stale version → 409** with `current_state` body (compound-guard, payroll-ko7).
42. **PATCH validation:** `{work_days:-1}` → 422 (Zod), DB unchanged.
43. **POST /currencies activate** → 201/200, row created with `buy='0'`/`sell='0'`; activating an unknown code → 422; double-activate is idempotent.
44. **PATCH /currencies/:code** edits spreads/rate → 200; out-of-range spread → 422.
45. **POST /fetch-cbr (mocked feed)** → 200; response/DB show updated `rate`+`nominal` only, spreads + `work_days` untouched (the route-level mirror of test 31); `last_auto_fetch` populated.
46. **POST /fetch-cbr when feed errors** (mock throws) → 502/non-destructive error, existing rates rows UNCHANGED (manual path leaves durable retry to the cron in payroll-e9r).
47. **Month normalization:** `GET /2026-06` and a same-month variant normalize to the same first-of-month `date` row (no two rows for one month).

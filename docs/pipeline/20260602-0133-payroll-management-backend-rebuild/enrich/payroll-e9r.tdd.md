## TDD

Runner: **`bun test`** (Bun's built-in `bun:test`). Tests live next to source: `apps/api/lib/retry.test.ts` + `apps/api/lib/cbr/client.test.ts` + `apps/api/worker/scheduler.test.ts` (pure unit), `apps/api/worker/jobs/fetch-cbr.test.ts` + `apps/api/worker/jobs/cleanup-idempotency.test.ts` + `apps/api/worker/jobs/email-worker.test.ts` (job-level, DB), `packages/database/seeds/cbr-currencies.test.ts` (seed). Write each test RED first, GREEN with the minimal slice, then refactor. **The CBR network feed and the Resend client are ALWAYS mocked — no live HTTP. The clock and `setTimeout`/`setInterval` are injected (never wall-clock sleeps in tests).**

### Spec notes (contracts / invariants / fixtures)

- **No live HTTP, ever.** `fetchCbrDaily`/`fetchCbrArchive` take an injectable `fetch` (or the test passes a stub feed); cron/seed/email tests inject these stubs. A stub can resolve a fixed `Valute` JSON, reject with a network error, or count calls (for retry assertions). The Resend `send` is a mock spy that can succeed or throw.
- **Injected clock.** Every time-dependent unit (`computeNextFire`, `fetch-cbr` archival-day decision, idempotency sweep cutoff, `last_auto_fetch` write) takes a `now: Date`/`clock()` arg — tests pass a frozen `now`. No reliance on the real `Date.now()`.
- **Injected timers.** `withRetry` takes an injectable `sleep(ms)` so backoff is asserted by recording the `ms` sequence WITHOUT real delays. The scheduler's `setTimeout`/`setInterval` are passed in (or use Bun's fake timers) so arming/re-arming is observable without waiting.
- **CBR feed contract.** Top-level `{Date, PreviousDate, Timestamp, Valute}`; `Valute` keyed by CharCode, each `{ID,NumCode,CharCode,Nominal,Name,Value,Previous}`. **RUB is absent** from the feed (implicit base) → parser/consumers treat RUB as `{rate:1, nominal:1}`. Parser returns `{date, valutes: Map<charCode,{nominal,value,name}>}`.
- **Backoff (UR-30).** `withRetry(fn,{attempts:3, backoffMs:[1000,5000,25000]})` — 3 attempts, sleeps **1s/5s/25s** between them (the last sleep precedes the 3rd attempt; there is NO sleep after the final failure). On final exhaustion it throws/returns failure so the caller can do the notification+email. Same idiom reused by the email worker (G-16).
- **CBR cron write rules (G-20).** For every month with a `rates` row that has active `rate_currencies`: upsert the rates parent (`ON CONFLICT DO NOTHING`, never sets `work_days>0`), then for each ACTIVE currency update **only** `rate`+`nominal` from the feed (RUB stays 1/1), and set `rates.last_auto_fetch = NOW()`. **NEVER** writes `buy`/`sell`, `work_days`, or `prod_calendar`. Inactive currencies (in feed but not active in month) are skipped. This MUST reuse payroll-4r8's `applyCbrRates`/`fetchCbrForMonth` writer so manual + cron paths are identical.
- **Archival-day decision (G-20).** If `today === last_work_days[currentMonth].last_work_day` → fetch `fetchCbrArchive(thatDate)` (month-close snapshot); else `fetchCbrDaily()` (current day). If `last_work_days` is empty for the month → degrade gracefully to current-day daily (never crash).
- **Failure path (UR-30).** On `withRetry` exhaustion: `logError` (Sentry shim — console.error when `SENTRY_DSN` unset, never hard-require Sentry), INSERT a `notifications` row `{type:'cbr_fetch_failed', for_role:'fd', message:'Не удалось загрузить курсы ЦБ — загрузите вручную'}`, and the email worker picks it up. The notification row IS the durable queue (G-16) — the cron does NOT send the email synchronously.
- **Seed (G-17).** `seedCbrCurrencies` is idempotent: (a) unconditionally upsert `{code:'RUB', name:'Российский рубль'}` (feed omits RUB); (b) try the live feed → iterate `Valute.*` → `INSERT ... ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name`; (c) on feed failure iterate the committed static `CBR_CURRENCY_LIST` with the same upsert. Re-runnable (cron re-touches the dictionary). «52» is a soft target — assert the *mechanism*, not an exact count.
- **Idempotency sweep (G-15).** Hourly `DELETE FROM idempotency_keys WHERE created_at < now − 24h`. No-op-safe (empty table, all-fresh rows). Deletes by age only — never touches in-flight (`status='in_progress'`) rows that are <24h old.
- **Email worker (G-16).** Poll `notifications` needing email (`email_status ∈ {pending, failed}` or `type` + NULL `sent_at` heuristic if the column is unlanded). Render via `generateEmailHTML`, send via `resend.emails.send({from: env.EMAIL_FROM, ...})`, `withRetry` 3x. On success → mark `sent`. After 3rd failure → mark `failed`, log, and **never throw** — a send failure must NEVER roll back the originating business tx; the notification row persists either way. `RESEND_API_KEY` unset → lazy client throws → treated as a logged failure, worker does NOT crash.
- **Worker entrypoint.** `startWorker()` behind `WORKER_ENABLED` (default true); arms the 06:00-MSK daily timer + hourly sweep `setInterval` + email-poll `setInterval`; a job crash is caught per-job and does NOT take down the HTTP server (each job wrapped in try/catch). Tests set `WORKER_ENABLED=false` for the API integration suite so timers never fire there.
- **Fixtures / seed.** `cbrDailyFixture` (USD/EUR/JPY with `Nominal`/`Value`/`Name`, no RUB); `makeFeedStub({ ok|throws, valutes })`; `recordingSleep()` capturing `ms[]`. DB tests seed one month `'2026-06-01'` with a `rates` row + active `USD` `rate_currencies` and `last_work_days['2026-06-01'] = '2026-06-30'`. Each DB test in its own transaction rolled back at teardown.

### Test list (red → green order)

**A. withRetry backoff (UR-30) — `apps/api/lib/retry.test.ts`**
1. **Success first try:** fn resolves immediately → returns the value, `sleep` never called, fn called once.
2. **Succeeds on 2nd attempt:** fn throws once then resolves → returns value; `sleep` called once with `1000`.
3. **Exhaustion (3 attempts):** fn always throws → fn called exactly 3 times; `sleep` sequence is `[1000, 5000]` (no sleep after the final failure); the final error propagates (caller handles notification).
4. **Backoff order is exactly 1s/5s/25s** for a 4-attempt config edge / and the documented 3-attempt config uses `[1000,5000]` between its 3 tries — assert the recorded `ms[]` literally.

**B. CBR client parse (mocked feed) — `apps/api/lib/cbr/client.test.ts`**
5. **fetchCbrDaily parse:** stub returns `cbrDailyFixture` → result `{date, valutes}` where `valutes.get('USD') = {nominal:1, value:<num>, name:'Доллар США'}`; keyed by CharCode.
6. **RUB absent handling:** the feed has no RUB; a consumer asking for RUB gets `{rate:1, nominal:1}` (assert the client/helper exposes this, not `undefined`).
7. **fetchCbrArchive(date):** builds the `archive/YYYY/MM/DD/daily_json.js` URL for the given date and parses identically (assert the URL the injected fetch received).
8. **Network failure:** stub rejects → `fetchCbrDaily` throws a typed error (so `withRetry` can catch it); does NOT return a partial result.
9. **Malformed feed** (missing `Valute`) → throws a parse error, not a silent empty map.

**C. Scheduler / next-fire 06:00 Europe/Moscow DST-aware — `apps/api/worker/scheduler.test.ts`**
10. **Before 06:00 today:** `computeNextFire(now='2026-06-02T03:00:00Z' (=06:00 MSK is later today))` → today 06:00 MSK; ms-until is positive and < 24h.
11. **After 06:00 today:** `now` just past 06:00 MSK → next fire is **tomorrow** 06:00 MSK.
12. **DST-aware (Moscow is permanent UTC+3, no DST — guard the tz math):** a `now` in January and a `now` in July both yield 06:00 Europe/Moscow = 03:00 UTC (assert the fire instant is 03:00Z in both, proving the tz offset is computed via `Intl`, not a hardcoded server-local offset). Include a server-TZ-shifted case (e.g. process TZ=America/New_York) yielding the same MSK instant.
13. **Exact-06:00 boundary:** `now` exactly at 06:00:00 MSK → fires today (or next-day per the documented `<`/`<=` rule) — pin the chosen boundary so it can't silently flip.

**D. CBR cron job (mocked feed + clock) — `apps/api/worker/jobs/fetch-cbr.test.ts`**
14. **Daily writes rate+nominal only (G-20):** seed month with active `USD` (`buy='0.5',sell='0.7',rate='70',nominal='1'`); run job with `now` NOT the archival day + feed USD `rate=80,nominal=1` → `USD.rate='80'`, `nominal='1'`; `buy='0.5'`/`sell='0.7'` UNCHANGED; `rates.work_days` UNCHANGED; `rates.last_auto_fetch` = injected `now`.
15. **prod_calendar untouched:** assert the `prod_calendar` row for the month is byte-identical before/after (G-20).
16. **Archival day picks last_work_days date:** `now` = `last_work_days['2026-06-01'].last_work_day` → job calls `fetchCbrArchive('2026-06-30')` (assert which client fn was called + the date), NOT `fetchCbrDaily`.
17. **Non-archival day uses daily:** `now` ≠ that date → `fetchCbrDaily` called.
18. **Missing last_work_days degrades:** no `last_work_days` row for the month → job falls back to `fetchCbrDaily` and does not throw.
19. **Only active currencies updated:** feed contains EUR but the month has only `USD` active → no EUR row created; only `USD` updated.
20. **RUB stays 1/1:** if RUB is an active currency, the cron leaves `rate='1',nominal='1'` (feed has no RUB).
21. **Upserts rates parent without work_days:** a month with active currencies but (somehow) a missing rates row → `ON CONFLICT DO NOTHING` ensures a parent exists, `work_days` stays 0.
22. **Retry then exhaustion → notification (UR-30):** feed stub always throws → job wraps in `withRetry` (3 attempts, asserted via call count), then inserts ONE `notifications` row `{type:'cbr_fetch_failed', for_role:'fd'}` with the ru message, and calls `logError` once. No `rate_currencies` mutated.
23. **Exhaustion does not throw out of the job:** the job swallows the final error after enqueuing the notification (so the scheduler can re-arm) — assert it resolves, not rejects.

**E. cbr_currencies seed (G-17) — `packages/database/seeds/cbr-currencies.test.ts`**
24. **RUB injected unconditionally:** after seed (with a working feed stub that has no RUB), `cbr_currencies` contains `{code:'RUB', name:'Российский рубль'}`.
25. **Derives from feed:** feed stub with USD/EUR/JPY → those codes present with `name` taken from the feed's `Name`.
26. **Idempotent upsert (ON CONFLICT DO UPDATE SET name):** run seed twice; second run with a changed `Name` for USD updates the name in place — exactly one USD row, name refreshed (no duplicate).
27. **Static fallback when feed unreachable:** feed stub throws → seed iterates the committed `CBR_CURRENCY_LIST`; `cbr_currencies` is non-empty (≥ the static list size) and still contains RUB. The seed does NOT throw on feed failure (offline-safe / deterministic migration).
28. **Mechanism, not exact 52:** assert the union behavior (feed codes ∪ static fallback ∪ RUB), not a hardcoded count of 52 (soft target).

**F. Idempotency sweep (G-15) — `apps/api/worker/jobs/cleanup-idempotency.test.ts`**
29. **Deletes >24h rows:** seed keys at `created_at = now−25h` (deleted) and `now−1h` (kept); run sweep with injected `now` → only the stale row removed.
30. **Boundary at exactly 24h:** a row at exactly `now−24h` — pin the `<` vs `<=` rule so the boundary can't silently flip.
31. **No-op safe:** empty table → sweep completes, deletes 0, no error. All-fresh table → 0 deleted.
32. **Does not touch in-flight fresh keys:** a `status='in_progress'` row <24h old is NOT deleted (sweep keys on age only, but assert a fresh in-flight key survives so a concurrent syncToPayments isn't clobbered).

**G. Email worker (G-16) — `apps/api/worker/jobs/email-worker.test.ts`**
33. **Happy send:** seed a `notifications` row needing email (`email_status='pending'`) → worker renders via `generateEmailHTML`, calls `resend.emails.send` once with `from === env.EMAIL_FROM`, marks the row `sent` (and stamps `sent_at`).
34. **Retry then success:** send-mock throws twice then succeeds → `withRetry` retries (sleep `[1000,5000]`), row ends `sent`, send called 3 times.
35. **Exhaustion marks failed, never throws:** send-mock always throws → after 3 attempts the row is marked `failed` and logged; the worker call **resolves** (does not reject) — proves a send failure can't roll back / crash.
36. **Failure never rolls back the originating tx (G-16):** the `notifications` row that triggered the email still exists and is intact after a send exhaustion (the row is the source of truth) — assert row present + `email_status='failed'`, no rollback of the business row.
37. **RESEND_API_KEY unset:** the lazy Resend client throws on build → worker treats as a logged failure, marks the row `failed`/`pending`, and does NOT crash the loop (next row still processed).
38. **Only picks eligible rows:** a `sent` row and a non-email `type` are skipped; only `pending`/`failed` rows are attempted.

**H. Worker entrypoint wiring — `apps/api/worker/index.test.ts`**
39. **WORKER_ENABLED=false → no-op:** `startWorker()` arms NO timers when disabled (assert injected `setTimeout`/`setInterval` never called) — this is what keeps the API test suite quiet.
40. **WORKER_ENABLED=true arms three jobs:** one `setTimeout` for the 06:00 CBR timer + two `setInterval`s (hourly sweep, email poll) — assert each armed once with the expected interval.
41. **CBR timer re-arms after fire:** firing the CBR timer runs the job then computes the next 06:00 fire and re-arms (assert a second `setTimeout` after the first fires).
42. **Per-job crash isolation:** a job that throws does not prevent the others from being armed/running and does not propagate out of `startWorker` (HTTP server stays up).

# Features (final)

Session: `20260602-0133-payroll-management-backend-rebuild`
Source docs: `classified/{brd,data-model,rbac,glossary}.md` (BRD/data-model/rbac are v1.0 final & authoritative; glossary is reference/supporting). All 21 phase-3 gaps are RESOLVED — business answers in `questions.md` (G-01..G-06, G-18), technical answers in `decisions.md` (G-07..G-17, G-19, G-20, G-21). G-21 confirmed: the 4 inbox docs are self-contained; no external v13 `REQUIREMENTS.md` is required.
Repo baseline: Hono + Bun + React 19 + Vite + TanStack Router + Drizzle + Better Auth monorepo. Better Auth is **already scaffolded** (`user`/`session`/`account`/`verification` tables, email/password login, password-reset email, `__authenticated` route guard, web login/register/forgot/reset pages, full shadcn/ui set incl. `sidebar`/`table`/`chart`). Resend + `email-component` helper already wired (placeholder `from:` address). Auth/notification/email features therefore **extend** the template; all domain features are **new**.

Status legend: **new** = no existing code; **extends-existing** = builds on template scaffolding.
Each feature: `id` · intent · acceptance hints · source · new/extends.

---

## Foundation / platform (not a UR, required to host everything else)

### F-00-domain-schema
- **intent**: Author the full PostgreSQL/Drizzle domain schema (~31 tables, 17 pgEnums, partial-unique indexes, FK map) per `data-model.md`, layered on top of the existing Better Auth tables. Money `numeric(20,4)`, FX `numeric(20,6)`, spread `numeric(8,4)`; `text` UUID PKs via `crypto.randomUUID()`; all timestamps `timestamptz` (UTC).
- **acceptance hints**:
  - `db:generate` produces a clean migration; all UNIQUE/partial-unique indexes (INV-1..INV-8) present; ENUMs created via `pgEnum`; all FKs to `user.id` are `ON DELETE RESTRICT` (INV-35, NO CASCADE).
  - **`user` table extension (G-14 resolved):** add `role text NOT NULL DEFAULT 'docrole'` (domain enum `curator|fd|docrole`, surfaced as a Better-Auth `additionalFields.role`), `banned boolean NOT NULL DEFAULT false`, `ban_reason text NULL`, `ban_expires timestamptz NULL`. **No separate `is_active` column** — `is_active === !banned`. (`impersonated_by` on `session` optional, only if impersonation is wanted.)
  - **Performer 30 PII columns (G-07 resolved):** exactly 18 RU + 12 US snake_case columns, asymmetric `us_` prefix rule = *prefix a US field iff a RU field already owns the bare name*. RU block: `org_form` (enum `org_form_ru_performer`), `full_name`, `phone`, `email`, `region`, `district`, `city`, `street`, `inn`, `kpp`, `ogrnip`, `rs`, `bank_name`, `bik`, `ks`, `emergency_name`, `emergency_relation`, `emergency_phone`. US block: `us_org_form` (enum `org_form_us_performer`), `org_name`, `us_full_name`, `reg_address`, `reg_body`, `reg_date`, `reg_number`, `beneficiary`, `us_bank_name`, `swift`, `iban`, `us_phone`, `us_email`. Operational non-PII columns (`dev_id`, `work_email`, `edo_enabled`, `version`, audit) are excluded from the snapshot.
  - **`monthly_entries.dev_id` (G-10 resolved):** add denormalized `dev_id text NOT NULL REFERENCES developers.id ON DELETE RESTRICT`, populated from the assignment at write time; add index `idx_me_dev_month (dev_id, month)` (replaces the data-model placeholder "через JOIN assignments"). Makes the `(month, dev_id)` link to `payment_splits` first-class (both sides indexed on the same composite key).
  - **Two split/payment status enums (G-19 resolved):** `payment_status` (5 values `not_ready·ready·deferred·payment_ready·paid`, DEFAULT `'not_ready'`) for `monthly_entries.payment_status`; `paymentsplit_status` (4 values `not_ready·ready·payment_ready·paid`, **no `deferred`**, DEFAULT `'not_ready'`) for `payment_splits.status`. `deferred` is structurally unrepresentable on a split (INV-17) → enum/Zod rejects it for free.
  - **Audit columns pinned to 4 tiers (G-11 resolved):**
    - Tier 1 master (soft-delete, INV-37) — `user`, `developers`, `performers`, `contractors`, `clients`, `projects`, `assignments`, `project_team_members`: `created_at`, `updated_at`, `updated_by` (FK `user.id` SET NULL), `deleted_at` NULL.
    - Tier 2 transactional (hard-delete, INV-38) — `monthly_entries`, `payment_splits`, `timesheet_entries`, `doc_tasks`, `client_roles`, `rates`: `created_at`, `updated_at`, `updated_by`; **no `deleted_at`**. `rate_currencies` / `user_invites` carry only `created_at` (no update path). `reimbursements` keeps its bespoke shape (`created_by` NOT NULL + `approved_by`/`approved_at`).
    - Tier 3 history/append-only — `assignment_rate_history`, `project_team_rate_history`, `performer_personal_data_history`, `project_team_notes`, `project_team_events`, `notifications`: one timestamp (`changed_at`/`saved_at`/`created_at` per table) + one creator FK (`changed_by`/`saved_by`/`created_by`); no `updated_*`, no `deleted_at` (rows immutable).
    - Tier 4 seed reference (no audit) — `prod_calendar`, `cbr_currencies`, `last_work_days`, `reimb_categories`, `onboard_systems`.
  - **New `idempotency_keys` table (G-15 resolved, see F-36)** included in the schema.
- **source**: data-model.md (entities, ENUMs, FK map), glossary; decisions.md G-07/G-10/G-11/G-14/G-15/G-19.
- **new** (extends existing `user`/`session`/`account`/`verification`).

### F-00b-shared-contracts
- **intent**: Zod schemas + TS types in `packages/shared` for every domain entity and API request/response, reused by Hono `zValidator` and the web client.
- **acceptance hints**: one source of truth per entity; ENUMs mirrored as Zod enums (incl. the two distinct payment/split status enums, the role enum `curator|fd|docrole`, RU/US org-form enums); money/date encoded consistently (string decimals); the performer camelCase↔snake_case mapping (G-07) lives here as the single serialization boundary (API camelCase ↔ snapshot snake_case keys); imported by both apps.
- **source**: data-model.md, decisions.md G-07/G-19, CLAUDE.md conventions.
- **new** (only Better-Auth user/session/account/verification Zod schemas exist today).

### F-00c-service-conventions
- **intent**: Cross-cutting service-layer conventions used by all CRUD features: optimistic `version` column + `If-Match` PATCH, **compound-guard** status updates (`UPDATE … SET status=$new, version=version+1 … WHERE id=? AND status=$from AND version=?` → 0 rows ⇒ 409 + current_state, INV-14), the **cross-aggregate `SELECT … FOR UPDATE` transaction** wrapper (INV-33) for any transition touching `payment_splits`+`monthly_entries` by `(month, dev_id)`, soft-delete vs hard-delete tiers, the 4-tier audit-column contract (G-11), `numeric`/Intl money rounding helpers.
- **acceptance hints**: a shared helper enforces 409 on version/status mismatch (INV-14); the same compound-guard pattern is used for both entry and split writes; cross-aggregate transitions open one `BEGIN … FOR UPDATE … COMMIT` that re-checks the guard inside the lock (closes the TOCTOU race on defer/split-delete); soft-deleted rows surface in history lists with `[Отключён]` suffix, not selectable for new ops; audit-column contract documented and applied per tier.
- **source**: data-model.md (INV-14, INV-24, INV-33, INV-35..38), decisions.md G-11/G-19, glossary (optimistic locking, NO CASCADE).
- **new**.

### F-00d-api-shell-rbac
- **intent**: REST API versioned under `/api/v1`, Hono `requireRole([...])` middleware on every protected route reading `c.get('user').role`, and **participant-curator** service-layer auto-scoping (G-01 resolved).
- **acceptance hints**:
  - Role flows from the session via Better-Auth `additionalFields.role` (G-14) — `c.get('user')?.role` is typed `'curator'|'fd'|'docrole'`. Protected route without an allowed role → 403; unauthenticated → 401.
  - **Disabled user = `banned` (G-14):** a banned user's session is rejected at the auth layer (logged out everywhere) with no per-route `is_active` check.
  - **Participant-curator scoping (G-01):** auto-filter `WHERE curator_user_id = self.id` on `monthly_entries` / `doc_tasks` / `reimbursements`, where `curator_user_id` derives from `project_team_members.curator_user_id` (INV-50), so each curator edits only their own payout bucket. **`assignments`, `clients`, `projects`, `project_team_members`, `timesheet_entries` are visible to ALL curators (no curator-filter)** — interchangeability; create/edit of those is open to any curator (shared "Настройка"/Projects modules). FD/DocRole see everything within their modules.
  - **Single role per user (G-06):** `user.role` is exactly one ENUM value (never an array); `notifications.for_role` filters on that single role. No multi-role.
  - `for_role` filter applied to notifications.
- **source**: rbac.md §2.1/§2.3/§2.5, BRD; questions.md G-01/G-06; decisions.md G-14.
- **extends-existing** (Better Auth session middleware in `app.ts` already sets `c.get('user')`; add role+scoping).

---

## Auth, users & access (UR-1..UR-3)

### F-01-login-rate-limit  (UR-1)
- **intent**: Email/password login with per-role default landing section and an **in-memory token-bucket** login rate-limit (G-13 resolved).
- **acceptance hints**: successful login routes curator→payments, fd→dashboard, docrole→performers (per-role default); session in HttpOnly cookie. **Rate-limit (G-13):** in-memory token-bucket Hono middleware keyed in a process-local `Map` (the Bun API is confirmed single-process — `Bun.serve` in one container, no cluster), no DB/Redis. Login limiter = **10/min/IP** mounted on the sign-in path → 11th attempt in a minute → `429` with `Retry-After` (15-min lockout window). Counters reset on process restart (documented, acceptable at ≤20 users); a code comment flags that multi-replica deployment must switch to a shared store.
- **source**: BRD UR-1, rbac.md §2.2/§2.5, data-model INV-46..49; decisions.md G-13.
- **extends-existing** (login UI + Better Auth email/password exist; add role-based redirect + rate-limit + lockout).

### F-02-invite-flow  (UR-2)
- **intent**: FD-only invite flow — one-time token (sha256 `token_hash` in `user_invites`, 7-day TTL) emailed via Resend; recipient previews token (public) and accepts by setting name+password (Better Auth register).
- **acceptance hints**: `POST /auth/invite` fd-only; **FD may assign any of the three roles, including another `fd` (G-05 — no single-FD constraint; FD = super-admin, multiple allowed)**; `GET /auth/invite/{token}` and `POST /auth/invite/accept` public-by-token; expired/used token → rejected; accept creates an active user with the assigned role (via `admin.createUser`/register + `setRole`); invite notification + email sent via the best-effort async email path (F-37).
- **source**: BRD UR-2, rbac.md §2.2, glossary, data-model `user_invites`; questions.md G-05.
- **new** (no invite scaffolding; Resend + register page exist to reuse).

### F-03-user-admin  (UR-3)
- **intent**: FD-only user management via the **Better Auth `admin` plugin** (G-14 resolved) — list users, change role (`admin.setRole`), disable (`admin.banUser`) / re-enable (`admin.unbanUser`), and a soft-delete with a guard.
- **acceptance hints**: `GET /users`, role/ban changes fd-only (admin plugin `adminRoles: ['curator']`? — NO: rbac scopes admin to FD; configure admin so only FD may call `admin.*`); banning a user invalidates active sessions (built-in). **`DELETE /users/{id}` 422 predicate (G-04 resolved):** block hard-delete (422) if the user is referenced as `curator_user_id` in ANY of `monthly_entries`, `clients`, `projects`, `project_team_members`; otherwise offer soft-delete (`deleted_at`, treat as inactive). NO CASCADE (INV-35) makes this mandatory. Soft-deleted user shown `[Отключён]` in historical lists.
- **source**: BRD UR-3, rbac.md §2.2/§2.3; questions.md G-04; decisions.md G-14.
- **new** (uses Better Auth `admin` plugin — enabled in F-00/auth config).

### F-04-password-recovery  (cross-cutting, §4 + UR-32)
- **intent**: Self-service password reset via email (Better Auth `verification`, ~30-min TTL), with `password_reset` notification/email through the best-effort async email path (F-37).
- **acceptance hints**: forgot→email link→reset works for all roles, self only; reset token single-use; uses `EMAIL_FROM` (F-37) as the from-address; ties into the notification email channel.
- **source**: BRD §4 + UR-32, rbac.md §2.2, data-model INV-47; decisions.md G-16.
- **extends-existing** (forgot/reset pages + `sendResetPassword` already wired; confirm TTL + wire notification/`EMAIL_FROM`).

---

## Clients, projects & teams (UR-4..UR-8) — shared Projects module (curator R/W all, G-01)

### F-05-clients-client-roles  (UR-4)
- **intent**: Clients (Заказчик) CRUD + per-client `client_roles` tariffs (UNIQUE `(client_id, role_name)`); `client_roles[]` live on the Client, not the Project.
- **acceptance hints**: duplicate role_name per client → 422; tariffs editable; soft-delete client; visible/editable to all curators (G-01 shared module).
- **source**: BRD UR-4, data-model, glossary hierarchy; questions.md G-01.
- **new**.

### F-06-projects-subprojects  (UR-5)
- **intent**: Projects CRUD with subprojects (jsonb), soft-delete; 3-level hierarchy Client→Project→Team→Member with drill-down card.
- **acceptance hints**: subprojects stored as jsonb; soft-deleted project hidden from new ops; visible to all curators (G-01 interchangeability).
- **source**: BRD UR-5, data-model, glossary; questions.md G-01.
- **new**.

### F-07-project-team-members  (UR-6)
- **intent**: Extended `project_team_members` model — own rate, linked performer, owner curator (`curator_user_id` NOT NULL — the payment-routing key per INV-50/G-01), rate history (compare point `YYYY-MM-15`), `version` for compound-guard, events.
- **acceptance hints**: rate history with `effective_from`/`effective_to`; `get_effective_member_rate` resolves by month-mid (`YYYY-MM-15`); soft-delete member; `version` increments on PATCH; `curator_user_id` is the routing source for synced `monthly_entries` (G-09/G-12).
- **source**: BRD UR-6, data-model (`project_team_members`, `project_team_rate_history`, INV-28/50), glossary; questions.md G-01.
- **new**.

### F-08-onboarding-system-access  (UR-7)
- **intent**: Per-member onboarding / system-access rows over fixed ENUM (Jira|Claude|Confluence|Zoom).
- **acceptance hints**: only ENUM systems selectable; access state tracked per member; seed `onboard_systems` (Tier-4, no audit columns).
- **source**: BRD UR-7, data-model (`project_team_system_access`, `system_access` enum, `onboard_systems` seed).
- **new**.

### F-09-member-notes-events  (UR-8)
- **intent**: 1:1 notes + append-only event feed per team member.
- **acceptance hints**: notes CRUD (`project_team_notes`, `created_by` NOT NULL/RESTRICT); events append to `project_team_events` (`event_type` enum, `created_by` NULL/SET NULL) and render as a feed (Tier-3 append-only, no `updated_*`).
- **source**: BRD UR-8, data-model; decisions.md G-11.
- **new**.

---

## Directories — DocRole (UR-9..UR-12)

### F-10-performers-pii-history  (UR-9)
- **intent**: Performers (Исполнитель / legal entity) registry with dual RU+US jurisdiction blocks held simultaneously; the 30 PII fields (G-07 column list) snapshotted as a **full object, not a diff** to `performer_personal_data_history.snapshot` jsonb on every change.
- **acceptance hints**:
  - A performer may hold RU-only, US-only, or both blocks simultaneously (FACT-013).
  - **Block-presence predicate (G-08 resolved):** `ru_block_present ⇔ org_form IS NOT NULL`; `us_block_present ⇔ us_org_form IS NOT NULL`. Classes: only-RU = `org_form NOT NULL AND us_org_form NULL`; only-US = `us_org_form NOT NULL AND org_form NULL`; both = both NOT NULL; neither = both NULL (treated as unconstrained branch, INV-11). These are the markers the split validator (F-19) uses — service-layer, no boolean flag column.
  - Any PII change writes a full 30-field snapshot (INV-42/43); snapshot JSONB keys are the 30 snake_case column names in the G-07 order (`saved_at`/`saved_by` per Tier-3).
  - GIN/trigram name search; soft-delete; org-form ENUMs per RU/US (`org_form_ru_performer`, `org_form_us_performer`).
- **source**: BRD UR-9, data-model (`performers`, `performer_personal_data_history`, INV-9..11/42/43), glossary FACT-013; decisions.md G-07/G-08.
- **new**.

### F-11-performer-contracts  (UR-10)
- **intent**: Performer contracts (performer + contractor + jurisdiction RU|US + `contract_exists` flag + template + date).
- **acceptance hints**: a contract with `contract_exists=true` and matching jurisdiction is mandatory to save a payment split (enforced in F-19 / guard G-c / INV-12, else 422); CRUD + list per performer.
- **source**: BRD UR-10, data-model (`performer_contracts`, INV-12), glossary; decisions.md G-19 (guard G-c).
- **new**.

### F-12-contractors  (UR-11)
- **intent**: Contractors (Плательщик / paying org) registry, single jurisdiction RU XOR US enforced by CHECK constraint, `ru_*`/`us_*` prefixed fields.
- **acceptance hints**: cannot populate both RU and US blocks (CHECK → violation/422); org-form ENUM per jurisdiction; soft-delete (Tier-1 master).
- **source**: BRD UR-11, data-model (`contractors`, INV-13), glossary.
- **new**.

### F-13-developers-directory  (UR-12)
- **intent**: Developers directory with trigram name search; developers link projects↔assignments↔team members; referenced by the new denormalized `monthly_entries.dev_id` (G-10).
- **acceptance hints**: GIN trigram search on name; soft-delete; referenced by assignments, team members, and `monthly_entries.dev_id` (ON DELETE RESTRICT).
- **source**: BRD UR-12, data-model (`developers`); decisions.md G-10.
- **new**.

---

## Assignments & effective rates (UR-13..UR-14)

### F-14-assignments  (UR-13)
- **intent**: Simplified `assignments` (dev↔project↔role) with UNIQUE `(dev_id, project_id, role)` (partial, not-soft-deleted), own rate + `rate_currency` + `payout_currency` + nullable contractor/performer refs; auto-created during `syncToPayments`. **`assignments` and `project_team_members` are INDEPENDENT aggregates (G-09): no FK, no 1:1 requirement** — they meet only inside `syncToPayments` on the natural tuple `(dev_id, project_id, role)`.
- **acceptance hints**:
  - Duplicate active `(dev_id, project_id, role)` → 422 (INV-1).
  - **Routing source-of-truth is two-tier (G-09):** `assignments.contractor_id`/`performer_id` are nullable **defaults**; `monthly_entries.performer_id` is seeded from the assignment (`contractor_id` is NOT a monthly column); the authoritative payer/performer for money actually paid are the NOT-NULL `payment_splits.contractor_id`/`performer_id` chosen by FD per split.
  - **Auto-create defaults during sync (G-12):** `role = client_role.role_name` (sentinel `'__synced__'` if `client_role_id` is NULL); `rate`/`rate_currency` from `get_effective_member_rate(member, month)` (rate_type collapsed `daily→monthly`); `payout_currency = client.default_currency ?? rate_currency`; `contractor_id = NULL` always (FD chooses later — never guessed); `performer_id` copied from member (may be NULL); on insert also **seed `assignment_rate_history`** in the same transaction `{rate, rate_currency, effective_from = YYYY-MM-01}` so `get_effective_assignment_rate` (INV-27) returns a row from month one.
  - Soft-delete; `assignment_rate_history` compare point `YYYY-MM-01`.
- **source**: BRD UR-13, data-model (`assignments`, `assignment_rate_history`, INV-1/27), glossary; decisions.md G-09/G-12.
- **new** (auto-create couples to F-23 sync).

### F-15-effective-rate-functions  (UR-14)
- **intent**: Two distinct effective-rate resolvers that must NOT be conflated: `get_effective_assignment_rate` (anchor `YYYY-MM-01`, for `monthly_entries`/`calc_payout`) and `get_effective_member_rate` (anchor `YYYY-MM-15`, with `effective_from`/`to` range, for timesheet grid & ProjectsView & sync auto-create defaults).
- **acceptance hints**: each function uses its own anchor date; names kept distinct (INV-29/FACT-020/CONFLICT-001); unit tests prove different results for the same member/month when histories diverge; `get_effective_member_rate` is the source for F-14 sync auto-create rate (G-12).
- **source**: BRD UR-14, data-model (INV-27/28/29), glossary; decisions.md G-12/G-21.
- **new**.

---

## Payments & splits (UR-15..UR-21)

### F-16-monthly-entries  (UR-15)
- **intent**: `monthly_entries` CRUD — UNIQUE `(month, curator_user_id, assignment_id)`; auto-copy prior month; edit-lock rules; **`curator_user_id` routed from `project_team_members.curator_user_id` (INV-50/FACT-006, participant-curator G-01)**, enabling multiple curators per dev each seeing/editing only their own entries. Carries the denormalized `dev_id` (G-10) used by all `(month, dev_id)` guards.
- **acceptance hints**:
  - Duplicate triple → 422 (INV-2); "copy prior month" seeds new month; curator sees only own entries (`WHERE curator_user_id = self.id`, G-01).
  - **Edit-lock (G-19 matrix D / INV-24 / FACT-018):** `worked`/`adjustment` editable **iff** `payment_status NOT IN ('payment_ready','paid')` **AND** zero `payment_splits` exist for `(month, dev_id)` (guard G-e). Once FD starts splitting, the curator loses the worked/adjustment edit even while status is `ready`.
  - `dev_id` set from the assignment at write; `(month, dev_id)` is the join key to `payment_splits` (no FK; service-layer integrity G-10): a split can never reference a different dev than its entry.
- **source**: BRD UR-15, data-model (`monthly_entries`, INV-2/24/50), rbac §2.3; questions.md G-01; decisions.md G-10/G-19.
- **new**.

### F-17-payment-status-workflow  (UR-16)
- **intent**: 5-status entry workflow `not_ready|ready|deferred|payment_ready|paid` (enum `payment_status`) driven by the consolidated **G-19 transition matrix** (E1–E12), curator + FD transitions, guards (G-a `is_rates_ready`, G-b `get_blocked_reason`), optimistic compound-guard (409 on version/status mismatch), and the cross-aggregate `FOR UPDATE` transaction for any transition touching splits.
- **acceptance hints**:
  - Curator `not_ready↔ready` only when `is_rates_ready(assignment, month)=true` (G-a: `rates[month].work_days > 0` AND every non-RUB rate in (`rate_currency`,`payout_currency`) `> 0`), else toggle disabled with `disabledHint` (E1/INV-16/23).
  - FD transitions to `payment_ready`/`paid` blocked while `get_blocked_reason(entry) ≠ null` (G-b: «Не выбран плательщик» / «Не выбран получатель» / «ЭДО не подписано») → 422 with reason (E6/E9/E11, INV-15/25).
  - FD never writes out of `not_ready` (INV-15); any (from,to) not in the matrix → 422 "invalid transition"; `paid → payment_ready` rollback sets linked `doc_tasks.status → pending` (INV-26, service-layer side-effect, E12).
  - Every status write uses the compound-guard `WHERE id=? AND status=$from AND version=?` → 0 rows ⇒ 409 + current_state.
- **source**: BRD UR-16, data-model (INV-14/15/16/23/25/26), rbac §2.4; decisions.md G-19.
- **new**.

### F-18-deferred-reserve  (UR-17 + UR-18)
- **intent**: Deferred payments (`deferred_to_month`, record stays in source month) and the "Резерв выплат" (Reserve) panel showing deferred amounts in their target month.
- **acceptance hints**:
  - **`defer` is an allowed curator transition on the curator's OWN entries (G-02 resolved):** explicit permission row added — Выплаты-defer = curator R/W (own), fd R/W (all). Curator may `not_ready→deferred` / `ready→deferred` (E3/E4) and un-defer `deferred→not_ready` (E5, also clears `deferred_to_month`); FD may also defer (E7).
  - **Defer-guard (G-d / INV-19):** defer allowed only if NO `payment_splits` for `(month, dev_id)` are in `payment_ready`/`paid` (else 422 «Нельзя отложить выплату при существующих готовых сплитах»); enforced inside the `FOR UPDATE` cross-aggregate txn (TOCTOU-safe).
  - Deferred record visible in the target month's Reserve panel.
- **source**: BRD UR-17/UR-18, data-model (INV-19), rbac §2.4, glossary; questions.md G-02; decisions.md G-19.
- **new**.

### F-19-payment-splits  (UR-20)
- **intent**: PaymentSplits (FD-only R/W) with jurisdiction validation and 4-status ENUM `paymentsplit_status` (no `deferred` — G-19): the **split transition matrix (S0–S7)** + split-save guard (G-c) + split-delete lock (G-d).
- **acceptance hints**:
  - **Split-save (S0 / guard G-c):** entry `payment_status NOT IN ('not_ready','deferred')` (INV-20) **AND** jurisdiction currency rules (INV-9/10/11 via the G-08 block-presence predicate: only-RU + contractor RU + currency≠RUB → 422; only-US + contractor US + currency=RUB → 422; both/neither/mismatch → all active month currencies allowed) **AND** a matching `performer_contracts` with `contract_exists=true` & matching jurisdiction exists (INV-12) — each failure 422 with its specific reason.
  - Status transitions S1–S6 via the same compound-guard (409 on mismatch); setting `deferred` → 422 at the enum/Zod layer (S7/INV-17).
  - **Split-delete / reset lock (G-d / INV-18 / `lockedForReset`):** `DELETE /payments/{dev}/splits?month=…` allowed only if NO split for `(month, dev_id)` is in `payment_ready`/`paid`, else 422.
  - `payment_splits.contractor_id` & `performer_id` are NOT NULL (the authoritative routing record, G-09); split's `dev_id` must equal the entry's denormalized `dev_id` (G-10).
- **source**: BRD UR-20, data-model (`payment_splits`, INV-9..13/17/18/20), rbac §2.4, glossary; decisions.md G-08/G-09/G-10/G-19.
- **new** (fd-only R/W).

### F-20-fd-payout-summary  (UR-19)
- **intent**: FD payout summary view — date range + multi-filter + group-by-developer + totals + generated payout-text.
- **acceptance hints**: `/payments?range=true` fd-only; filters compose; group-by-developer subtotals; copyable payout-text output.
- **source**: BRD UR-19, rbac §2.1.
- **new**.

### F-21-edit-lock-guards  (UR-21)
- **intent**: Expose the G-19 guards read-only via `GET /payments/{entry_id}/guards` for the UI to disable controls with hints.
- **acceptance hints**: endpoint returns `entry_edit_locked` (G-e), `get_blocked_reason` (G-b), `is_rates_ready` (G-a) `disabledHint` reasons, and `locked_for_reset`/defer-guard (G-d); drives StatusToggle / worked-edit disabling on the client.
- **source**: BRD UR-21, data-model (INV-24/25), rbac §2.4; decisions.md G-19.
- **new**.

---

## Timesheet (UR-22..UR-23)

### F-22-timesheet-grid  (UR-22)
- **intent**: Hours grid (member × day) per project-month, `timesheet_entries.days` jsonb; step 0.5, max 24/day; FT button = 8h per RF working day toggle; RF production calendar; sticky name column; overtime highlight.
- **acceptance hints**: invalid step/over-24 rejected; FT toggle fills/clears 8h on working days only (per `prod_calendar`, seed-only read reference — G-20); sticky first column; overtime cells highlighted; keyed off `project_team_members` + `get_effective_member_rate` (`YYYY-MM-15`); `work_hours = resolve_work_days(month) * 8` (INV-40), where `resolve_work_days` = `rates.work_days(>0) → prod_calendar[month] → UI-prompt` (G-20).
- **source**: BRD UR-22, data-model (`timesheet_entries`, `prod_calendar`, INV-40), glossary; decisions.md G-20.
- **new**.

### F-23-sync-to-payments  (UR-23)
- **intent**: `syncToPayments` — atomic, idempotent transfer of timesheet hours into `monthly_entries`, routed by member `curator_user_id` (INV-50/G-01), mandatory `Idempotency-Key`, single transaction with full rollback on error, skip `paid` entries, `SELECT … FOR UPDATE`; response `{created,updated,skipped,errors[]}`. Auto-creates missing `assignments` (+ seeded `assignment_rate_history`) per G-12/F-14.
- **acceptance hints**:
  - **Idempotency (G-15 resolved, F-36 table):** missing `Idempotency-Key` → 4xx; the handler does `INSERT … ON CONFLICT (key) DO NOTHING` into `idempotency_keys` (`scope='sync_to_payments'`, `request_hash`, `status='in_progress'`); first call runs the sync then `UPDATE … SET status='completed', response_json, status_code` and returns; a replay with the **same key + same `request_hash`** returns the stored `response_json`/`status_code` without re-applying; same key + **different** `request_hash` → 409; `status='in_progress'` concurrent replay → 409/425.
  - Any row error rolls back the whole transaction (INV-32/33), including any auto-created assignment (no orphans); `paid` entries skipped & reported in `skipped`; rows with NULL `client_role` surfaced in `errors[]` (sentinel role `'__synced__'`).
  - `worked` = (monthly) `round((totalHours/8)*100)/100`, (hourly) `totalHours`; new `monthly_entries` written with `curator_user_id = member.curator_user_id`, `performer_id = assignment.performer_id`, `payment_status='not_ready'`.
- **source**: BRD UR-23, data-model (INV-32/33/34/50), glossary; decisions.md G-09/G-12/G-15; questions.md G-01.
- **new**.

---

## Reimbursements (UR-24..UR-26)

### F-24-reimbursements-curator  (UR-24)
- **intent**: Curator reimbursement CRUD + state machine `pending→sent→approved|rejected|returned→paid` (no `ready`); categories ENUM (flight/hotel/food/fuel/equipment/representation/other).
- **acceptance hints**: only legal transitions allowed; curator sees/edits only own (`curator_user_id` participant-curator scoping, G-01); category required (`other` requires `other_text`).
- **source**: BRD UR-24, data-model (`reimbursements`, `reimb_category`, TR-3), glossary; questions.md G-01.
- **new**.

### F-25-reimbursements-fd  (UR-25)
- **intent**: FD approve/reject/return + `charge_target` (project|company) on reimbursements.
- **acceptance hints**: fd-only approve/reject/return/pay; **`charge_target` is MANDATORY on the transition to `approved` (G-18 resolved): 422 if not set when approving**; nullable in all other statuses; FD may set it in any status except `rejected` (UR-25); `reimbursement_returned`→curator notification+email fires (via F-37 async path); `payment_paid`→curator notification.
- **source**: BRD UR-25, data-model (`charge_target`, INV-44/45), rbac §2.1; questions.md G-18; decisions.md G-16.
- **new**.

### F-26-reimbursements-project-tab  (UR-26)
- **intent**: Reimbursements tab surfaced on the project card.
- **acceptance hints**: project card shows reimbursements filtered to that project; links to the curator/FD flows.
- **source**: BRD UR-26.
- **new**.

---

## Closing docs / EDO (UR-27..UR-28)

### F-27-doc-tasks  (UR-27)
- **intent**: `doc_tasks` auto-created for paid RUB payouts (UNIQUE triple); curator fills `task` + sets `doc_ready=ready`; DocRole forms docs (`/doc-tasks/{key}/form-docs`).
- **acceptance hints**: doc_task auto-created when a RUB payout hits `paid`; **DocRole access boundary (G-03 resolved):** DocRole has **read-only** on the curator-task view (`task`/`doc_ready`, "audit, all") and **R/W only** on the `form-docs` + `sign-edo` endpoints. Curator writes `task`/`doc_ready` (own entries); DocRole writes `status=done` + `edo_signed`. DocRole can form only when curator set `doc_ready=ready` with non-empty `task`. `paid → payment_ready` rollback resets `doc_tasks.status → pending` (INV-26, F-17/E12).
- **source**: BRD UR-27, data-model (`doc_tasks`, `doc_task_status`/`doc_task_ready`, INV-26), rbac §2.1/§2.4; questions.md G-03.
- **new**.

### F-28-edo-declarative  (UR-28)
- **intent**: Declarative EDO (DEC-014, no real provider — MVP) — `edo_enabled` (performer) + `edo_signed`/`edo_signedAt` (doc_tasks); blocks `payment_ready`/`paid` when an `edo_enabled` performer is unsigned (guard G-b); DocRole marks signature (R/W on `sign-edo`, G-03) only when `doc_tasks.status=done`, which auto-notifies+emails FD.
- **acceptance hints**: FD `payment_ready`/`paid` blocked unless `edo_signed=true` for `edo_enabled` performers (G-b, F-17); `sign-edo` allowed only when `doc_tasks.status=done` and only to DocRole (G-03); `edo_signed`→fd notification+email (F-37 async path). No Диадок/Контур/СБИС integration.
- **source**: BRD UR-28, rbac §2.4, glossary DEC-014; questions.md G-03; decisions.md G-16/G-19/G-21.
- **new**.

---

## Calc params & CBR rates (UR-29..UR-30)

### F-29-month-rates-currencies  (UR-29)
- **intent**: Per-month rates & active currencies — `rates` (workdays) + `rate_currencies` (rate/nominal/buy-spread/sell-spread), with manual CBR trigger updating only rate+nominal. Active currency = one FD added to `rate_currencies[month]`; only active currencies selectable as split payout currency.
- **acceptance hints**:
  - FD R/W, curator R; `convert_currency` applies buy (FOO→RUB) / sell (RUB→FOO) spreads, cross via RUB (INV-31); `calc_payout` monthly `(rate/work_days)*worked`, hourly `rate*worked`, RUB rounds to nearest 10 (INV-30); manual CBR trigger (`POST /rates/{month}/fetch-cbr`) updates `rate`+`nominal` only (spreads untouched).
  - **Seeding ownership / precedence (G-20 resolved):** `prod_calendar` & `last_work_days` are **seed-only** read references (never written at runtime). A `rates` row is **lazily upserted on first `GET /rates/{month}`** (`ON CONFLICT (month) DO NOTHING`, `work_days` DEFAULT `0`); the CBR fetch/cron also upsert the `rates` row but **must not touch `work_days`**. Read precedence via one `resolve_work_days(month)`: `rates.work_days (if row exists AND > 0) → prod_calendar[month].work_days → UNSET (UI prompt «задайте в Параметрах ФД»)`. `0` is treated as "unset" (matches `is_rates_ready` `> 0`), so lazy-create is idempotent.
- **source**: BRD UR-29, data-model (`rates`, `rate_currencies`, INV-30/31/39/40/41), glossary; decisions.md G-20.
- **new**.

### F-30-cbr-cron  (UR-30)
- **intent**: Bun-worker cron fetching CBR (ЦБ РФ) rates from `cbr-xml-daily.ru` daily 06:00 Europe/Moscow + last-work-day archival fetch; retry 3× exponential backoff; on failure → in-app notice + email to FD. Also hosts the `idempotency_keys` TTL sweep (F-36) and the notification email worker (F-37).
- **acceptance hints**:
  - Scheduled daily 06:00 MSK → `daily_json.js`; on the day equal to `last_work_days[currentMonth].last_work_day` → archive `archive/YYYY/MM/DD/daily_json.js`; success writes `rate_currencies.rate`+`nominal` (spreads untouched) and `rates.last_auto_fetch=NOW()` — never `rates.work_days` nor `prod_calendar` (G-20).
  - 3× exponential-backoff retry; fallback notice + FD email on exhaustion; no Redis/Celery.
  - **`cbr_currencies` 52-code seed (G-17 resolved):** seed by deriving `{code: CharCode, name: Name}` live from the `daily_json.js` `Valute` object at seed time (idempotent `ON CONFLICT (code) DO UPDATE SET name`), **inject `RUB` manually** («Российский рубль», feed omits RUB), with a committed static `CBR_CURRENCY_LIST` (`apps/api/lib/cbr/currency-list.ts` or `packages/shared`) used only if the feed is unreachable. «52» is a soft target (live feed ≈43–44/day ∪ static fallback); `cbr_currencies` is the picker dictionary only (rate/nominal live in `rate_currencies`).
- **source**: BRD UR-30, data-model (`cbr_currencies`, `last_work_days`), glossary; decisions.md G-17/G-20.
- **new**.

---

## Dashboard & notifications (UR-31..UR-32)

### F-31-fd-dashboard  (UR-31)
- **intent**: FD dashboard — totals by-currency, by-status, and EDO notifications.
- **acceptance hints**: `/dashboard` fd-only R; by-currency and by-status aggregates; EDO-pending surfaced; uses existing `chart`/`card` shadcn components.
- **source**: BRD UR-31, rbac §2.1.
- **new** (a placeholder `dashboard.tsx` exists; replace with real FD dashboard).

### F-32-notifications  (UR-32)
- **intent**: Append-only `notifications` filtered by `for_role` (single role per user, G-06); bell unread counter; 30-s polling; emails for key events dispatched via the async best-effort worker (F-37).
- **acceptance hints**: users see only own-role notifications (`for_role` = the user's single role, G-06); bell shows unread count; client polls every 30s (no WS/SSE); autocreate triggers fire on the 5 key events (edo_signed→fd, reimbursement_returned→curator, payment_paid→curator, invite→user, password_reset→user); emails dispatched via the F-37 worker (notification row is the durable queue / source of truth); notifications hard-deleted after 30-day retention (Tier-3 append-only `created_at`/`created_by`).
- **source**: BRD UR-32, data-model (`notifications`, INV-44/45), rbac §2.3, glossary; questions.md G-06; decisions.md G-16.
- **extends-existing** (Resend + email-component exist; notifications table/UI/polling are new).

---

## Newly-implied small features (from resolved technical gaps)

### F-36-idempotency-keys  (G-15)
- **intent**: New generic, persisted `idempotency_keys` table backing `syncToPayments` replay (and reusable for future mutating endpoints via `scope`).
- **acceptance hints**: schema = `key text PK`, `scope varchar(64) NOT NULL`, `request_hash text NOT NULL` (sha256 of method+path+client_id+month+body), `status varchar(16) NOT NULL DEFAULT 'completed'` (`in_progress|completed`), `response_json jsonb NULL`, `status_code smallint NULL`, `created_at timestamptz NOT NULL DEFAULT NOW()`; indexes PK(key) + `idx_idempotency_created (created_at)`. Persisted (not in-memory — Bun may restart). **24h TTL swept by the Bun worker** (`cleanup_idempotency_keys`, hourly/daily `DELETE … WHERE created_at < NOW() - INTERVAL '24 hours'`, F-30 host). Replay/concurrency semantics as in F-23.
- **source**: decisions.md G-15; BRD UR-23 (INV-32).
- **new**.

### F-37-email-config-failure-policy  (G-16)
- **intent**: From-address config + best-effort async email failure policy for all key-event emails.
- **acceptance hints**:
  - **`EMAIL_FROM` env (G-16):** add `EMAIL_FROM` to `packages/config/env.ts` (`z.string().min(1).default('noreply@example.invalid')` — REQUIRED override in prod), replace the two hardcoded `from:` literals in `apps/api/lib/auth.ts`, and surface it in `.env.docker.example` / `apps/api/.env.example` / `docker-compose.yml` next to `RESEND_API_KEY`. Templates stay inline via the existing `generateEmailHTML`/`email-component` helper (no template engine).
  - **Failure policy (G-16): best-effort, async, retried, never rolls back the originating transaction.** The notification row is the source of truth; the email is a side effect. Business write commits first; send is attempted after commit / enqueued. A failed send is caught, logged, and the row marked `email_status='failed'`/`pending`; the request still returns success. Worker retries **3× exponential backoff** (mirroring CBR ~1s/4s/16s jittered) via the notification-worker loop polling `pending`/`failed`; after the 3rd failure the row stays `failed` (manual re-send is the escape hatch). With `RESEND_API_KEY` unset, the lazy client throws → treated as a loud logged failure, system stays fully functional with email off. Key events: invite, password reset, edo_signed, reimbursement_returned, payment_paid.
- **source**: decisions.md G-16; BRD §4/UR-2/UR-25/UR-28/UR-32.
- **extends-existing** (`email.ts` lazy Resend client + `auth.ts` send sites + `env.ts` already exist; add `EMAIL_FROM` + worker retry policy).

---

## Cross-cutting UX & branding (project-context features, not a UR)

### F-33-app-shell-navigation
- **intent**: Authenticated app shell — sidebar + navigation, per-role menu, role-aware default landing, header with user menu + notification bell. Desktop-first (Chrome 100+/FF 100+/Safari 15+), no mobile-first responsive.
- **acceptance hints**: replaces the bare `__authenticated` `<Outlet/>` with a `sidebar`-based layout; menu items filtered by the user's single role (curator/fd/docrole); active-route highlight; uses existing shadcn `sidebar`/`navigation-menu`/`avatar`.
- **source**: project context (desktop-first, ru-RU), BRD per-role default sections, rbac matrix.
- **extends-existing** (shadcn `sidebar` component + `__authenticated` layout exist; shell is new).

### F-34-violet-theme-branding
- **intent**: Apply the standard shadcn **violet** theme tokens (replacing the current neutral/zinc base in `apps/web/src/index.css`) and product branding (logo, title) tuned to the Payroll Management tool.
- **acceptance hints**: `:root`/`.dark` token blocks reflect shadcn violet primary; chart palette aligned; product name/logo replace boilerplate; light/dark both coherent.
- **source**: explicit user request (standard shadcn violet theme), project branding context.
- **extends-existing** (`index.css` theme tokens + `logo.tsx` exist; retune to violet/product).

### F-35-ru-locale-formatting
- **intent**: ru-RU-only presentation — numbers, currency, and dates formatted via `Intl` (no i18n infrastructure). All UI copy in Russian.
- **acceptance hints**: money/dates rendered with `Intl.NumberFormat`/`Intl.DateTimeFormat` ru-RU; no i18n library added; single-locale strings inline.
- **source**: project context (ru-RU only, no i18n infra, Intl), BRD non-goals.
- **new** (formatting helpers; copy is Russian throughout).

---

## Out of scope (MVP non-goals — explicitly NOT features)

Recorded so breakdown does not plan them: multi-tenant / `tenant_id`; real EDO provider (Диадок/Контур/СБИС, phase 2 — MVP EDO is declarative, DEC-014); Telegram/Push/WhatsApp; localStorage import/migration (clean start + seed only); i18n infra; mobile-first responsive; SSR/SEO; HA/multi-AZ; WebSocket/SSE (notifications are 30-s polling); S3 / file uploads (metadata only); PII column encryption at rest (phase 2); general audit log (only `performer_personal_data_history`); Redis/Celery (in-memory rate-limit + Bun-worker cron only); multi-replica API (in-memory rate-limit + idempotency assume single process); separate `is_active` column (use Better-Auth `banned`); multi-role users (exactly one `user.role`, G-06); external v13 `REQUIREMENTS.md` dependency (the 4 inbox docs are authoritative, G-21).

---

## Feature count: 41 (4 foundation + 32 UR-derived + 2 newly-implied tech [F-36 idempotency_keys, F-37 email-config] + 3 cross-cutting UX/branding)

All 21 phase-3 gaps RESOLVED; `gaps.json` = `[]`.

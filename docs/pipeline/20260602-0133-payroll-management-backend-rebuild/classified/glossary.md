# Classification: glossary

- **type**: reference (glossary / domain dictionary)
- **scope**: cross-cutting — defines the ubiquitous language for the entire payroll management domain (hierarchy, roles, payments, splits, reimbursements, currencies, timesheets, document workflow, auth, and the tech stack). Touches nearly every feature area.
- **status**: reference (the doc self-declares `Статус: informational`; it is a supporting dictionary, not an authoritative requirements source)
- **source**: `inbox/glossary.md`

## Key points

### Roles & access model
- Four roles: **Куратор (curator)**, **ФД (fd)**, **DocRole (docrole)**, plus invited users.
- **Curator** enters time, manages own clients/projects/teams, fills doc tasks, handles reimbursements; sees only own assignments — but sees **all clients** (for interchangeability).
- **ФД (Financial Director)** manages calculation params, payment statuses, splitting, reimbursements, user invites; sees all curators' data; in MVP is effectively **super-admin**.
- **DocRole** maintains the performers/contractors directory, produces closing documents, marks EDO signatures.

### Hierarchy & entities
- Hierarchy: **Заказчик (Client) → Проект (Project) → Команда (Team) → Участник (Member)** — 3 levels + drill-down card. `client_roles[]` lives on the **Client**, not the Project.
- **Performer (Исполнитель)** = developer's legal entity (ИП/ООО/Самозанятый/ФЛ/LLC/Sole Proprietorship/INC/Other); can hold **both** an RU block and a US block of fields simultaneously (FACT-013).
- **Contractor (Плательщик)** = the paying org; exactly **one** jurisdiction (RU XOR US); fields prefixed `ru_*` or `us_*`.
- **Договор (Performer Contract)** = performer + contractor + jurisdiction + `contract_exists` flag + template + date. An existing contract (`contract_exists = true`) is **mandatory** to save a split.
- Two parallel member models: **Assignment** (simplified developer↔project↔role with rate + contractor, used in payments tables, auto-created from `project_team_members` on `syncToPayments`) and **Project Team Member** (extended: rate history, onboarding, 1:1s, event feed, `effective_from`).

### Payment lifecycle & statuses
- Payment statuses: **`ready`** (set by curator, requires `is_rates_ready = TRUE`), **`payment_ready`** (set by ФД, locks curator edits of `worked`/`adjustment`), **`deferred`** (with `deferred_to_month`, record stays in source month, shown in target month via "Резерв выплат").
- **Split (Payment Split)** status ENUM **excludes `deferred`** (FINDING-011); split save validated against jurisdictional rules + contract presence.
- **Reimbursement** has its own state machine `pending → sent → approved | rejected | returned → paid`, parallel to the main payment workflow; categories: flight/hotel/food/fuel/equipment/representation/other.
- **Маршрутизация выплат**: `monthly_entries` bound to the team member's `m.curator_user_id`, **not** `project.curator_user_id` — lets multiple curators run the same developer in one project.

### Rates & currencies
- **Active currency** = currency added by ФД to `rate_currencies` for a given month; only active currencies selectable as payout currency in SplitUI.
- **Spread**: `buy` applied FOO→RUB, `sell` applied RUB→FOO; stored as percentages in `rate_currencies`.
- **Jurisdiction** drives SplitUI currencies: RU↔RU = RUB only; US↔US = active non-RUB; mixed pairs = all active.
- **Effective Rate** has two distinct functions with different comparison anchors: `get_effective_assignment_rate` uses `YYYY-MM-01` (for `monthly_entries`); `get_effective_member_rate` uses `YYYY-MM-15` (for timesheet grid & ProjectsView).
- **PROD_CALENDAR** = RU `work_days` reference, fallback when ФД hasn't set `rates[month].work_days`.

### Timesheets & sync
- **Timesheet** = single member×day grid per project-month, stored in `timesheet_entries.days` as JSONB; **FT-button** toggle fills/clears 8h per working day.
- **`syncToPayments`** = atomic, idempotent "Timesheet → Payments" transfer of hours into `monthly_entries` routed by `m.curator_user_id`, with skip-policy for `paid` entries; requires **Idempotency-Key** header (FINDING-009).

### Document workflow (closing docs / EDO)
- **Doc Tasks** = closing-document tasks for RUB payments in `paid` status; auto-created, curator fills `task`, DocRole produces & marks.
- **ЭДО (EDO)** is **declarative in MVP** — flags `edo_enabled` (performer), `edo_signed`/`edo_signedAt` (doc_tasks); **no real provider integration** (Диадок/Контур/СБИС) in MVP (DEC-014).

### Concurrency & data integrity
- **Optimistic locking** via `version` column; PATCH accepts `If-Match: <version>`.
- **Compound-guard** = optimistic-locking pattern for status transitions (`UPDATE ... WHERE id=$id AND status=$expected_from AND version=$version`); mismatch → **409 Conflict** (FINDING-010).
- **NO CASCADE**: all FKs to `user.id` use `ON DELETE RESTRICT` (FINDING-020); deleting a curator with active records is forbidden — requires soft-delete or reassignment.
- **Soft-delete** via `deleted_at TIMESTAMP NULL` for master entities (user, developers, performers, contractors, clients, projects, assignments, project_team_members).

### Tech stack (matches repo CLAUDE.md)
- **Bun** runtime/package manager (one process serves Hono `/api` + React static); **Hono** backend with **Zod** validation; **Drizzle ORM** (schema in `packages/database`); **Better Auth** (email/password, `session`/`account`/`verification` tables, admin plugin); **Resend** transactional email; shared types via `packages/shared`.
- Background **scheduler (cron)** as a Bun worker (no Celery/Redis): **CBR fetch** from `cbr-xml-daily.ru` daily 06:00 Europe/Moscow + on `LAST_WORK_DAY`; **worker** also sends Resend email.
- **Invite-flow**: ФД emails a one-time token (TTL 7 days); recipient registers (name + password) via Better Auth.
- **Сессия**: server session in HttpOnly cookie, stored in DB; no Redis blacklist (revoked sessions removed/flagged in DB).

## Open questions

- **Status of finding/decision references is unresolved here.** The glossary cites FACT-013, FINDING-009/010/011/020, DEC-014 as settled, but the authoritative source defining these (a BRD/spec) must confirm they're current and not superseded. The gate should cross-check against the authoritative doc(s).
- **Curator visibility is stated two ways.** "Sees only own assignments/bucket" vs. "sees all clients (for interchangeability)" — need an explicit rule on which entities a curator can read vs. write across the hierarchy (clients all-visible, but assignments/buckets scoped).
- **Two parallel member models (Assignment vs Project Team Member) and two effective-rate functions** with different date anchors (`-01` vs `-15`) — is this intentional duplication for MVP, or tech debt to converge? Risk of divergent rates between the timesheet grid and payments table for the same member/month.
- **`deferred` semantics straddle two ENUMs**: it's a valid `payment_status` but explicitly excluded from the split status ENUM (FINDING-011). Need confirmation of how a deferred payment maps to (or blocks) split rows.
- **Routing by `m.curator_user_id` vs `project.curator_user_id`** — the glossary asserts the former; need to confirm there is no remaining code path relying on the project-owner routing.
- **EDO is declarative-only in MVP (DEC-014).** Scope boundary should be confirmed: are there partial provider hooks expected, or is the entire integration explicitly out of scope?
- **Better Auth version** — glossary describes capabilities but no version; repo CLAUDE.md pins v1.4.10 on both apps. Confirm alignment.
- This is a **reference** doc, not a requirements source — it must not be treated as authoritative for what to build; concrete requirements should come from the BRD/spec/prompt-plan in the same inbox.

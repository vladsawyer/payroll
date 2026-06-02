# Classified: data-model

- **type**: spec
- **scope**: Backend persistence layer — full PostgreSQL/Drizzle data model for the payroll management system (identity/access, client→project→developer hierarchy, assignments + project team, performers/contractors, monthly operations, seed reference tables, ENUMs, FK map, and business invariants).
- **status**: authoritative (header declares "Статус: v1.0 final"; derived from `08-technical-design.md` §4 + Architecture Refine Delta 2)
- **source**: `docs/pipeline/20260602-0133-payroll-management-backend-rebuild/inbox/data-model.md`

## Key points

### Platform / conventions
- PostgreSQL 17, Drizzle ORM with `drizzle-kit` migrations (`db:generate` / `db:migrate` / `db:push`).
- All IDs are `text` populated via `crypto.randomUUID()` (Better Auth compatible).
- All timestamps are `timestamptz` (UTC). ENUMs via `pgEnum` / `CREATE TYPE`.
- Money = `numeric(20,4)`; FX rates = `numeric(20,6)`; spread (percent) = `numeric(8,4)` (INV-41).

### Entities (≈30 tables)
- **Identity/Access**: `user` (Better Auth base + domain fields: `role`, `is_active`, soft-delete; no app-level `password_hash`), `user_invites` (token_hash sha256, 7-day TTL). Better Auth manages `session` / `account` / `verification`; self-service password reset uses Better Auth `verification` (~30 min TTL) — no `password_resets` table.
- **Hierarchy**: `clients`, `client_roles` (tariffs, UNIQUE `(client_id, role_name)`), `projects` (subprojects as jsonb), `developers` (GIN trigram name search).
- **Assignments + Team**: `assignments` (simplified dev↔project, UNIQUE `(dev_id, project_id, role)` where not soft-deleted), `assignment_rate_history` (compare point `YYYY-MM-01`), `project_team_members` (extended model, `version` for compound-guard), `project_team_rate_history` (compare point `YYYY-MM-15`), `project_team_system_access`, `project_team_notes`, `project_team_events`.
- **Performers/Contractors**: `performers` (ЮЛ; may hold RU + US blocks simultaneously, FACT-013), `performer_personal_data_history` (jsonb snapshot of 30 PERSONAL_DATA_FIELDS), `performer_contracts`, `contractors` (single jurisdiction RU XOR US via CHECK constraint).
- **Monthly ops**: `monthly_entries` (UNIQUE `(month, curator_user_id, assignment_id)`, FINDING-009), `timesheet_entries` (days jsonb), `doc_tasks`, `payment_splits` (status without `deferred`, FINDING-011), `rates`, `rate_currencies`, `reimbursements` (status without `ready`, TR-3), `notifications` (append-only, filtered by `for_role`).
- **Seed reference**: `prod_calendar`, `cbr_currencies` (52 codes), `last_work_days`, `reimb_categories`, `onboard_systems`.

### ENUMs (17)
- `user_role` (curator|fd|docrole), `payment_status` (incl. `deferred`), `paymentsplit_status` (NO `deferred`), `reimbursement_status` (NO `ready`), `doc_task_status`, `doc_task_ready`, `jurisdiction`, four `org_form_*` (RU/US × performer/contractor, FINDING-006), `rate_type`, `assignment_rate_type`, `event_type`, `system_access`, `reimb_category`, `charge_target`.

### Invariants (INV-1 .. INV-50) — load-bearing rules for the service layer
- **Uniqueness**: INV-1..INV-8 (unique indexes, several partial `WHERE ... IS NULL`).
- **Jurisdiction (FACT-012)**: INV-9..INV-13 — currency rules per RU/US blocks; `payment_splits` requires a matching `performer_contracts` with `contract_exists=true` (422 otherwise); contractors RU XOR US CHECK.
- **Status workflows**: INV-14 compound-guard on `payment_status` (version + expected_from, 409 on mismatch); INV-15 FD_TRANSITIONS table; INV-16 curator transitions; INV-17 splits have no `deferred`; INV-18..INV-20 defer/split locking cross-validations.
- **Pre-condition guards**: INV-23 `is_rates_ready`; INV-24 editing lock when payment_ready/paid or splits exist; INV-25 `get_blocked_reason`; INV-26 service-layer-only links.
- **Effective rate (CONFLICT-001 resolved by keeping both)**: INV-27 `get_effective_assignment_rate` (point `YYYY-MM-01`), INV-28 `get_effective_member_rate` (point `YYYY-MM-15`), INV-29 functions must stay distinct (FACT-020).
- **Financial formulas (FACT-019/ED-017)**: INV-30 `calc_payout` (monthly `(rate/work_days)*worked`, hourly `rate*worked`, RUB rounds to nearest 10), INV-31 `convert_currency` (buy/sell spread, cross via RUB).
- **Concurrency (FINDING-009/010)**: INV-32 `syncToPayments` single transaction, idempotency-key required, `paid` skipped, `SELECT ... FOR UPDATE`; INV-33/INV-34 transactional cross-aggregate and rate-change flows.
- **Soft-delete + FK ownership (FINDING-020)**: INV-35..INV-38 — all FKs to `user.id` are `ON DELETE RESTRICT` (NO CASCADE); soft-delete master entities; hard-delete transactional entities (notifications 30-day retention).
- **PII**: INV-42/INV-43 — auto snapshot of all 30 fields (full object, not diff) on any PII change.
- **Notifications**: INV-44/INV-45 — role-filtered; autocreate triggers (edo_signed, reimbursement_returned, payment_paid, invite, password_reset); email via Resend background worker.
- **Auth/sessions (Better Auth)**: INV-46..INV-49 — hashed invite tokens, built-in reset flow, HttpOnly cookie sessions invalidated on logout/disable (no Redis blacklist), app-level rate limiting (10/min/IP, 15-min block).
- **Payment routing (FACT-006)**: INV-50 — `monthly_entries.curator_user_id` comes from `project_team_members.curator_user_id` (not `projects.curator_user_id`), enabling multiple curators per developer/project, each seeing only their own entries.

## Open questions

- **N:M cardinality without FK (line 679)**: `monthly_entries` → `payment_splits` is "logically 1—N via `(month, dev_id)`" with **no direct FK**, only a composite-key link. This is a deliberate but fragile join; breakdown should confirm how referential integrity and cascade behavior are enforced for orphaned/mismatched splits.
- **`developers` 1—N `monthly_entries` "через JOIN assignments" (line 574)**: there is no direct `dev_id` on `monthly_entries`; dev linkage is only through `assignment_id`. Yet `monthly_entries.performer_id` exists directly and `idx_me_dev_month` is described as "через JOIN assignments" (i.e., not a real index on `monthly_entries`). Need to confirm whether a materialized/denormalized `dev_id` is required for the documented `(month, dev_id)` joins used by splits/defer logic (INV-18/19/20).
- **`performers` RU/US "block presence" detection (INV-9..INV-11)**: the model relies on "performer has only RU block / only US block / both" but there is no explicit boolean/flag column marking which blocks are populated — detection appears to be inferred from nullable field population. Breakdown should define the precise predicate (which fields determine "block present").
- **`assignments` vs `project_team_members` overlap**: two parallel dev↔project models exist (simplified `assignments` for Curator/FD views; extended `project_team_members` for team management). `monthly_entries` keys off `assignments`, but `timesheet_entries` keys off `project_team_members`. The relationship/sync between the two models (and whether an assignment must correspond to a team member) is not specified.
- **`assignments` has both `contractor_id`/`performer_id` AND `payment_splits` carries its own `contractor_id`/`performer_id`/`dev_id`**: source of truth for routing a payout (assignment-level defaults vs per-split overrides) is not stated.
- **Audit columns coverage**: several tables use the shorthand "created_at, updated_at, updated_by как выше" but the exact set differs (some include `deleted_at`, some don't, some add `created_by`). The canonical audit-column contract per table tier (master vs transactional vs history vs seed) should be pinned down before schema generation.
- **`INV-1` typo / index type**: line 688 says "Унreal-индекс" (garbled) — presumably "unique partial index". Worth a quick confirmation it is a partial unique index, not a non-unique one.
- **`rates` vs `prod_calendar` work_days precedence (INV-39)**: fallback chain is defined, but who/when seeds `rates[month]` vs reading `prod_calendar` (and the CBR cron interaction via `last_work_days`) is left to the service layer — scheduling/ownership unspecified here.
- **`charge_target` nullability**: `reimbursements.charge_target` is NULL-able with no stated rule for when it must be set (vs `category`/`other_text` which has an explicit rule). May need a validation invariant at breakdown.

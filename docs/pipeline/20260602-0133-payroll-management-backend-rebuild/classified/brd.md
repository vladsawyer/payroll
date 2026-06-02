# Classified: BRD.md

- **type**: BRD
- **scope**: Full payroll-management backend rebuild (greenfield) — auth/user-management, navigation, payments, reimbursements, closing-documents, settings/assignments, projects/teams, timesheet, FD payout-summary & splits, calc-parameters, CBR rate fetch, performers/contractors directories, dashboard, notifications. Covers UR-1..UR-32.
- **status**: authoritative (header reads "Статус: v1.0 final")
- **source**: `docs/pipeline/20260602-0133-payroll-management-backend-rebuild/inbox/BRD.md`

## Key points

### Context & goal
- Greenfield rebuild of a v13 single-user localStorage SPA into a **multi-user backend + DB** internal payroll tool for a distributed dev team.
- Preserves all v13 business invariants (formulas, statuses, jurisdiction rules, routing of payouts into the curator-member's bucket).
- Adds: authentication, invite-flow, email notifications.
- Dual jurisdiction domain: **RF (РФ) + US**, with automatic **CBR (ЦБ РФ)** exchange-rate loading.

### Roles (3)
- **curator** — manages assignments, enters hours (timesheet or direct), toggles payments to "ready", manages own clients/teams, fills closing-doc tasks, files reimbursements. Sees only own assignments (`curatorId` filter); Projects module is shared across curators for interchangeability.
- **fd** (Financial Director) — manages calc parameters (workdays, currencies, rates, spreads), payment statuses, splits between payers/legal-entities, reimbursement approval (with `chargeTarget`), user invites. Sees all curators' data.
- **docrole** (Document flow) — manages performers (RF+US) with PII history, contractors directory, forms closing docs for paid RUB payouts, marks EDO signature. Sees all curators' data; **no access to payments/reimbursements**.

### NFR (small-team profile)
- Up to 20 concurrent users; p95 CRUD latency ≤ 500 ms; availability 99% (no HA); RPO ≤ 24h, RTO ≤ 4h; daily PostgreSQL backup + WAL retention 7 days.

### Business metrics
- Payment cycle time ready→paid median ≤ 5 working days.
- Split jurisdiction-validation error rate < 5% of save attempts.
- Invite completion ≥ 90% within 7-day TTL.
- Closing-doc completeness ≥ 95% of paid RUB payouts get `docTask.status = done` same/next month.

### Tech stack signals (from requirements)
- **Better Auth** (server session in HttpOnly cookie), password recovery via email.
- **PostgreSQL** + JSONB columns (`timesheet_entries.days`, `performer_personal_data_history.snapshot`).
- **Bun worker cron** for CBR rate fetch; **Resend** for email; **Sentry** for error logging.
- REST API versioned `/api/v1/...`; polling-based notifications (every 30 s); no WebSocket/SSE.

### Functional scope (UR-1..UR-32 — 32 user requirements)
- **Auth & users**: UR-1 email/password login + per-role default section + rate-limit (10/min/IP → 15-min lockout); UR-2 invite-flow (token TTL 7d, hash in `user_invites`); UR-3 FD admin (list/disable/role-change, soft-delete guards).
- **Clients/projects/teams**: UR-4 clients + clientRoles (tariffs); UR-5 projects (soft-delete, subprojects); UR-6 project team members (own rate, performer, owner curator, rate history, events); UR-7 onboarding/system-access (fixed ENUM Jira|Claude|Confluence|Zoom); UR-8 1:1 notes + event feed.
- **Directories (DocRole)**: UR-9 performers with dual RF+US jurisdiction, 30 PII fields snapshotted to history JSONB on every change; UR-10 performer contracts (RU|US, `contract_exists`); UR-11 contractors single jurisdiction (RU XOR US, `ru_*`/`us_*` prefixes); UR-12 developers directory.
- **Assignments & rates**: UR-13 assignments with UNIQUE `(dev_id, project_id, role)`, auto-create on sync; UR-14 **two distinct effective-rate functions** (`get_effective_assignment_rate` by month-start vs `get_effective_member_rate` by month-mid with effective_from/to range) — names must not be confused.
- **Payments**: UR-15 monthly_entries CRUD (UNIQUE `(month, curator_user_id, assignment_id)`, auto-copy prior month, edit-lock rules); UR-16 5-status workflow (`not_ready|ready|deferred|payment_ready|paid`) with FD_TRANSITIONS table, `get_blocked_reason`, **optimistic compound-guard** `WHERE id=? AND status=? AND version=?` → 409 on mismatch; UR-17 deferred payments; UR-18 "Reserve" panel; UR-19 FD payout summary (range + multi-filter + group-by-developer + summary + payout-text); UR-20 PaymentSplits with jurisdiction validation (RU+RU→RUB only, US+US→non-RUB active, mixed→all active; contract must exist), 4-status ENUM (no `deferred`); UR-21 edit-lock guards exposed via `/payments/{entry_id}/guards`.
- **Timesheet**: UR-22 hours grid (member × day, JSONB days, step 0.5 max 24, FT button=8/workday toggle, RF production calendar, sticky name column, overtime highlight); UR-23 sync-to-payments with mandatory `Idempotency-Key`, single transaction, full rollback on error, skip `paid` entries, response `{created,updated,skipped,errors}`.
- **Reimbursements**: UR-24 curator CRUD + state machine `pending→sent→approved|rejected|returned→paid` (no `ready` status), categories ENUM; UR-25 FD approve/reject/return + `charge_target` (project|company); UR-26 reimbursements tab on project.
- **Closing docs / EDO**: UR-27 doc_tasks auto-created for paid RUB payouts (UNIQUE triple), DocRole forms docs; UR-28 declarative `edo_enabled`/`edo_signed` flag blocks payment_ready/paid when unsigned; no real EDO provider integration in MVP.
- **Calc params & rates**: UR-29 month rates (workdays, currencies, rate/nominal/buy/sell, manual CBR trigger updates only rate+nominal); UR-30 CBR cron (06:00 Europe/Moscow daily + last-work-day archival fetch, retry 3× exponential backoff, fallback in-app notice + email FD).
- **Dashboard & notifications**: UR-31 FD dashboard (by-currency, by-status, EDO-notifications); UR-32 notifications append-only with `for_role` filter, bell unread counter, email channel for key events (edo_signed→fd, reimbursement_returned→curator, payment_paid→curator, invite→user, password_reset→user), 30 s polling.

### Explicit Non-goals (MVP)
- Multi-tenant (single-tenant, no `tenant_id`); real EDO provider integration (Диадок/Контур/СБИС — phase 2); Telegram/Push/WhatsApp; localStorage import/migration (clean start + seed); i18n infra (ru-RU only); mobile / mobile-first responsive (desktop-first, Chrome 100+/Firefox 100+/Safari 15+); SSR/SEO; HA/multi-AZ (single VM docker-compose); real-time WebSocket/SSE (polling only); S3 file storage (no PDF/attachment upload, metadata only); PII column encryption at rest (phase 2); general audit log (only `performer_personal_data_history`).

## Open questions

1. **Source v13 REQUIREMENTS.md not in bundle.** Scope §4 says "полный функциональный объём v13 REQUIREMENTS.md" and the URs repeatedly cite `FR-*`, `FACT-*`, `FINDING-*`, `CONFLICT-*`, `DEC-*`, `TR-*` identifiers (e.g. FACT-006, FINDING-009, CONFLICT-001, DEC-014, §3.9 / Appendix D.17). These referenced documents are not present in `inbox/` — breakdown/research may need them or must treat the BRD as the sole authority.
2. **Performer PII field asymmetry (UR-9).** RF fields are unprefixed while US fields are "partially unprefixed" (`orgName`, `regAddress`, `beneficiary`, `swift`, `iban`, `usBankName`) vs prefixed `us*`. Called "намеренная асимметрия" but the exact prefixed/unprefixed split per field is only loosely enumerated — exact column naming needs confirmation against the missing ТЗ §3.9 / Appendix D.17.
3. **No explicit data model / ERD.** Table and column names are scattered across acceptance criteria (e.g. `monthly_entries`, `payment_splits`, `project_team_*`, `rate_currencies`, `prod_calendar`). No consolidated schema; relationships (FKs, cascade vs soft-delete) are implied, not specified.
4. **Password recovery (UR not numbered).** Mentioned in §4 ("password recovery через email") and §UR-32 (`password_reset` notification) but has no dedicated UR with acceptance criteria like login/invite do — flow details (token TTL, endpoints) unspecified.
5. **Split status vs monthly_entry status coupling.** UR-15 says worked/adjustment lock when `payment_splits` exist; UR-20 says monthly_entry must not be `not_ready`/`deferred` to save a split. The full ordering/precedence between entry-level status and split-level status across all transitions is not laid out as a single state table.
6. **Rate-limit scope (UR-1).** "серверный rate-limit на уровне приложения" 10/min/IP — no specification of storage (in-memory vs Redis vs DB) which matters for the single-VM, possibly multi-process deployment.
7. **Currency list authority (UR-29).** `CBR_CURRENCY_LIST` cited as "52 валюты" but the actual list is external; base currencies RUB/USD/EUR named. Source of the 52-entry list not provided.
8. **`syncToPayments` auto-assignment defaults (UR-13/UR-23).** When an assignment is auto-created during sync, the BRD does not specify which `rate`, `rate_currency`, `payout_currency`, `contractor_id` defaults are used — these are required NOT NULL-ish fields on `assignments`.
9. **Email deliverability / Resend config.** Resend named as provider but no spec for from-address, templates, retry on email send failure (distinct from CBR retry), or behavior when email send fails.
10. **Idempotency-Key retention (UR-23).** Mandatory header with "same result without re-apply" semantics, but no TTL/storage policy for the idempotency record.

# Pipeline INDEX

Cross-session registry of context. One row per ingested document. Agents read
this to share context across sessions; the intake phase appends to it.

| Session | Document | Type | Summary | Features / Epics |
|---|---|---|---|---|
| 20260602-0133-payroll-management-backend-rebuild | inbox/BRD.md | BRD | Greenfield multi-user backend rebuild of v13 single-user payroll SPA: dual RF+US jurisdiction, CBR rate cron, auth+invite, payments/splits/reimbursements/closing-docs workflows (UR-1..UR-32) | All 16 epics (see registry below); UR-1..3→payroll-efy, UR-4..8→payroll-v80, UR-9..12→payroll-eho, UR-13..14→payroll-n61, UR-15..18/21→payroll-b7w, UR-19..20→payroll-69n, UR-22..23→payroll-9f5, UR-24..26→payroll-9kq, UR-27..28→payroll-qh6, UR-29..30→payroll-jxv, UR-31..32→payroll-hzj |
| 20260602-0133-payroll-management-backend-rebuild | inbox/rbac.md | spec | Authorization spec: 3 roles (curator/fd/docrole, no admin — FD is super-admin), per-module permission matrix, curator data-scoping rules, Better Auth login/invite/user-mgmt endpoints, cross-role status-transition rules, and Hono requireRole + service-layer enforcement | payroll-879 (requireRole + participant-curator scoping); enforced across payroll-efy, payroll-b7w, payroll-69n, payroll-9kq, payroll-qh6 |
| 20260602-0133-payroll-management-backend-rebuild | inbox/glossary.md | reference | Domain glossary (RU/EN) defining ubiquitous language for the payroll system — roles, hierarchy, payment/split/reimbursement lifecycles, currencies & spreads, timesheets & syncToPayments, closing docs/EDO, concurrency (optimistic locking, NO CASCADE, soft-delete), and the Bun/Hono/Drizzle/Better Auth stack. | Reference for all epics; concurrency/audit conventions → payroll-ko7 |
| 20260602-0133-payroll-management-backend-rebuild | inbox/data-model.md | spec | Authoritative v1.0 PostgreSQL/Drizzle data model: ~30 tables (identity, client→project→dev hierarchy, assignments+team, performers/contractors, monthly ops, seed refs), 17 ENUMs, FK map, and 50 business invariants (INV-1..INV-50) | payroll-6qa (schema), payroll-7sm (contracts), payroll-ko7 (conventions/INV-14/24/33) |

---

## Epic / story registry — 20260602-0133-payroll-management-backend-rebuild

Created at breakdown (phase 4). 16 epics, 48 stories, 94 deps (93 blocks + 1 related), no cycles.
Foundation epics (payroll-6qa/7sm/ko7/879, P0) block every domain epic. Labels on every
issue: `pipeline-session:20260602-0133-payroll-management-backend-rebuild` + `feature:<bundle>`.

| Feature | Epic | Story | Title |
|---|---|---|---|
| F-00 | **payroll-6qa** | | Foundation: domain schema (Drizzle tables, enums, indexes, invariants) |
| | | payroll-w41 | Define 17 pgEnums |
| | | payroll-6yy | Schema: user extension + client/project/team hierarchy + FKs |
| | | payroll-qas | Schema: performers (30 PII) + history, contractors, developers, contracts |
| | | payroll-9uc | Schema: assignments, monthly_entries(dev_id), splits, timesheet, doc_tasks, reimbursements |
| | | payroll-3hm | Schema: seed refs + idempotency_keys + rates/rate_currencies |
| F-00b | **payroll-7sm** | | Foundation: shared Zod contracts + types (packages/shared) |
| | | payroll-314 | Zod enums + entity schemas mirroring Drizzle |
| | | payroll-9v6 | Performer camelCase↔snake_case serialization boundary (G-07) |
| F-00c | **payroll-ko7** | | Foundation: service-layer conventions (lock/guard/FOR UPDATE/audit/money) |
| | | payroll-3m4 | Compound-guard + optimistic-version helper (409) |
| | | payroll-x0n | Cross-aggregate SELECT…FOR UPDATE wrapper (month,dev_id) |
| | | payroll-0zq | Audit-tier + soft-delete + money/Intl rounding helpers |
| F-00d | **payroll-879** | | Foundation: API shell + RBAC middleware + participant-curator scoping |
| | | payroll-28w | requireRole + /api/v1 shell + banned-session rejection |
| | | payroll-2ky | Participant-curator auto-scoping (entries/doc_tasks/reimbursements) |
| F-01..04 | **payroll-efy** | | Auth, users & access |
| | | payroll-3qa | Role-based login redirect + token-bucket rate limit (F-01) |
| | | payroll-362 | FD-only invite flow (F-02) |
| | | payroll-drh | FD user administration + delete guard (F-03) |
| | | payroll-wt7 | Self-service password recovery (F-04) |
| F-05..09 | **payroll-v80** | | Clients, projects & teams (shared module) |
| | | payroll-7lo | Clients CRUD + per-client role tariffs (F-05) |
| | | payroll-ymx | Projects CRUD + subprojects + drill-down (F-06) |
| | | payroll-dfn | Extended project_team_members + rate history (F-07) |
| | | payroll-i9j | Onboarding / system-access ENUM (F-08) |
| | | payroll-w55 | Member notes + append-only event feed (F-09) |
| F-10..13 | **payroll-eho** | | Directories: performers, contracts, contractors, developers |
| | | payroll-05e | Performers dual RU+US PII + snapshot history (F-10) |
| | | payroll-1ho | Performer contracts (split-save gate, F-11) |
| | | payroll-34e | Contractors RU XOR US CHECK (F-12) |
| | | payroll-tpp | Developers directory + trigram search (F-13) |
| F-14..15 | **payroll-n61** | | Assignments & effective-rate functions |
| | | payroll-xob | Two distinct effective-rate resolvers (F-15) |
| | | payroll-tx7 | Assignments CRUD + auto-create + rate-history seed (F-14) |
| F-29..30 | **payroll-jxv** | | Calc params, currencies & CBR rate cron |
| | | payroll-4r8 | Per-month rates + active currencies + convert/calc (F-29) |
| | | payroll-e9r | Bun CBR cron + currency seed + idempotency sweep + email worker (F-30) |
| F-16..18,21 | **payroll-b7w** | | Payments: monthly entries, status workflow, defer/reserve, guards |
| | | payroll-8uk | monthly_entries CRUD + copy-prior + curator routing + edit-lock (F-16) |
| | | payroll-eg8 | 5-status workflow (G-19 matrix) + guards + compound-guard (F-17) |
| | | payroll-3xp | Deferred payments + Reserve panel + defer-guard (F-18) |
| | | payroll-2l5 | GET /payments/{id}/guards endpoint (F-21) |
| F-19..20 | **payroll-69n** | | Payment splits (FD R/W) + FD payout summary |
| | | payroll-1uy | PaymentSplits jurisdiction validation + 4-status matrix + guards (F-19) |
| | | payroll-2pp | FD payout summary (range/filters/group-by-dev/payout text) (F-20) |
| F-22..23 | **payroll-9f5** | | Timesheet grid + syncToPayments |
| | | payroll-cd8 | Timesheet hours grid (step/cap/FT/calendar/overtime) (F-22) |
| | | payroll-nat | syncToPayments idempotent atomic transfer + auto-create (F-23) |
| F-24..26 | **payroll-9kq** | | Reimbursements (curator CRUD + FD approve + project tab) |
| | | payroll-av7 | Curator reimbursement CRUD + state machine (F-24) |
| | | payroll-ubx | FD approve/reject/return + mandatory charge_target (F-25) |
| | | payroll-uwx | Reimbursements tab on project card (F-26) |
| F-27..28 | **payroll-qh6** | | Closing docs (doc_tasks) + declarative EDO |
| | | payroll-icw | doc_tasks auto-create for paid RUB + DocRole boundary (F-27) |
| | | payroll-58y | Declarative EDO: block on unsigned + DocRole sign + FD notify (F-28) |
| F-31,32,37 | **payroll-hzj** | | FD dashboard + notifications + email config & failure policy |
| | | payroll-52k | EMAIL_FROM config + best-effort async email policy + worker (F-37) |
| | | payroll-qfe | Append-only notifications (for_role/bell/polling/triggers) (F-32) |
| | | payroll-c85 | FD dashboard: totals by-currency/by-status + EDO pending (F-31) |
| F-33..35 | **payroll-0tg** | | App shell, violet theme/branding, ru-RU formatting |
| | | payroll-cjl | Authenticated app shell: sidebar + per-role nav + bell (F-33) |
| | | payroll-d9w | shadcn violet theme tokens + product branding (F-34) |
| | | payroll-7mk | ru-RU Intl formatting helpers (F-35) |

Note: F-36 (idempotency_keys) lands inside payroll-3hm (schema) + payroll-e9r (TTL sweep);
F-37 (email policy) is story payroll-52k under payroll-hzj and blocks the invite/recovery/
reimbursement-return/edo/notification email paths.

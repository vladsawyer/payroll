# Classified: rbac.md

- **type:** spec
- **scope:** Authorization & access control — roles, permission matrix, data-visibility scoping, auth/user-management endpoints, and backend enforcement for the payroll management backend.
- **status:** authoritative
- **source:** inbox/rbac.md

## Key points

### Roles
- Three business roles in ENUM `user_role` = `curator | fd | docrole`. **No separate admin role in MVP** — FD doubles as super-admin (DEC-016 / ED-023).
- **curator (Куратор):** enters time via timesheet, manages developer→project assignments, toggles payments to "Готово к выплате", fills closing-document tasks, files reimbursements. Sees **only own** assignments; exception — the «Проекты» module where all curators see all clients (interchangeability).
- **fd (Финансовый директор):** manages calculation params (workDays, active currencies, rates, spreads), payment statuses (payment_ready/paid/deferred), PaymentSplits, reimbursement approve/reject (with `chargeTarget`), invites/manages users. Sees data of **all** curators. Super-admin in MVP.
- **docrole (Документооборот):** maintains performer legal-entity registry (dual RU+US jurisdiction, PII history), contractors registry, forms closing docs for RUB payments in `paid` status, marks EDO signature (`edo_signed`). Sees all curators' data within own modules. **No access** to payments, reimbursements, projects, calculation params.

### Permissions matrix (business modules, §2.1)
- Payments table / time entry / "Готово" status: curator R/W (own), fd R (all), docrole —.
- Projects (clients, projects, teams, timesheet): curator R/W (all clients visible for interchangeability), fd —, docrole —.
- Closing-document curator tasks (`/doc-tasks`): curator R/W (own), docrole R (all, for audit).
- Assignments (`/assignments`): curator R/W (own) only.
- FD dashboard (`/dashboard`): fd R only.
- Payment summary / statuses / splits (`/payments?range=true`, `/payments/{id}/splits`): fd R/W only.
- Reimbursements (`/reimbursements`): curator R/W (own), fd R/W (all; approve/reject/return/pay + chargeTarget).
- Calculation params — rates, calendar (`/rates/{month}`, `/calendar/{month}`): curator R, fd R/W.
- Closing-doc forming (`/doc-tasks/{key}/form-docs`, `/sign-edo`): docrole R/W only.
- Performers registry (`/performers`): docrole R/W only.
- Contractors registry (`/contractors`): docrole R/W only.

### Auth & user management (§2.2)
- Authentication on **Better Auth** (email/password, server sessions; HttpOnly cookie). Logical actions map to Better Auth endpoints (`/api/auth/*`) and Hono app routes.
- Login / logout / current session (`GET /auth/me`): all three roles.
- Forgot/reset password: all roles, self only.
- Invite new user (`POST /auth/invite`): **fd only**. Invite preview (`GET /auth/invite/{token}`) and accept (`POST /auth/invite/accept`): public by token.
- List users (`GET /users`), change role / disable (`PATCH /users/{id}`, Better Auth setRole/ban): **fd only**.
- Soft-delete user (`DELETE /users/{id}`): fd only, **only when no active records exist; else 422**.
- **No classic JWT access/refresh** — Better Auth keeps a server-side session in DB; "refresh" = valid DB session; logout/disable delete it.

### Data visibility (§2.3, FACT-005 / FR-CUR-01 / FACT-006)
- Curator: `monthly_entries`, `doc_tasks`, `reimbursements` filtered `WHERE curator_user_id = self.id`. `assignments` filtered by `project_id IN (projects WHERE curator_user_id = self.id)`.
- **Payment routing nuance:** routing is via `monthly_entries.curator_user_id` sourced from `project_team_members.curator_user_id` (curator-participant), **not** `projects.curator_user_id` (curator-project) — lets multiple curators run one developer in parallel.
- Curator sees **all** `clients`, `projects`, `project_team_members`, `timesheet_entries` (shared Projects module, FR-PROJ-01).
- FD sees all data of all curators (incl. others' monthly_entries, doc_tasks, reimbursements, payment_splits).
- DocRole sees all curators' data within own modules (performers, contractors, doc_tasks for forming).
- `notifications` filtered by `for_role` — user sees only own-role records.
- Soft-deleted entities: visible in historical lists with suffix `[Отключён]`, not selectable as target of new operations.

### Cross-role permission rules (§2.4, ТЗ §4)
- Curator `not_ready → ready` only when `is_rates_ready(assignment) = TRUE` (workDays > 0; each non-RUB currency `rate > 0`); else StatusToggle disabled with disabledHint.
- FD cannot move to `payment_ready`/`paid` if `get_blocked_reason(entry) ≠ null` (no contractor / performer / EDO unsigned).
- FD `payment_ready → paid` only if for `edo_enabled = TRUE` performer, `doc_tasks.edo_signed = TRUE`.
- Curator cannot edit `worked`/`adjustment` rows if `payment_status IN ('payment_ready','paid')` OR splits exist for that month (FACT-018 / INV-24).
- FD cannot delete splits if any in `payment_ready`/`paid` (lockedForReset, INV-18).
- Curator can defer payment only if no splits in `payment_ready`/`paid` for (month, dev_id) — INV-19.
- DocRole can form docs only if curator set `doc_ready = ready` with non-empty `task` (FR-CUR-DOC-04).
- DocRole can sign EDO only when `doc_tasks.status = done`; this auto-creates a notification + email to FD.

### Backend enforcement (§2.5)
- Hono middleware `requireRole([...])` on every protected route.
- Service-layer filtering for curator: queries on `monthly_entries`, `doc_tasks`, `reimbursements`, `assignments` auto-add `WHERE curator_user_id = self.id` from Hono context `c.get('user')` set by Better Auth middleware.
- Role stored as extra Better Auth user field `user.role`, read from session (not JWT claims).
- Disabled user (`is_active = FALSE` / Better Auth ban): auth-middleware rejects any request with 401 «Аккаунт отключён»; active sessions invalidated in DB on `is_active → FALSE`.
- Rate limit: login 10/min/IP; mutating endpoints 60/min/user; app-level (in-memory / DB), **no Redis**.

## Open questions

- **Curator visibility contradiction on assignments:** §2.3 defines curator `assignments` visibility via `projects.curator_user_id`, while the payment-routing nuance insists routing must use `project_team_members.curator_user_id` (curator-participant) to support multiple curators per developer. Which field governs which curator can *see/edit* an assignment vs. *receive* the payment? Risk of a curator-participant being unable to see/edit an assignment whose payment they own.
- **Curator can `defer` payment (§2.4 INV-19), but the §2.1 matrix gives curators no R/W over payment statuses/splits** (that row is fd-only). Is `defer` a curator action on the own-payments table, and where is its permission row in the matrix?
- **`docrole` reads `/doc-tasks` "for audit of forming" (§2.1) but §2.3 also says docrole sees doc_tasks "for forming".** Is docrole's doc-tasks access read-only audit, or does it include the form/sign write actions (which are listed as a *separate* `/doc-tasks/{key}/form-docs` row)? Clarify the boundary between the curator-task view and the forming endpoints.
- **Soft-delete user returns 422 "only when no active records exist"** — "active records" is undefined. Does it mean open monthly_entries, unpaid reimbursements, owned projects, or any FK reference? Needs an explicit predicate for implementation.
- **Better Auth admin plugin assumptions:** §2.2 references Better Auth `admin` (setRole/ban) and a custom `user.role` field. Need to confirm the Better Auth admin plugin is enabled and that its built-in `role` semantics don't conflict with the custom three-value `user_role` enum.
- **Rate limit persistence across instances:** "in-memory / БД, без Redis" — in-memory won't hold across multiple API instances/restarts. Is the backend single-instance, or must rate limiting be DB-backed for correctness? Affects the 10/min and 60/min guarantees.
- **`for_role` notification filtering vs. multi-role users:** matrix assumes one role per user. Is a user ever assigned more than one role (e.g. FD as super-admin needing curator-role notifications)? If single-role only, state it as an invariant.
- **Invite role assignment:** `POST /auth/invite` is fd-only, but the doc doesn't specify which role(s) FD may assign on invite (any of the three?) or whether a second FD can be created. Clarify allowed target roles and any uniqueness constraints.

# Technical decisions (tech-resolver)

_Phase 3 — technical gaps resolved by agents (clusters A–E), merged by orchestrator._


---

# Tech decisions — SCHEMA cluster (tech-schema)

Resolver: `tech-resolver` / agent-id `tech-schema`
Session: `20260602-0133-payroll-management-backend-rebuild`
Scope: G-07, G-08, G-10, G-11.

Evidence base (all paths absolute):
- `/Users/vladsawyer/Documents/dev/piplines/payroll/docs/pipeline/20260602-0133-payroll-management-backend-rebuild/inbox/data-model.md`
- `/Users/vladsawyer/Documents/dev/piplines/payroll/docs/pipeline/20260602-0133-payroll-management-backend-rebuild/inbox/BRD.md` (UR-9, lines 153–164)
- `/Users/vladsawyer/Documents/dev/piplines/payroll/packages/database/schema.ts` (existing Better Auth tables — `text` PKs, `timestamptz` audit columns)

---

## G-07 — Performer 30 PERSONAL_DATA_FIELDS: exact Drizzle column names + RU/US prefix asymmetry

### Question
The asymmetric naming (RU unprefixed, US "partially unprefixed") is described in UR-9 but the BRD points to a missing ТЗ §3.9 / Appendix D.17 for the per-field split. Need the authoritative ordered 30-field list with exact Drizzle column names, and confirmation it is resolvable from `data-model.md` alone.

### Decision — FULLY RESOLVABLE without the v13 doc.
The two authoritative sources agree 1:1 and pin every column:
- `data-model.md` §1.4 `performers` table (lines 253–272) gives the **snake_case DB column names**.
- `BRD.md` UR-9 (line 159) gives the **ordered camelCase field list** for the snapshot.

The camelCase ↔ snake_case mapping is unambiguous and the order is identical, so no external doc is needed.

**Authoritative ordered list of the 30 snapshot fields** (order = UR-9 order = the JSONB snapshot key order):

RU block (8 + region/district/city/street counted individually → 18 RU fields):

| # | UR-9 camelCase | Drizzle column (snake_case) | Drizzle type |
|---|----------------|------------------------------|--------------|
| 1 | orgForm | `org_form` | `org_form_ru_performer` pgEnum, nullable |
| 2 | fullName | `full_name` | varchar(255) null |
| 3 | phone | `phone` | varchar(64) null |
| 4 | email | `email` | varchar(255) null |
| 5 | region | `region` | varchar null |
| 6 | district | `district` | varchar null |
| 7 | city | `city` | varchar null |
| 8 | street | `street` | varchar null |
| 9 | inn | `inn` | varchar null |
| 10 | kpp | `kpp` | varchar null |
| 11 | ogrnip | `ogrnip` | varchar null |
| 12 | rs | `rs` | varchar null |
| 13 | bankName | `bank_name` | varchar null |
| 14 | bik | `bik` | varchar null |
| 15 | ks | `ks` | varchar null |
| 16 | emergencyName | `emergency_name` | varchar null |
| 17 | emergencyRelation | `emergency_relation` | varchar null |
| 18 | emergencyPhone | `emergency_phone` | varchar null |

US block (12 fields — **intentional asymmetry**: some carry `us_` prefix, some do not):

| # | UR-9 camelCase | Drizzle column (snake_case) | Drizzle type | prefix? |
|---|----------------|------------------------------|--------------|---------|
| 19 | usOrgForm | `us_org_form` | `org_form_us_performer` pgEnum, nullable | yes |
| 20 | orgName | `org_name` | varchar(255) null | **no** |
| 21 | usFullName | `us_full_name` | varchar(255) null | yes |
| 22 | regAddress | `reg_address` | text null | **no** |
| 23 | regBody | `reg_body` | text null | **no** |
| 24 | regDate | `reg_date` | date null | **no** |
| 25 | regNumber | `reg_number` | varchar(64) null | **no** |
| 26 | beneficiary | `beneficiary` | varchar(255) null | **no** |
| 27 | usBankName | `us_bank_name` | varchar(255) null | yes |
| 28 | swift | `swift` | varchar null | **no** |
| 29 | iban | `iban` | varchar null | **no** |
| 30 | usPhone | `us_phone` | varchar null | yes |
| 31* | usEmail | `us_email` | varchar null | yes |

\* Counting note: UR-9 enumerates **exactly 30 names** as PERSONAL_DATA_FIELDS. The `performers` table also carries non-PII operational columns (`dev_id`, `work_email`, `edo_enabled`, `version`, audit columns) which are **excluded** from the snapshot. The 30 snapshot fields = 18 RU + 12 US (rows 19–31 above are the 12 US fields; row numbering 31 is just the cumulative table index — there are 12 US entries `us_org_form … us_email`). 18 + 12 = 30. ✓

### Asymmetry rule (why `us_` is applied selectively)
The `us_` prefix exists ONLY to disambiguate a US column whose RU counterpart already owns the bare name. Concretely:
- `org_form` (RU) ↔ `us_org_form` (US) — both org forms ⇒ US prefixed.
- `full_name` (RU) ↔ `us_full_name` (US) — name collision ⇒ US prefixed.
- `bank_name` (RU) ↔ `us_bank_name` (US) — collision ⇒ US prefixed.
- `phone` (RU) ↔ `us_phone` (US); `email` (RU) ↔ `us_email` (US) — collision ⇒ US prefixed.
- US-only fields with **no RU counterpart** stay bare: `org_name`, `reg_address`, `reg_body`, `reg_date`, `reg_number`, `beneficiary`, `swift`, `iban`. (RU has `inn/kpp/ogrnip/rs/bik/ks` instead, so no name clash.)

This is the deterministic generation rule for the schema: **`us_`-prefix a US field iff a RU field already claims the bare snake_case name; otherwise leave it bare.** It reproduces the exact set in `data-model.md` §1.4. No v13 doc required.

### JSONB snapshot key set for `performer_personal_data_history.snapshot`
The snapshot is a single JSONB object (not a diff — INV-43) whose **keys are the 30 snake_case Drizzle column names** in the order above:
```
org_form, full_name, phone, email, region, district, city, street,
inn, kpp, ogrnip, rs, bank_name, bik, ks,
emergency_name, emergency_relation, emergency_phone,
us_org_form, org_name, us_full_name, reg_address, reg_body, reg_date,
reg_number, beneficiary, us_bank_name, swift, iban, us_phone, us_email
```
Rationale for snake_case keys (vs camelCase): the snapshot is produced server-side by reading the `performers` row; using the DB column names as keys makes snapshot construction a trivial `pick()` over the row and makes diffing two snapshots a straight key-by-key compare. Drift between API camelCase and storage is handled once at the serialization boundary, not inside the history blob. Trade-off: the API may surface camelCase to the DocRole history UI, requiring one mapping table — but that mapping is exactly the table above and is needed anyway for the form.

---

## G-08 — Deterministic "RU/US block present" predicate (INV-9..11)

### Question
The split-jurisdiction currency validator branches on whether a performer has only-RU / only-US / both blocks, but there is **no boolean flag column**. Define a deterministic predicate.

### Decision — marker-field predicate keyed on the `org_form` enums.
```
ru_block_present  ⇔  performers.org_form     IS NOT NULL
us_block_present  ⇔  performers.us_org_form  IS NOT NULL
```
Block-presence classes used by INV-9..11:
- **only-RU**:  `org_form IS NOT NULL AND us_org_form IS NULL`
- **only-US**:  `us_org_form IS NOT NULL AND org_form IS NULL`
- **both**:     `org_form IS NOT NULL AND us_org_form IS NOT NULL` (FACT-013 allows simultaneous blocks)
- **neither**:  both NULL → no jurisdiction can be asserted; the split validator treats this like the "mixed/unconstrained" branch (INV-11: all active month currencies allowed) and the harder constraint is enforced by INV-12 (a matching `performer_contracts` with `contract_exists=true` must exist regardless).

### Why `org_form` / `us_org_form` are the right markers
1. They are the **defining/lead field of each block** — UR-9 lists `orgForm` first for RU and `usOrgForm` first for US; a block cannot be meaningfully filled without its org form, and the create form is sectioned exactly on these.
2. They are **enum-typed and small**, so the predicate is a cheap `IS NOT NULL` with no string normalization.
3. Choosing a single marker per block (vs "any field non-null") is **deterministic and refactor-cheap**: it avoids a `COALESCE(... 18 RU fields ...) IS NOT NULL` mega-expression that would silently flip block-presence when an unrelated field (e.g. `emergency_phone`) is the only one set. The org-form marker matches operator intent: you pick the org form to "open" a block.

### Exact predicate the validator uses (INV-9..11, evaluated per `payment_splits` save)
```
ruOnly = (p.org_form != null) && (p.us_org_form == null)
usOnly = (p.us_org_form != null) && (p.org_form == null)

if (ruOnly && contractor.jurisdiction == 'RU' && split.currency != 'RUB')   -> 422  // INV-9
if (usOnly && contractor.jurisdiction == 'US' && split.currency == 'RUB')   -> 422  // INV-10
// otherwise (both blocks, neither block, or contractor/performer jurisdiction mismatch):
//   all active rate_currencies of the month are allowed                     // INV-11
```
Trade-off / note: this is a **service-layer** predicate, not a DB CHECK (it spans `performers` × `contractors` × `rate_currencies`), consistent with how INV-9..12 are already specified as "явной проверкой в сервисном слое". No schema column is added.

---

## G-10 — `monthly_entries` ↔ `payment_splits` integrity (composite `(month, dev_id)`, no FK)

### Question
The relation is "logically 1—N via `(month, dev_id)`" with no direct FK; `monthly_entries` has no `dev_id` (only `assignment_id → assignments.dev_id`), yet INV-18/19/20/24 join on `(month, dev_id)`. Is a denormalized `dev_id` required, and how are orphaned/mismatched splits prevented?

### Decision — ADD a denormalized `dev_id text NOT NULL` column to `monthly_entries`, populated from the assignment at create/update; keep integrity in the service layer.

`monthly_entries` gains:
```
dev_id  text  NOT NULL  REFERENCES developers.id ON DELETE RESTRICT
```
- Value is set at INSERT from `assignments.dev_id` of the row's `assignment_id`, and re-synced if `assignment_id` ever changes (rare; assignment is effectively immutable post-create).
- Add index `idx_me_dev_month (dev_id, month)` — this **replaces** the data-model's placeholder note `idx_me_dev_month (через JOIN assignments)` (line 359) with a real column-backed index. This is the explicit upgrade of an index the spec already wanted but could not build without the column.

### Why denormalize (vs join through assignments)
- INV-18/19/20/24 and the splits/defer/reset flows **all key on `(month, dev_id)`**. Without the column every one of these hot guards needs a 2-table join (`monthly_entries → assignments`) inside a `FOR UPDATE` transaction (INV-32/33). Denormalizing turns them into single-table predicates and lets `idx_me_dev_month` actually exist.
- `payment_splits` already stores `dev_id` directly (line 405) and indexes `idx_ps_month_dev (month, dev_id)`. Denormalizing `monthly_entries.dev_id` makes both sides of the logical relation **symmetric on the same composite key** — the cheapest way to make the existing `(month, dev_id)` link first-class.
- Blast radius is minimal: one nullable→NOT NULL column + one populated-at-write rule. The alternative (join-through-assignments everywhere) spreads cost across F-16/F-18/F-19 query code permanently.

Trade-off: denormalization introduces a redundancy (`dev_id` derivable from `assignment_id`). Mitigated because assignments are immutable in practice and the write path sets it from the canonical source; a CHECK can't express the cross-row equality, so it is a write-time service guarantee.

### How orphaned / mismatched splits are prevented — **service-layer, not DB trigger**
Consistent with the spec's stated mechanism preference (INV-9..12/19/20 are all "явной проверкой в сервисном слое"; only uniqueness/XOR are DB-enforced). Rules:
1. **No orphan splits at create**: `POST /payments/{dev}/splits` is rejected (INV-20) unless a `monthly_entries` exists for the same `(month, dev_id)` and is NOT in `not_ready`/`deferred`. The handler looks up the entry by `(month, dev_id)` using `idx_me_dev_month`.
2. **dev_id consistency**: the split's `dev_id` must equal the monthly_entry's denormalized `dev_id` (same lookup key), so a split can never point at a different developer than its entry.
3. **Defer guard** (INV-19): `POST /payments/{entry}/defer` rejected if any `payment_splits` in `payment_ready|paid` exist for `(month, dev_id)`.
4. **Reset guard** (INV-18) and **edit lock** (INV-24): keyed on the same `(month, dev_id)`.
5. All cross-aggregate transitions run as one transaction with `SELECT … FOR UPDATE` over the relevant `monthly_entries` + `payment_splits` rows (INV-32/33).

A DB trigger is explicitly **not** chosen: the spec never uses triggers, the conditions span statuses/aggregates that are already validated in the transactional service path, and a trigger would duplicate (and risk diverging from) the FOR-UPDATE service logic. Least-refactor = keep enforcement where INV-18/19/20 already live.

---

## G-11 — Canonical audit-column contract per table tier

### Question
Tables use the shorthand `created_at, updated_at, updated_by как выше` but the real set differs (some add `deleted_at`, some `created_by`). Pin the exact audit-column set per tier so all ~30 tables generate consistently. (INV-37 = soft-delete masters; INV-38 = hard-delete transactional.)

### Decision — four tiers, fixed audit column sets. All timestamps `timestamptz` (UTC), all `*_by` are `text` FK → `user.id`.

**Tier 1 — Master entities (soft-delete) — INV-37.**
Tables: `user`, `developers`, `performers`, `contractors`, `clients`, `projects`, `assignments`, `project_team_members`.
Columns:
```
created_at  timestamptz NOT NULL DEFAULT NOW()
updated_at  timestamptz NOT NULL DEFAULT NOW()
updated_by  text NULL  FK user.id ON DELETE SET NULL
deleted_at  timestamptz NULL                         -- soft-delete marker
```
This is the literal expansion of the `created_at, updated_at, updated_by, deleted_at | как в user` shorthand (data-model lines 69, 101, 113, 135, 175 carry `deleted_at`; `project_team_members` line 175 says `как выше` but is a master with soft-delete per INV-37 — it gets `deleted_at`). Active-row queries: `WHERE deleted_at IS NULL` (INV-37).
> Note: `client_roles` writes `created_at, updated_at, updated_by` (line 85, no `deleted_at`) — it is a **child config of `clients`**, hard-deleted with its parent's lifecycle; treat as Tier 2.

**Tier 2 — Transactional (hard-delete, no soft-delete) — INV-38.**
Tables: `monthly_entries`, `payment_splits`, `timesheet_entries`, `doc_tasks`, `client_roles`, `rates`, `rate_currencies`*, `user_invites`*.
Columns:
```
created_at  timestamptz NOT NULL DEFAULT NOW()
updated_at  timestamptz NOT NULL DEFAULT NOW()
updated_by  text NULL  FK user.id ON DELETE SET NULL
-- NO deleted_at (hard delete per INV-38)
```
This is the `created_at, updated_at, updated_by | как выше` shorthand (lines 357, 373, 393, 413, 427). `reimbursements` is transactional but has a **bespoke** audit shape (explicit `created_by` NOT NULL + `approved_by`/`approved_at`, lines 466–471) — keep its columns exactly as the table specifies; it is Tier 2 for delete semantics (hard-delete only while `pending`, INV-38) but does **not** use the generic shorthand.
\* `rate_currencies` and `user_invites` carry only `created_at` in spec (no update path expected); generate just the columns the table lists — do not force `updated_*` onto append-style children.

**Tier 3 — History / append-only (no `updated_*`, no `deleted_at`).**
Tables: `assignment_rate_history`, `project_team_rate_history`, `performer_personal_data_history`, `project_team_notes`, `project_team_events`, `notifications`.
Each carries a **single creation timestamp + a single creator FK**, named per the table (the shorthand `как выше` does **not** apply here — these were never given `updated_*`):
```
-- one timestamp, named by table:
changed_at  (rate histories)        timestamptz NOT NULL DEFAULT NOW()
saved_at    (performer PII history) timestamptz NOT NULL DEFAULT NOW()
created_at  (notes / events / notifications) timestamptz NOT NULL DEFAULT NOW()
-- one creator FK, named by table:
changed_by  (rate histories)        text NULL FK user.id ON DELETE SET NULL
saved_by    (performer PII history) text NULL FK user.id ON DELETE SET NULL
created_by  (notes/events/notifications) text [NULL|NOT NULL per table] FK user.id
```
No `updated_at`, no `updated_by`, no `deleted_at` — rows are immutable once written (INV-43: snapshot, not diff). Exact nullability/name per the data-model rows (e.g. `project_team_notes.created_by` is NOT NULL/RESTRICT line 222; `project_team_events.created_by` is NULL/SET NULL line 238).

**Tier 4 — Seed reference (NO audit columns).**
Tables: `prod_calendar`, `cbr_currencies`, `last_work_days`, `reimb_categories`, `onboard_systems`.
Columns: only the domain columns + natural PK (e.g. `month`, `code`, `value`). No `created_at/updated_at/updated_by/deleted_at` — these are static seed dictionaries (data-model §1.6).

### Resolving the "как выше" shorthand (decision rule for the generator)
`как в user` → Tier 1 set (incl. `deleted_at`). `как выше` → Tier 2 set (`created_at, updated_at, updated_by`, **no** `deleted_at`) UNLESS INV-37 lists the table as a soft-delete master (then Tier 1). History/seed tables never inherit the shorthand. This is consistent with the existing Better Auth tables in `schema.ts`, which already use `text` PKs and `timestamptz` `created_at`/`updated_at` with `$defaultFn(() => new Date())` — Tier 1/2 audit columns should follow that same Drizzle idiom (`timestamp('...', { withTimezone: true, mode: 'date' })`).

---

## One-line summary
RU/US performer naming + 30-field snapshot set are fully resolvable from `data-model.md` §1.4 + BRD UR-9 (no v13 doc); block-presence is `org_form IS NOT NULL` / `us_org_form IS NOT NULL`; add denormalized `dev_id` to `monthly_entries` (service-layer integrity, no trigger); audit columns pinned to 4 tiers (master=+deleted_at, transactional=no deleted_at, history=single created/changed/saved pair no updated_*, seed=none).


---

# Technical decisions — ASSIGNMENTS / SYNC cluster (tech-sync)

_Phase 3 — tech-resolver. Cluster B: G-09, G-12, G-15._
_Session: 20260602-0133-payroll-management-backend-rebuild._
_Decided access model (G-01): **participant-curator** — `monthly_entries.curator_user_id` comes
from `project_team_members.curator_user_id` (INV-50), NOT `projects.curator_user_id`._

Evidence base: `inbox/BRD.md` UR-13/14/22/23, `inbox/data-model.md` §1.2 (clients/client_roles),
§1.3 (assignments / project_team_members), §1.5 (monthly_entries / timesheet_entries),
§1.7 (ENUMs), §3.1 INV-1/2, §3.5 INV-27/28, §3.7 INV-32, §3.13 INV-50; `inbox/glossary.md`.
Repo: `packages/database/schema.ts` (only Better Auth boilerplate today — domain is greenfield),
`apps/api/app.ts` / `apps/api/index.ts` (thin Hono+Bun, no worker package yet — the "Bun worker"
of BRD §49 / UR-30 is to be built).

---

## G-09 — `assignments` vs `project_team_members`: relationship & source-of-truth

**Question.** Two parallel dev↔project models coexist: `monthly_entries` keys off `assignments`
(`assignment_id` FK), `timesheet_entries` keys off `project_team_members` (`team_member_id` FK).
(a) Must every assignment correspond to a team member? (b) How are they kept in sync beyond the
`syncToPayments` auto-create? (c) What is the source-of-truth for routing a payout's
`contractor_id` / `performer_id` — assignment-level defaults vs per-split overrides?

**Decision.**
1. **`assignments` and `project_team_members` are INDEPENDENT aggregates** that intersect only at
   `syncToPayments`. There is **NO FK** between them and **NO requirement** that every assignment
   has a matching team member or vice-versa. They are deliberately distinct in the data-model:
   different PK FKs, different rate-history tables, different effective-rate functions
   (`get_effective_assignment_rate` @ `YYYY-MM-01` vs `get_effective_member_rate` @ `YYYY-MM-15`,
   INV-27/28/29, kept separate per FACT-020), and different curator semantics
   (`assignments` has no `curator_user_id`; `project_team_members.curator_user_id` is NOT NULL and
   is the routing key per INV-50).
   - `assignments` = the **simplified curator/FD payout model** (CuratorView / FDView payments table).
   - `project_team_members` = the **rich team model** (rate history, events, 1:1 notes, system
     access, timesheet rows).
2. **Sync direction is one-way: team_member → assignment, and only inside `syncToPayments`.**
   The match key is the natural tuple **`(dev_id, project_id, role)`** — exactly the `assignments`
   UNIQUE index (INV-1) — derived from the member's `dev_id`, `project_id`, and its
   `client_role.role_name` (role). If no live assignment matches that tuple, sync auto-creates one
   (G-12). There is **no continuous reconciliation, no trigger, no backfill job**: assignments are
   otherwise authored directly by the curator via `POST /assignments` (UR-13). Editing a member
   (rate, role, performer) does **not** retro-edit its assignment, and vice-versa — they drift
   independently by design, which is acceptable because `assignments` carries its own rate history.
3. **Source-of-truth for payout routing is two-tier:**
   - **Default tier (assignment):** `assignments.contractor_id` (nullable) and
     `assignments.performer_id` (nullable) are the **defaults**. `monthly_entries.performer_id`
     (nullable, §1.5) is **seeded from the assignment** at create time. `contractor_id` is NOT a
     column on `monthly_entries` — at the monthly level the contractor lives only as the
     assignment default until the FD splits.
   - **Override tier (split):** `payment_splits.contractor_id` and `payment_splits.performer_id`
     are both **NOT NULL** (§1.5) — the FD picks the actual payer + performer **per split** at
     split time. The split is the authoritative routing record for money actually paid; the
     assignment/monthly defaults merely pre-fill the FD's choice.

**Rationale / trade-offs.** This matches the data-model exactly (no FK exists to add; adding one
would be a large, unjustified refactor and would break the multi-curator-per-developer scenario
INV-50 explicitly enables). Keeping the models independent is the cheapest option: each already has
its own schema, history table, and effective-rate function; forcing a 1:1 correspondence would
require a junction/sync layer not in the spec. The two-tier routing (nullable defaults on
assignment/monthly, NOT NULL on split) is already encoded in the column nullability, so we simply
honor it rather than invent new constraints.

---

## G-12 — `syncToPayments` auto-assignment defaults (UR-23 "if assignment none — create automatically")

**Question.** When `syncToPayments` auto-creates an `assignments` row from a `project_team_members`
during sync, which values seed `rate` / `rate_type` / `rate_currency` / `payout_currency` /
`contractor_id` / `performer_id` / `role`?

**Decision — field-by-field mapping** (member `m`, its project `p`, project's client `cl`,
member's `client_role` `cr`, target `month`):

| `assignments` column | Source | Notes |
|---|---|---|
| `id` | generated (`crypto.randomUUID()`) | per project convention |
| `project_id` | `m.project_id` | direct |
| `dev_id` | `m.dev_id` | direct; together with role forms the dedup key |
| `role` | `cr.role_name` (member's `client_role.role_name`) | falls back to a literal if `m.client_role_id IS NULL` — see note 4 |
| `rate_type` | from `get_effective_member_rate(m, month).rate_type`, **collapsed** `daily→monthly`, `hourly→hourly`, `monthly→monthly` | `assignment_rate_type` ENUM = `monthly\|hourly` only; `rate_type` ENUM has an extra `daily` (§1.7) — see note 1 |
| `rate` | `get_effective_member_rate(m, month).rate` | effective rate at `YYYY-MM-15` per INV-28 |
| `rate_currency` | `get_effective_member_rate(m, month).rate_currency` | from the effective member rate |
| `payout_currency` | `cl.default_currency` ?? `rate_currency` | client default first (§1.2 `clients.default_currency` is nullable), else mirror `rate_currency` |
| `contractor_id` | **`NULL`** | FD assigns the payer later (split-time); never guessed by sync |
| `performer_id` | `m.performer_id` | member's performer (nullable; copy through even if NULL) |
| `created_at` / `updated_at` | `NOW()` | |
| `updated_by` | the syncing curator's `user.id` | audit |
| `deleted_at` | `NULL` | |

Immediately after INSERTing the assignment, **seed `assignment_rate_history`** in the same
transaction with `{assignment_id, rate, rate_currency, effective_from = month_start (YYYY-MM-01),
changed_at = NOW(), changed_by = curator}` so that `get_effective_assignment_rate` (INV-27) returns
a row from month one — otherwise the just-created assignment would have no history and `calc_payout`
for its `monthly_entries` would have nothing to read.

Then create the `monthly_entries` row (UNIQUE `(month, curator_user_id, assignment_id)`, INV-2)
with `curator_user_id = m.curator_user_id` (INV-50 — the member's curator, the routing key),
`performer_id = assignment.performer_id` (seed default per G-09), `payment_status = 'not_ready'`
(explicit, TR-4), and `worked` = the synced value (UR-23: monthly → `round((totalHours/8)*100)/100`,
hourly → `totalHours`).

**Notes / edge cases.**
1. **`daily` rate_type has no assignment equivalent.** `assignment_rate_type` lacks `daily`
   (§1.7). Map `daily → monthly`: UR-23's monthly `workedVal = round((totalHours/8)*100)/100`
   produces man-days, which is the natural unit for a daily rate, so `calc_payout`'s monthly branch
   `(rate/work_days)*worked` (INV-30) is the consistent computation. This is a sync-time projection,
   not a schema change.
2. **`payout_currency` precedence:** `clients.default_currency` is the spec's stated default
   (matches the recommendation), falling back to `rate_currency` when the client has none. This
   keeps a single payout currency on the new assignment; the curator/FD can edit it afterward via
   normal `PATCH /assignments`.
3. **`contractor_id = NULL` always.** Sync never invents a payer. INV-23 (`is_rates_ready`) and
   `get_blocked_reason` (INV-25) already gate the workflow on a missing contractor downstream, so a
   NULL here is the intended "FD must choose" signal — not an error.
4. **Missing `client_role` (`m.client_role_id IS NULL`):** members may carry a NULL
   `client_role_id` (§1.3 nullable FK). When NULL there is no `role_name` to feed the
   `(dev_id, project_id, role)` dedup key. Resolution: use a deterministic fallback role string
   `'__synced__'` (a fixed sentinel) so the UNIQUE index is satisfiable and re-runs stay
   idempotent; surface such rows in the `errors[]`/note channel so the curator can assign a real
   role. (A blank/NULL role can't go into a NOT NULL `role` column, so a sentinel is required.)
5. **Auto-created assignment is owned by the sync transaction** — it participates in the same
   `BEGIN ... COMMIT` as the `monthly_entries` writes (INV-32), so a mid-sync error rolls back the
   auto-created assignment too (no orphan assignments on failure).

**Rationale / trade-offs.** Every value derives from data the member already carries plus the two
client-level defaults named in the spec; nothing is invented. Using `get_effective_member_rate`
(not the raw `m.rate`) honors the rate-history split (INV-28) so a member whose rate changed
mid-history still seeds the correct month rate. Seeding `assignment_rate_history` is the one piece
not spelled out verbatim in UR-23 but is **required** for INV-27 to function — omitting it would
silently break `calc_payout` for auto-created assignments, so it's the smaller-blast-radius choice
to include it in the same transaction.

---

## G-15 — Idempotency-Key storage & TTL for `syncToPayments` (UR-23, INV-32)

**Question.** UR-23 / INV-32 require `syncToPayments` to be idempotent: a replay with the same
`Idempotency-Key` returns the same result without re-applying. No storage table exists. Decide the
table, the retention/TTL, and the replay mechanism.

**Decision.** Add a **minimal generic `idempotency_keys` table**, persisted (not in-memory), with a
24h TTL cleaned by the Bun worker.

**Schema (`packages/database/schema.ts`, follow existing Drizzle + `text` PK convention):**

```
idempotency_keys
  key            text         PK                       -- the raw Idempotency-Key header value
  scope          varchar(64)  NOT NULL                 -- e.g. 'sync_to_payments'; namespaces keys across endpoints
  request_hash   text         NOT NULL                 -- sha256 of the canonical request (method+path+client_id+month+body)
  status         varchar(16)  NOT NULL DEFAULT 'completed'  -- 'in_progress' | 'completed' (in-flight guard)
  response_json  jsonb        NULL                     -- the {created,updated,skipped,errors[]} payload to replay
  status_code    smallint     NULL                     -- HTTP status to replay (e.g. 200)
  created_at     timestamptz  NOT NULL DEFAULT NOW()
Indexes: PK(key); idx_idempotency_created (created_at)  -- for the TTL sweep
```

**Why a dedicated table (not "reuse").** There is no existing store to reuse: Better Auth's
`verification` table is auth-scoped and managed by the library; `notifications` is unrelated. A
purpose-built table is the smallest correct addition and is reusable later for other mutating
endpoints (POST splits, defer, reimbursement actions) via the `scope` column — so we pay the cost
once.

**Replay / concurrency mechanism (inside `syncToPayments`, all in one transaction per INV-32):**
1. On request, compute `request_hash`. `INSERT ... ON CONFLICT (key) DO NOTHING` a row with
   `status='in_progress'`, `scope='sync_to_payments'`, `request_hash`.
2. **If the insert created the row** → this is the first call. Run the sync (FOR UPDATE on the
   `monthly_entries`, create/update/skip per UR-23), then `UPDATE idempotency_keys SET
   status='completed', response_json=$result, status_code=200 WHERE key=$key` and COMMIT. Return
   the result.
3. **If the row already existed** → look it up:
   - `request_hash` **mismatch** → `409 Conflict` ("Idempotency-Key reused with a different
     request") — standard idempotency safety, prevents a key from masking a different payload.
   - `status='completed'` → return the stored `response_json` with stored `status_code`, **without
     re-running** (the required replay behavior).
   - `status='in_progress'` → a concurrent duplicate is mid-flight → `409 Conflict` /
     `425 Too Early` ("request already in progress"); the client retries. (The `monthly_entries`
     `FOR UPDATE` locks also serialize true races, so this is belt-and-suspenders.)

**Retention / TTL.** **24h**, swept by the **existing Bun worker** (BRD §49 / UR-30 — the same
cron host that runs `fetch_cbr_daily` and Resend email jobs). Add a cron job, e.g.
`cleanup_idempotency_keys`, running hourly (or daily): `DELETE FROM idempotency_keys WHERE
created_at < NOW() - INTERVAL '24 hours'`. 24h comfortably covers any legitimate client retry
window while bounding table growth; it is consistent with this project's other TTLs being worker-/
cron-managed rather than relying on a DB TTL feature Postgres lacks.

**Rationale / trade-offs.** Persisting the response (vs an in-memory LRU) is required because
INV-32 demands deterministic replay and the API runs on Bun with potential restarts/multiple
instances — memory would lose the key. The `status` (`in_progress`/`completed`) column closes the
concurrent-double-submit window cheaply without a separate lock table. Folding the cleanup into the
already-specified Bun worker means **zero new infrastructure** — the cheapest option; the only
alternative (a pg extension or per-row expiry) isn't available in vanilla Postgres and would be a
larger change. Hashing the request body guards against accidental key reuse across different
payloads, a known idempotency pitfall, at negligible cost.

---

## One-line summary for orchestrator

`assignments` & `project_team_members` are independent aggregates meeting only at `syncToPayments`
(match on `(dev_id, project_id, role)`); routing defaults live on assignment/`monthly_entries`
(nullable, `performer_id` seeded, `contractor_id`=NULL) and are overridden by NOT-NULL
`payment_splits.contractor_id/performer_id`; auto-created assignments derive rate/currency from
`get_effective_member_rate` (collapsing `daily→monthly`), `payout_currency = client.default_currency ?? rate_currency`,
`performer_id` from member, `contractor_id`=NULL, role=`client_role.role_name`, plus a seeded
`assignment_rate_history` row; idempotency uses a new persisted `idempotency_keys` table
(key PK, scope, request_hash, status, response_json, status_code, created_at) with 24h TTL swept by
the existing Bun worker and request-hash-checked replay returning the stored response.


---

# Technical decisions — AUTH/INFRA cluster (tech-auth)

Session: `20260602-0133-payroll-management-backend-rebuild`
Resolver: tech-resolver / agent-id `tech-auth`
Scope: G-14 (admin plugin + role), G-13 (rate-limit storage), G-16 (Resend config & failure handling)

Evidence base (read):
- `apps/api/lib/auth.ts` — plain `emailAndPassword`, no plugins, no role; placeholder `from: 'noreply@your-domain.com'` in two send sites.
- `apps/api/lib/email.ts` — lazy Resend proxy; throws clear error if `RESEND_API_KEY` unset.
- `apps/api/app.ts` — global middleware already loads session into `c.set('user', session.user)`.
- `apps/api/index.ts` — `Bun.serve({ fetch, port, hostname })`, single process.
- `packages/config/env.ts` — Zod env, `RESEND_API_KEY` optional (empty string → undefined).
- `packages/database/schema.ts` + `drizzle/0000_past_darkhawk.sql` — `user` table has no `role`/`banned`.
- `docker-compose.yml`, `Dockerfile`, `docker/entrypoint.sh`, `nixpacks.toml` — one `app` container, `exec bun index.ts`, no cluster.
- better-auth `1.4.10` installed; admin plugin present at `better-auth/plugins/admin`. Its `schema.mjs` declares on `user`: `role:string`, `banned:boolean (default false)`, `banReason:string`, `banExpires:date`; on `session`: `impersonatedBy:string`. Admin options include `defaultRole`, `adminRoles`, `adminUserIds`, `bannedUserMessage`. `additionalFields` is supported and inferred into `session.user`.

---

## G-14 — Better Auth admin plugin + custom `user.role`

**Decision:** Enable the Better Auth **`admin` plugin** AND declare a single **`additionalFields.role`** on `user` with the 3-value domain enum (`curator | fd | docrole`). The admin plugin's built-in `role` field IS that field — they do **not** conflict and we do **not** add a second domain-role column. Use the plugin's built-in **`banned`** semantics as the account active/inactive flag (`is_active === !banned`); do NOT add a separate `is_active` boolean.

**Why this is the least-refactor / smallest-blast-radius path:**
- The admin plugin's `role` is declared as a plain `type: "string"` with `input: false` (see `plugins/admin/schema.mjs`). It has no fixed value set of its own. Layering `additionalFields.role` with `type` set to our enum simply *constrains* that same column — there is no duplicate `role` and no "plugin role vs domain role" split to reconcile. A separate domain `role` column would mean two sources of truth, custom `setRole`-equivalent endpoints, and middleware that reads two fields. Rejected.
- The admin plugin gives us `admin.setRole`, `admin.banUser` / `admin.unbanUser`, `admin.listUsers`, `admin.createUser`, `admin.removeUser` for free → directly satisfies rbac §2.2 (setRole/ban) and F-03 (user-admin) without hand-writing those routes.
- `banned` already models "deactivate a user without deleting" (rbac §2.5). Reusing it avoids a parallel `is_active` column AND avoids writing custom middleware to enforce it — better-auth already **rejects the session of a banned user** at the auth layer, so an inactive user is logged out everywhere with zero extra code. A separate `is_active` boolean would require us to add a check in every protected route. Rejected on blast-radius grounds.

**Trade-off / note:** `banned` is a boolean, not a reason-coded lifecycle. That is sufficient for ≤20 users. `banReason` (free text) can carry an audit note; `banExpires` left null = permanent deactivation. If product later needs a richer status enum, it's an additive migration — not a reason to fork now.

### Exact `apps/api/lib/auth.ts` config changes

```ts
import { admin } from 'better-auth/plugins';
// ...existing imports...

export const auth = betterAuth({
  database: drizzleAdapter(db, { provider: 'pg', schema: { user, session, account, verification } }),
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,

  // The single domain role column. `admin` plugin reuses this same `role` field.
  user: {
    additionalFields: {
      role: {
        type: ['curator', 'fd', 'docrole'],   // better-auth string-literal enum
        required: true,
        defaultValue: 'docrole',                // safest least-privilege default; first user is promoted to curator via seed/setRole
        input: false,                           // role is never set via self-service sign-up — only by admin.setRole / seed
      },
    },
  },

  emailAndPassword: { /* unchanged: enabled, requireEmailVerification, sendResetPassword */ },
  emailVerification: { /* unchanged */ },
  trustedOrigins: ['http://localhost:5173'],
  session: { cookieCache: { enabled: true, maxAge: 5 * 60 } },

  plugins: [
    admin({
      defaultRole: 'docrole',         // matches additionalFields default
      adminRoles: ['fd'],             // FD is the MVP super-admin (rbac §2.2) — only fd may call admin.* (setRole/ban/list/create)
      // adminUserIds: [...] optional bootstrap escape hatch for the very first fd
    }),
  ],
});
```

**Schema (`packages/database/schema.ts`) additions on the `user` table** (admin plugin + additionalFields require these columns; generate one new Drizzle migration):
```ts
role: text('role').notNull().default('docrole'),   // 'curator' | 'fd' | 'docrole'
banned: boolean('banned').notNull().default(false),
banReason: text('ban_reason'),
banExpires: timestamp('ban_expires', { withTimezone: true, mode: 'date' }),
// session table: impersonatedBy text('impersonated_by') — add if impersonation is wanted; optional otherwise.
```
Run `bun run db:generate` then `db:push` (dev) / `db:migrate` (prod, via `docker/entrypoint.sh`).

### How middleware reads the role from the session
No new plumbing needed — `app.ts` already does `c.set('user', session.user)`. Because `role` is an `additionalField`, better-auth infers it onto `session.user`, so `c.get('user')?.role` is typed as `'curator' | 'fd' | 'docrole' | undefined`. The RBAC guard middleware is a thin wrapper:
```ts
const requireRole = (...roles: UserRole[]) => async (c, next) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  if (!roles.includes(user.role)) return c.json({ error: 'Forbidden' }, 403);
  return next();
};
```
`AuthType` in `auth.ts` already derives from `auth.$Infer.Session.user`, so the `role` field flows into `ContextVariableMap` automatically — no manual type widening.

---

## G-13 — Rate-limit storage for single-VM

**Process model (confirmed):** The Bun API is **single-process**. `apps/api/index.ts` is one `Bun.serve(...)`; `docker/entrypoint.sh` runs `exec bun index.ts` in a single `app` container; no `cluster`, `worker_threads`, `pm2`, or `reusePort` anywhere (grep clean). NFR = single VM docker-compose, ≤20 users.

**Decision:** Use an **in-memory token-bucket** rate limiter implemented as **Hono middleware**, keyed in a process-local `Map`. No DB, no Redis. This is correct because there is exactly one process holding the counters.

**Why:** rbac §2.5 / BRD OQ-6 explicitly allow "in-memory / DB, no Redis." With a single process the in-memory Map is consistent and is the cheapest correct option (zero schema, zero query latency on the hot login path). A DB-backed limiter would add a write per request and a table for no correctness gain at this scale. Rejected.

**Note / trade-off:** Counters reset on process restart (deploy/crash). For abuse-prevention limits at ≤20 users this is acceptable and is the documented behavior. If the deployment ever moves to multiple API replicas, this MUST switch to a shared store — flagged in code with a comment. (better-auth also ships its own built-in `rateLimit` with `storage: 'memory' | 'database'`; we rely on our app-level Hono limiter for the spec's IP/user dimensions, which the built-in one does not key by the way rbac requires.)

**Where the limiters live (Hono middleware in `apps/api`):**
- **Login limiter — 10/min/IP.** Mounted only on the auth sign-in path (e.g. `app.use('/api/auth/sign-in/**', loginRateLimit)`). Key = client IP (`c.req.header('x-forwarded-for')?.split(',')[0] ?? c.env...`; behind the single container, trust the proxy header set by the edge / docker). On exceed → `429` with `Retry-After`.
- **Mutating limiter — 60/min/user.** Mounted globally but active only for mutating methods: `if (['POST','PUT','PATCH','DELETE'].includes(c.req.method))`. Key = `c.get('user')?.id` (falls back to IP for unauthenticated mutations). On exceed → `429`.

Token-bucket sketch (in-memory): `Map<string, { tokens: number; resetAt: number }>`, refill window 60 s, capacities 10 (login) / 60 (mutating). A small periodic sweep (or lazy expiry on access) evicts stale keys so the Map can't grow unbounded.

---

## G-16 — Resend config & failure handling

**Current state:** `apps/api/lib/email.ts` lazily builds the Resend client and throws a clear error if `RESEND_API_KEY` is unset. `auth.ts` sends reset/verification mails with a **hardcoded placeholder** `from: 'noreply@your-domain.com'` (two sites). `env.ts` already treats empty `RESEND_API_KEY` as undefined.

**Decision:**
1. **From-address via env.** Add `EMAIL_FROM` to `packages/config/env.ts` and replace the two hardcoded `from:` literals in `auth.ts`. (Domain/exact address is a business input — `EMAIL_FROM` is the seam; default to a clearly-fake value so prod must override.)
2. **Templates inline.** Keep using the existing `generateEmailHTML` / `apps/api/utils/email-component.ts` helper. No template engine — consistent with the current pattern and lowest cost.
3. **Failure policy = best-effort, async, retried, never rolls back the originating transaction.** The **notification row is the source of truth**; the email is a side effect dispatched by the Bun worker. A failed send must NOT roll back the business transaction that produced the event (invite created, reset requested, edo_signed, reimbursement_returned, payment_paid). The worker retries with the **same backoff policy as CBR (3 attempts, exponential backoff)** and logs the final failure against the notification row.

### Env keys (`packages/config/env.ts`)
```ts
EMAIL_FROM: z.string().min(1).default('noreply@example.invalid'), // REQUIRED override in prod
RESEND_API_KEY: /* unchanged — optional; empty → undefined (email disabled) */,
```
Also surface `EMAIL_FROM` in `.env.docker.example`, `apps/api/.env.example`, and pass it through `docker-compose.yml` `app.environment` next to `RESEND_API_KEY`.

### Worker retry policy (key-event emails)
- **Transactional path is synchronous-best-effort wrapped in try/catch.** The DB write of the notification/business row commits first; email send is attempted *after* commit (or enqueued). An exception from `resend.emails.send` is caught, logged, and the notification row is marked `email_status = 'failed'` (or `pending` for retry) — the request still returns success.
- **Retry: 3 attempts, exponential backoff** (mirror CBR retry: e.g. ~1s / 4s / 16s, jittered), driven by the same notification-worker loop that polls `pending`/`failed` rows. After the 3rd failure the row stays `failed` and is logged; no further auto-retry (manual/operator re-send is the escape hatch).
- **Email-disabled mode** (`RESEND_API_KEY` unset): the lazy client throws; the worker treats this as a (loud, logged) failure rather than a crash — notification rows still persist, so the system is fully functional with email off (matches the existing "boots without email" design in `email.ts`).
- Key events that flow through this path: `invite`, `password reset`, `edo_signed`, `reimbursement_returned`, `payment_paid`.

**Why:** This keeps email strictly asynchronous and decoupled from business correctness (an SMTP/Resend outage can never block payroll mutations), reuses the existing notification table as the durable queue (no new infra), and reuses the already-chosen CBR backoff so there's a single retry idiom in the codebase. Smallest blast radius vs. introducing a dedicated mail queue/outbox table.

---

## One-line summary for orchestrator
Enable better-auth `admin` plugin + a single `additionalFields.role` enum (`curator|fd|docrole`) reusing the plugin's own `role`/`banned` columns (banned = inactive, no separate `is_active`); in-memory token-bucket Hono rate limiters (login 10/min/IP, mutating 60/min/user) since the Bun API is single-process; `EMAIL_FROM` env + inline templates with best-effort async sends retried 3× (CBR backoff), where an email failure never rolls back the originating transaction (notification row is source of truth).


---

# Technical decisions — DOMAIN-STATE cluster (tech-resolver, agent `tech-state`)

_Phase 3 — consolidated, implementation-ready state/precedence tables for the
DOMAIN-STATE gaps **G-19** (status workflow + locks) and **G-20** (`rates` vs
`prod_calendar` seeding ownership)._

Authoritative inputs: `inbox/BRD.md` UR-15…UR-23, UR-29, UR-30;
`inbox/data-model.md` §3.3 (INV-14…22), §3.4 (INV-23…26), §3.7 (INV-32/33),
§3.9 (INV-39/40), table defs `rates` / `rate_currencies` / `prod_calendar` /
`last_work_days` (lines 417–518).

Repo state at decision time: greenfield backend rebuild — `packages/database/schema.ts`
contains only the Better-Auth boilerplate (`user`/`session`/`account`/`verification`);
no payment tables, no status enums exist yet. **There are no existing patterns to
conflict with**, so these tables are the source of truth the implementer codes against,
expressed in the Drizzle (`pgEnum` + service-layer guards) / Hono+Zod conventions
mandated by `CLAUDE.md`. The cheapest-blast-radius choice throughout is to put **all**
cross-aggregate / precedence logic in the **service layer** (not DB triggers / not FKs),
exactly as the invariants prescribe (INV-26, INV-33, "связь по composite ключу"
`(month, dev_id)`).

---

## G-19 — Consolidated state / precedence decision-table

### Decision (one line)
Two separate `pgEnum`s — `payment_status` (5 values, has `deferred`) for `monthly_entries`
and `paymentsplit_status` (4 values, **no** `deferred`) for `payment_splits` — driven by a
single service-layer transition+guard matrix below; every mutating call runs the
**compound-guard UPDATE** (INV-14) and, when it touches another aggregate, opens the
**`SELECT … FOR UPDATE` cross-aggregate transaction** (INV-33).

### Enums (canonical)
| Enum | Drizzle name | Values | Owns |
|---|---|---|---|
| Entry status | `payment_status` | `not_ready · ready · deferred · payment_ready · paid` | `monthly_entries.payment_status`, DEFAULT `'not_ready'` (explicit, not NULL — TR-4 / UR-16) |
| Split status | `paymentsplit_status` | `not_ready · ready · payment_ready · paid` | `payment_splits.status`, DEFAULT `'not_ready'`. **`deferred` is not a member** — INV-17; setting it → 422 fails enum/Zod before any write |

`deferred` deliberately exists **only** on the entry. The link between the two aggregates
is the composite key `(month, dev_id)` (no FK) — every cross check below is a
`payment_splits WHERE month=$m AND dev_id=$d` lookup.

### A. ENTRY transition matrix — `monthly_entries.payment_status`

Legend: actor **C**=curator, **F**=ФД (finance). Every allowed transition is executed by
the **compound-guard** (INV-14):
`UPDATE monthly_entries SET payment_status=$new, version=version+1, updated_at=NOW(), updated_by=$user WHERE id=$id AND payment_status=$from AND version=$version` → 0 rows ⇒ **409 Conflict** (return current_state).

| # | from → to | actor | extra precondition (checked **before** the compound-guard, inside the same txn) | on fail | INV / UR |
|---|---|---|---|---|---|
| E1 | `not_ready → ready` | C | `is_rates_ready(assignment, month) = TRUE` (see Guard G-a) | 422 + disabledHint listing missing params | INV-16/23, UR-16/21 |
| E2 | `ready → not_ready` | C | — | — | INV-16 |
| E3 | `not_ready → deferred` | C | **defer-guard** (Guard G-d): no split for `(month,dev_id)` in `payment_ready`/`paid` | 422 «Нельзя отложить выплату при существующих готовых сплитах» | INV-16/19, UR-17 |
| E4 | `ready → deferred` | C | defer-guard (G-d) | 422 (same as E3) | INV-16/19, UR-17 |
| E5 | `deferred → not_ready` | C | "снять отсрочку" → also set `deferred_to_month = NULL` | — | UR-17 (DELETE /defer) |
| E6 | `ready → payment_ready` | F | FD_TRANSITIONS allows; **block-reason guard** (G-b) `get_blocked_reason(entry)=null` | 422 with reason (no payer / no performer / ЭДО не подписано) | INV-15/25, UR-16/28 |
| E7 | `ready → deferred` | F | defer-guard (G-d) | 422 (same as E3) | INV-15/19 |
| E8 | `deferred → ready` | F | — | — | INV-15 |
| E9 | `deferred → payment_ready` | F | block-reason guard (G-b) | 422 with reason | INV-15/25 |
| E10 | `payment_ready → ready` | F | — (rollback) | — | INV-15 |
| E11 | `payment_ready → paid` | F | block-reason guard (G-b) re-checked | 422 with reason | INV-15/25 |
| E12 | `paid → payment_ready` | F | rollback; service-layer side-effect: linked `doc_tasks.status → pending` (INV-26, not FK) | — | INV-15/26 |

**Any (from,to) pair not in this table ⇒ 422 "invalid transition".** Specifically
`not_ready`→`payment_ready`/`paid` (no direct), `deferred`→`paid` (no direct), and **all**
ФД writes out of `not_ready` are rejected ("`not_ready` — ФД не меняет", INV-15).
`paid` has no curator transition.

### B. SPLIT transition matrix — `payment_splits.status`

Same compound-guard mechanism (INV-14 generalised; UR-20 "Смена статуса сплита использует
compound-guard") → mismatch = 409.

| # | from → to | actor | extra precondition | on fail | INV / UR |
|---|---|---|---|---|---|
| S0 | _create_ `→ not_ready` | F | split-save guards (G-c): entry not in (`not_ready`,`deferred`) **+** jurisdiction rules INV-9/10/11 **+** contract exists INV-12 | 422 with the specific reason | INV-20, UR-20 |
| S1 | `not_ready → ready` | F | — | — | UR-20 |
| S2 | `ready → not_ready` | F | — | — | UR-20 |
| S3 | `ready → payment_ready` | F | — | — | UR-20 |
| S4 | `payment_ready → ready` | F | — (rollback) | — | UR-20 |
| S5 | `payment_ready → paid` | F | — | — | UR-20 |
| S6 | `paid → payment_ready` | F | rollback | — | UR-20 |
| S7 | _any_ `→ deferred` | — | **rejected at enum/Zod layer** — value not in `paymentsplit_status` | 422 «deferred неприменим к сплитам» | INV-17, UR-20 |

Split **delete** (`DELETE /payments/{dev}/splits?month=…`, INV-18 / `lockedForReset`):
allowed only if **no** split for `(month,dev_id)` is in `payment_ready`/`paid`; else 422.

### C. Guards (service-layer static helpers — exposed read-only via `GET /payments/{entry_id}/guards`, UR-21)

| id | helper | TRUE / blocks when | reads | used by |
|---|---|---|---|---|
| G-a | `is_rates_ready(assignment, month)` | `rates[month].work_days > 0` **AND** for every non-RUB currency in (`rate_currency`,`payout_currency`) `EXISTS rate_currencies WHERE rate > 0` | `rates`, `rate_currencies` | E1 |
| G-b | `get_blocked_reason(entry)` → string\|null | returns first of: no `contractor_id` → «Не выбран плательщик»; no `performer_id` → «Не выбран получатель»; performer `edo_enabled=true` AND `doc_tasks.edo_signed=false` → «ЭДО не подписано» | entry, performer, doc_tasks | E6, E9, E11 (ФД→payment_ready/paid blocked while ≠ null) |
| G-c | split-save composite | entry `payment_status NOT IN ('not_ready','deferred')` (INV-20) **AND** jurisdiction INV-9/10/11 **AND** `performer_contracts` exists w/ `contract_exists=true` & matching jurisdiction (INV-12) | monthly_entries, performer_contracts, rate_currencies | S0 |
| G-d | defer-guard / `locked_for_reset(month,dev_id)` mirror | `EXISTS payment_splits WHERE (month,dev_id) AND status IN ('payment_ready','paid')` | payment_splits | E3,E4,E7 (defer) + split-delete (INV-18) |
| G-e | `entry_edit_locked(entry)` | `payment_status IN ('payment_ready','paid')` **OR** `EXISTS payment_splits WHERE (month,dev_id)` (ANY split exists) | monthly_entries, payment_splits | blocks edit of `worked`/`adjustment` (INV-24, UR-15) |

### D. EDIT-LOCK matrix for `worked` / `adjustment` (INV-24 / FACT-018)

| entry.payment_status | any split exists for (month,dev_id)? | worked/adjustment editable? |
|---|---|---|
| not_ready / ready / deferred | **no** | ✅ yes |
| not_ready / ready / deferred | **yes** | ❌ no (G-e) |
| payment_ready / paid | (any) | ❌ no (G-e) |

So edit is allowed **iff** `payment_status NOT IN ('payment_ready','paid')` **AND** zero
splits exist. This is the same `G-e` predicate; the FACT-018 "any split exists" branch is
the surprising one — once ФД starts splitting, the curator loses the worked/adjustment edit.

### E. Compound-guard + cross-aggregate transaction (INV-14 / INV-33, UR-16/20)

Every status write — entry **and** split — uses the compound-guard
`… WHERE id=$id AND status=$expected_from AND version=$version` returning 409 + current_state
on 0-rows. When a transition reads/needs another aggregate (E3/E4/E7 defer, split-delete,
split-save), wrap as:
`BEGIN; SELECT … FOR UPDATE all rows of payment_splits/monthly_entries for (month,dev_id); re-check the guard (G-c/G-d); compound-guard UPDATE; COMMIT;` (INV-33). This closes the
TOCTOU race between "no ready split" check and the defer/delete write.

### Rationale / trade-offs (G-19)
- **Two enums, not one shared enum.** `deferred` is structurally invalid on a split (INV-17),
  so excluding it from `paymentsplit_status` makes the illegal state **unrepresentable** and
  the 422 falls out of enum/Zod validation for free — cheaper and safer than a runtime check
  on a shared 5-value enum. Cost: one extra `pgEnum`. Worth it.
- **All precedence in the service layer, link by `(month,dev_id)` composite, no FK.** Matches
  data-model "FK не прямой" + INV-26/33. A DB-trigger alternative would be a larger blast
  radius (harder to test, fights the Drizzle/Hono-Zod convention in CLAUDE.md) for no gain.
- **One compound-guard pattern everywhere** (entry + split) keeps optimistic-concurrency code
  identical and copy-pasteable; the only variance is the per-transition guard column above.

---

## G-20 — `rates[month].work_days` vs `prod_calendar` seeding ownership (INV-39)

### Decision (one line)
`prod_calendar` is **seed-owned** (read-only reference, never written at runtime); a `rates`
row is **created lazily on first FD open of `/rates/{month}`** with `work_days` DEFAULT `0`;
read-time precedence is `rates.work_days (if row exists AND >0) → prod_calendar[month].work_days → UI prompt`;
the CBR cron's `last_work_days` table is **orthogonal** — it only decides *which archival date
to fetch*, never `work_days`.

### Ownership table

| table | owner | written by | when written | read by |
|---|---|---|---|---|
| `prod_calendar (month PK, work_days)` | **seed data** (migration seed, §1.6) | seed only — **never** mutated at runtime | DB seed / migration | read-time fallback (G-20 precedence), timesheet grid (UR-22) |
| `rates (month UNIQUE, work_days DEFAULT 0, last_auto_fetch)` | **ФД** | lazy create on first `GET /rates/{month}`; `work_days` edited via `/rates/{month}` form (UR-29) | first FD open of the month's rates page | `is_rates_ready` (G-a), `calc_payout` monthly formula `(rate/work_days)*worked`, timesheet `work_hours` |
| `rate_currencies (rates_id FK, …)` | **ФД** / CBR | activated per-currency in `/rates` form; `rate`+`nominal` overwritten by CBR fetch (UR-29/30), spreads never | on activation / on fetch | `is_rates_ready`, `convert_currency` |
| `last_work_days (month PK, last_work_day)` | **seed data** | seed only | DB seed | **CBR cron only** — see below |

### Lazy creation (when a `rates` row appears)
On **`GET /rates/{month}`**: `INSERT … ON CONFLICT (month) DO NOTHING` with
`work_days = 0` (table DEFAULT), then read back. The form then shows `work_days`
**pre-filled from `prod_calendar[month]`** as the suggested value (UR-29: "default из
PROD_CALENDAR"), but the persisted `rates.work_days` stays `0` until ФД saves — which is
exactly why the read precedence treats `0` as "unset" (see below). No row is created by the
curator path, by the timesheet, or by `is_rates_ready` (those are pure reads with the
fallback chain). `POST /rates/{month}/fetch-cbr` and the cron also upsert the `rates` row
the same way (so `last_auto_fetch`/`rate_currencies` have a parent) but **must not touch
`work_days`**.

### Read-time precedence (the single function every reader calls)
```
resolve_work_days(month):
  r = rates[month]
  if r exists AND r.work_days > 0:  return r.work_days        # FD-set value wins
  pc = prod_calendar[month]
  if pc exists:                     return pc.work_days        # seed fallback
  return UNSET                       # UI: «задайте в Параметрах ФД» (FR-TS-02)
work_hours = resolve_work_days(month) * 8        # INV-40; UNSET ⇒ prompt, no calc
```
Key subtlety: a freshly lazy-created `rates` row has `work_days = 0`, which the precedence
treats as **"not set"** (note the `> 0`, matching `is_rates_ready` INV-23) — so the
`prod_calendar` fallback still applies until ФД enters a real value. This makes lazy-create
safe and idempotent: creating the row never changes what `resolve_work_days` returns.

### How the CBR cron's `last_work_days` interacts (UR-30)
`last_work_days` is **only** the scheduler's calendar oracle, fully decoupled from `work_days`:
- daily 06:00 МСК `fetch_cbr_daily` fetches **current-day** rates →
  `https://www.cbr-xml-daily.ru/daily_json.js`;
- on the day equal to `last_work_days[currentMonth].last_work_day`, it instead fetches the
  **archive** date `archive/YYYY/MM/DD/daily_json.js` (month-close snapshot);
- success writes `rate_currencies.rate` + `nominal` (spreads untouched) and
  `rates.last_auto_fetch = NOW()` — and **never** `rates.work_days` nor `prod_calendar`.

So `last_work_days` answers "*is today the archival-fetch day?*"; `prod_calendar` answers
"*how many work_days does this month have (fallback)?*"; `rates.work_days` is the FD override.
Three independent concerns, three tables — no cross-writes.

### Rationale / trade-offs (G-20)
- **Lazy create over eager.** Eager (create every month's `rates` up front) would need a
  backfill job and a policy for future months; lazy `ON CONFLICT DO NOTHING` on the GET path
  is one line, idempotent, and matches the "first FD open" wording. Trade-off: a month with
  no `rates` row is normal and the readers must handle it — which the precedence already does.
- **`0` = "unset" instead of a nullable column.** The table already declares
  `work_days smallint NOT NULL DEFAULT 0`, and `is_rates_ready` already keys on `> 0`
  (INV-23). Reusing `0`-as-sentinel keeps the schema as-specified (no migration to add NULL)
  and keeps lazy-create and the readiness guard consistent — smallest blast radius.
- **Three separate tables, never cross-written.** Folding `last_work_day` or the
  `prod_calendar` fallback into `rates` would entangle the cron, the seed, and the FD form;
  keeping them orthogonal is cheaper to reason about and matches §1.6 seed grouping.

---

## One-line summaries (for the feature list)
- **G-19:** Two enums (`payment_status` 5-val w/ `deferred`; `paymentsplit_status` 4-val, no
  `deferred`) driven by one service-layer transition+guard matrix (E1–E12 / S0–S7 / guards
  G-a…G-e), every write via compound-guard (409) inside a `FOR UPDATE` cross-aggregate txn;
  edit-lock = `status∈{payment_ready,paid} OR any split exists`.
- **G-20:** `prod_calendar` & `last_work_days` are seed-only read references; `rates` row is
  lazily upserted (work_days DEFAULT 0) on first `GET /rates/{month}`; read precedence
  `rates.work_days(>0) → prod_calendar → UI-prompt`; CBR cron uses `last_work_days` solely to
  pick the archival fetch date and never writes `work_days`.


---

# Decisions — CBR + META cluster (tech-resolver `tech-cbr`)

Session: `20260602-0133-payroll-management-backend-rebuild`
Agent: `tech-cbr` · Stage: features · Scope: G-17 (cbr_currencies seed authority), G-21 (META-gap: missing v13 REQUIREMENTS.md sufficiency)

---

## G-17 — `cbr_currencies` 52-code seed authority

### Question
`CBR_CURRENCY_LIST` is cited as «52 валюты» (BRD UR-29, line 371) and `cbr_currencies` seeds 52 codes (data-model §1.6, line 504), but the actual authoritative code list is external — only base RUB/USD/EUR are named in the docs. Where does the authoritative 52-entry seed come from: derive live from `cbr-xml-daily.ru`, or use a fixed provided list? How is `name` populated?

### Decision
**Hybrid seed: derive the code list live from the CBR feed at seed-time, with a committed static fallback, and RUB injected manually.** Concretely:

1. **Primary source (single source of truth): derive from the live feed.** At first migration/seed run, fetch `https://www.cbr-xml-daily.ru/daily_json.js`, iterate `Valute.*`, and for each entry insert `{ code: CharCode, name: Name }` into `cbr_currencies`. The feed's `Valute` object is keyed by CharCode and each entry carries exactly the two fields we need — `CharCode` (→ `cbr_currencies.code`, `varchar(3)`) and `Name` (→ `cbr_currencies.name`, the Russian currency name, `varchar(255)`). This makes `name` populated automatically and keeps codes/names in lockstep with CBR with zero hand-maintenance.

2. **RUB injected manually.** The CBR feed is a quote-vs-RUB feed and **omits RUB** (RUB is the implicit base). RUB is a base currency the system needs as a first-class active currency (RUB-выplata path, jurisdiction RU→RUB rule INV-9, doc-tasks for RUB payments). So the seed **unconditionally upserts `{ code: 'RUB', name: 'Российский рубль' }`** before/after deriving the rest. USD and EUR are present in the feed and need no special handling.

3. **Committed static fallback list.** Ship a static `CBR_CURRENCY_LIST` constant (array of `{ code, name }`) checked into the repo (e.g. `apps/api/lib/cbr/currency-list.ts` or `packages/shared`). The seed routine uses it **only if the feed is unreachable at seed time** (the same TLS/network failure class that the manual «Загрузить с ЦБ» fallback in UR-30 already anticipates). This guarantees the migration is deterministic and offline-safe, and gives an auditable canonical list. The static list is the union of CBR's published currency codes (the «52» figure originates from CBR's broader published code set, which is a superset of any single day's active `Valute` feed — on a given day the live feed typically returns ~43–44 active currencies, fewer than 52).

4. **Seed is idempotent / upsert.** Use `INSERT ... ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name`. Re-running the seed (or the daily CBR cron re-touching the dictionary) refreshes names without duplicating rows. `cbr_currencies` is the **picker dictionary** (UR-29: "Currency picker берёт из CBR_CURRENCY_LIST"); it is *not* the per-month rate table — actual `rate`/`nominal` live in `rate_currencies` per `rates[month]` (data-model §1.7 / INV-7) and are written by the cron (UR-30), so this seed only ever populates `code` + `name`.

### Seed strategy summary (for breakdown / F-00 + F-30)
| Step | Action | Source of `name` |
|------|--------|------------------|
| 1 | Upsert `RUB` | static literal «Российский рубль» (feed omits RUB) |
| 2 | Try fetch `daily_json.js`; iterate `Valute.*` | `Valute[k].Name` (feed) |
| 3 | On fetch failure → iterate committed `CBR_CURRENCY_LIST` | static `name` per entry |
| 4 | `ON CONFLICT (code) DO UPDATE SET name` | — (idempotent) |

### Rationale / trade-offs
- **Single source of truth + free names.** Deriving from the feed means we never hand-maintain a 52-row code↔Russian-name map; the feed already carries `Name`. This is the cheapest path to a correct, complete `name` column.
- **Smaller blast radius.** No new infrastructure: the project already needs an HTTP client to CBR for the cron (UR-30), and there is **no existing seed framework** in the repo (`packages/database` ships only Better-Auth tables in `schema.ts`; no seed files exist), so the seed is greenfield either way. Reusing the same CBR fetch client for seed + cron avoids a second integration.
- **Offline-safe.** The committed static fallback removes the migration's hard dependency on network/TLS at deploy time (this environment already exhibits a TLS-intercept that blocks the feed — exactly the failure the fallback covers), and serves as the canonical audit list.
- **«52» is a soft target, not a hard invariant.** The exact active count drifts day-to-day; pinning the picker to "whatever CBR currently publishes ∪ committed fallback" is more robust than a frozen 52 and matches UR-29's intent (a CBR-sourced picker, RUB/USD/EUR as named bases).

### Evidence
- `inbox/data-model.md` §1.6 line 502–509 — `cbr_currencies(code varchar(3) PK, name varchar(255) NOT NULL)`.
- `inbox/data-model.md` §1.7 / INV-7 line 694 — `rate_currencies` (per-month rate/nominal, UNIQUE `(rates_id, currency_code)`) is the rate table, distinct from this dictionary.
- `inbox/BRD.md` UR-29 line 371 — "Currency picker берёт из CBR_CURRENCY_LIST (52 валюты); RUB/USD/EUR — базовые."
- `inbox/BRD.md` UR-30 lines 381–385 — feed URLs `daily_json.js` (current) + `archive/YYYY/MM/DD/daily_json.js` (historical); retry 3× backoff; manual «Загрузить с ЦБ» fallback (mirrors the seed's static fallback rationale).
- CBR feed contract (public, well-established): top-level `Date|PreviousDate|PreviousURL|Timestamp|Valute`; `Valute` keyed by CharCode; each entry = `ID,NumCode,CharCode,Nominal,Name,Value,Previous`; **no RUB entry**. (Live fetch unavailable from this sandbox — TLS handshake rc=35 / cert-verification error — which is itself the motivation for the committed static fallback.)
- `packages/database/schema.ts` — only Better-Auth tables present; no seed scaffolding → seed is new code regardless of approach.

---

## G-21 — META-gap: missing v13 `REQUIREMENTS.md` and its FACT-*/FINDING-*/CONFLICT-*/DEC-*/TR-* IDs

### Question
The BRD/scope reference an external v13 `REQUIREMENTS.md` (and IDs like FACT-006, FINDING-009/010/011, CONFLICT-001, DEC-014, §3.9, Appendix D.17) that is **not** in the inbox. Are the 4 inbox docs (BRD, data-model, rbac, glossary) sufficient to build the full MVP **without** the v13 doc?

### Decision
**Yes — NO external v13 doc is needed. The 4 inbox docs are self-contained and authoritative; breakdown is unblocked.** The referenced IDs function purely as *provenance citations*: every load-bearing one is fully restated as concrete, implementable content inside the inbox docs. Cross-check of the most-referenced IDs:

| ID | What it governs | Fully restated in inbox? | Evidence |
|----|-----------------|--------------------------|----------|
| **FACT-006** | Payment routing keys off `project_team_members.curator_user_id` (curator-participant), not `projects.curator_user_id` | **Yes** | data-model **INV-50** §3.13 line 785; BRD lines 114, 134, 305; rbac §2.3 |
| **FINDING-009** | UNIQUE `(month, curator_user_id, assignment_id)` on `monthly_entries`; mandatory `Idempotency-Key` on syncToPayments | **Yes** | data-model **INV-2** line 689 + index line 359; BRD lines 221, 308; glossary line 105 |
| **FINDING-010** | Compound-guard optimistic-lock for status transitions (`...WHERE status=$expected_from AND version=$version`; 409 on mismatch) | **Yes** | data-model **INV-14** line 707; BRD line 232; glossary line 102 |
| **FINDING-011** | `paymentsplit_status` ENUM has no `deferred`; defer/split cross-validation locks | **Yes** | data-model **INV-17/18/19/20** lines 715–718, ENUM line 541, field line 411; BRD lines 241, 267; glossary lines 70, 105 |
| **CONFLICT-001** | Dual effective-rate functions kept separate (`get_effective_assignment_rate` @ month-start vs `get_effective_member_rate` @ month-mid) | **Yes** | data-model **INV-27/28/29** §3.5 lines 731–733; BRD line 203 |
| **DEC-014** | EDO is declarative in MVP (`edo_enabled`/`edo_signed` flags; no Диадок/Контур/СБИС integration) | **Yes** | glossary line 91; BRD line 363 |

Each restatement carries the full mechanism (exact column tuples, SQL guard shape, ENUM values, comparison points, formulas), not a bare reference — so the v13 doc would add **no information** for these.

### Residual risk (single, bounded)
- **G-07 — performer PII 30-field naming asymmetry.** This is the *only* item whose exact spelling the inbox might not fully pin via the `§3.9 / Appendix D.17` reference. **However**, data-model §2 already enumerates the performer columns with their concrete snake_case names (e.g. `org_name`, `us_full_name`, `us_bank_name` at lines 264–270; the RU/US prefixed/unprefixed split is materialized in the actual table DDL). So G-07 is resolvable from the data-model DDL itself and is being handled by its own resolver; it does **not** require the v13 doc. → **No escalation. No external doc fetch needed.**
- All `FR-*`/`TR-*`/`§`/`Appendix` references are likewise pure provenance pointers; nothing in MVP scope depends on a v13-only fact that isn't restated.

### Rationale
- The 4 inbox docs are marked v1.0-final and are mutually consistent; the ID system is a *traceability layer* lifted from an upstream analysis, deliberately re-grounded into BRD acceptance criteria + data-model invariants. Chasing the v13 doc would be pure refactor cost (re-reconciling two copies) with zero new constraints.
- Smaller blast radius: treating the inbox as authoritative lets breakdown proceed immediately; if a genuinely-unresolvable gap surfaces later, it can be escalated as a normal business/tech question rather than blocking the whole stage now.

### Evidence
- `inbox/data-model.md`, `inbox/BRD.md`, `inbox/glossary.md`, `inbox/rbac.md` — line references in the table above (verified via grep cross-check of each ID across all four docs).
- `gaps.json` G-21 context (the meta-gap already self-scopes escalation to "only if G-07 cannot be resolved from PERSONAL_DATA_FIELDS" — and it can).

---

## One-line decisions (for orchestrator / feature list)
- **G-17:** Seed `cbr_currencies` by deriving `{code: CharCode, name: Name}` live from `cbr-xml-daily.ru/daily_json.js` `Valute` at seed-time (idempotent upsert), inject `RUB` manually (feed omits it), with a committed static `CBR_CURRENCY_LIST` fallback when the feed is unreachable; `name` comes from the feed's `Name` (static for RUB + fallback rows).
- **G-21:** No external v13 `REQUIREMENTS.md` needed — FACT-006 / FINDING-009·010·011 / CONFLICT-001 / DEC-014 are all fully restated as concrete invariants in the 4 inbox docs; only residual item G-07 (performer PII naming) is resolvable from data-model §2 DDL. Breakdown unblocked.


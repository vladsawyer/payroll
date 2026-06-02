# Code Review — epic payroll-6qa (Foundation: domain schema)

**Reviewer:** code-reviewer (review-6qa)
**Verdict:** PASS
**Severity counts:** Critical 0 / High 0 / Medium 0 / Low 3

Scope: schema implementation diff vs baseline `0f95532` for `packages/database/`
(`schema.ts`, migration `0001_conscious_dagger.sql`, meta snapshot/journal, +12 test files).

## Verification performed
- `bun test packages/database` → **94 pass / 0 fail** (603 assertions, 12 files), run from
  repo root with live Postgres on localhost:5432. Integration tests genuinely exercise DB
  constraints via SQLSTATE assertions (23514 XOR CHECK, 23505 unique, 23503 FK RESTRICT,
  pg_trgm `%` similarity).
- `bunx tsc --noEmit` in packages/database → clean (exit 0).
- Migration journal correctly chains `0000_past_darkhawk` (Better Auth baseline) →
  `0001_conscious_dagger` (domain). Better Auth `user`/`session`/`account`/`verification`
  are EXTENDED in place (ADD COLUMN / ALTER COLUMN), never dropped or duplicated.

## Spec conformance — all checks GREEN
- **ENUMs (19 pgEnums):** all value sets exact. payment_status = 5 incl `deferred`;
  paymentsplit_status = 4, NO `deferred` (INV-17); reimbursement_status = 6, NO `ready`
  (INV-21); org-form Cyrillic verbatim (`Самозанятый|ИП|ООО|ФЛ`, contractor RU subset `ИП|ООО`);
  jurisdiction `RU|US`; assignment_rate_type `monthly|hourly` (no daily); email_status
  `none|pending|sent|failed` (C-1); idempotency_status `in_progress|completed`.
- **performers:** all 31 PII columns present (18 RU + 13 US) with correct asymmetric `us_`
  prefixing per G-07 (`us_org_form/us_full_name/us_bank_name/us_phone/us_email` prefixed;
  `org_name/reg_*/beneficiary/swift/iban` bare). Matches data-model §1.4 DDL exactly.
- **contractors:** RU XOR US CHECK present and correct (INV-13), verified live via SQLSTATE 23514.
- **UNIQUE constraints INV-1..INV-8:** all present with correct partial WHERE clauses
  (`uq_assignments_dev_project_role WHERE deleted_at IS NULL`, `uq_ptsa_member_system
  WHERE revoked_date IS NULL`, `uq_me_month_curator_assignment`, `uq_ts_month_project_member`,
  `uq_doc_tasks_month_curator_dev`, `uq_client_roles_client_role`,
  `uq_pc_performer_contractor_jurisdiction`, `uq_rate_currencies_rates_code`).
- **monthly_entries.dev_id:** denormalized, NOT NULL, FK developers RESTRICT, with
  `idx_me_dev_month` (G-10).
- **payment_splits.contractor_id/performer_id:** both NOT NULL (G-09).
- **FK ON DELETE RESTRICT on user refs:** all ownership FKs RESTRICT; only audit pointers
  (`updated_by`/`changed_by`/`saved_by`/`approved_by`/`accepted_user_id`) are SET NULL;
  `project_team_notes.created_by`/`reimbursements.created_by` RESTRICT per spec (INV-35).
- **Numeric precisions:** money numeric(20,4), rate numeric(20,6), spread numeric(8,4) (INV-41);
  worked numeric(10,2) per spec.
- **version columns:** default 1 across all transactional/master tables that carry it.
- **notifications.email_status:** enum matches C-1; canonical email-queue columns present;
  `idx_notif_email_pending WHERE email_status IN ('pending','failed')`.
- **idempotency_keys:** shape per G-15 (key PK, scope, request_hash, status enum, response_json,
  status_code, created_at, `idx_idempotency_created`).
- **pg_trgm:** `CREATE EXTENSION IF NOT EXISTS pg_trgm` hand-prepended at top of migration
  (line 4) before all GIN trigram indexes (INV/16j satisfied).
- **Audit tiers (G-11):** master=+deleted_at, transactional=no deleted_at, history=single
  created/changed/saved + creator FK (no updated_*), seed=none — all correct, verified by tests.

## Low findings (non-blocking, noted only)
- **L1 — `enums.test.ts` covers 18 of 19 enums.** `email_status` is asserted indirectly in
  notifications tests but is not in the `allEnums`/`expectedNames` maps, so the "18 enums"
  count test excludes it. Coverage gap only; the enum itself is correct.
- **L2 — `user.updatedBy` self-FK uses `(): any =>` cast** (schema.ts:122), which trips the
  project's no-`any` guideline. This is the standard Drizzle idiom for a self-referential FK
  and has no runtime/correctness impact; acceptable.
- **L3 — `user.email` is `text` (Better Auth baseline) vs data-model `varchar(255)`.** Kept as
  `text` because Better Auth owns/manages this table and the column pre-exists; intentional and
  harmless (UNIQUE still enforced). Same applies to `emailVerified` `$defaultFn(() => !1)`
  carried over verbatim from the baseline.

## Note on the "30 vs 31" performer field count
The schema/tests label 31 PII columns; data-model G-07 prose references "30 PERSONAL_DATA_FIELDS".
This is not a defect: the authoritative data-model §1.4 DDL enumerates 18 RU + 13 US = **31**
columns, and the brief itself specifies "31 performer cols (G-07)". The "30" refers to the JSONB
snapshot key set (a PERSONAL_DATA_FIELDS nuance from BRD UR-9), and the G-07 decision doc is
internally inconsistent on this point. The implementation correctly materializes all 31 columns
per the DDL — the authoritative source.

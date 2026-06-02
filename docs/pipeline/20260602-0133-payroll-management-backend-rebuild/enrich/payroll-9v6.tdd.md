## TDD

Runner: `bun test` (payroll-huj). One behavioral spec `packages/shared/performer-fields.test.ts` + a compile-time `performer-fields.type-test.ts`. The whole story is a pure, dependency-free mapping, so tests are exhaustive and deterministic. Write the round-trip + order assertions first (red — module doesn't exist), implement the single `PERFORMER_PII_FIELDS` tuple + derived constants + the two mappers (green), then refactor so both mappers iterate the SAME tuple (the property tests below guarantee they stay inverses).

### A. Cardinality & key-set tests — `performer-fields.test.ts`

1. **Exactly 30 fields** — `PERFORMER_PII_FIELDS.length === 30`; `PERFORMER_SNAPSHOT_KEYS.length === 30`; `PERFORMER_API_KEYS.length === 30`.
2. **18 RU then 12 US** — first 18 pairs are the RU block, next 12 the US block (assert the split index and that `PERFORMER_PII_FIELDS[18].api === 'usOrgForm'`).
3. **Snapshot key set = the 30 documented snake_case names** — `new Set(PERFORMER_SNAPSHOT_KEYS)` deep-equals the documented 30-name set (the authoritative list from the Plan). Catches typos/renames.
4. **API key set = the 30 documented camelCase names** — same for `PERFORMER_API_KEYS`.
5. **No duplicate keys** — `new Set(PERFORMER_SNAPSHOT_KEYS).size === 30` and `new Set(PERFORMER_API_KEYS).size === 30` (guards an accidental copy-paste collision, esp. around the `us_`-prefix fields).
6. **Bidirectional uniqueness of the pairing** — every `api` maps to exactly one `db` and vice-versa (build both maps, assert sizes are 30).

### B. Canonical-order tests (the snapshot key order IS load-bearing for the history diff UI)

7. **`PERFORMER_SNAPSHOT_KEYS` equals the exact G-07 ordered tuple** — deep-equal against the hard-coded expected array (snapshot/golden), in order. This is the JSONB key order downstream (F-10 history diff). 
8. **`PERFORMER_API_KEYS` equals the exact ordered camelCase tuple** — deep-equal, in order.
9. **`performerToSnapshot` output preserves insertion order = `PERFORMER_SNAPSHOT_KEYS`** — `Object.keys(performerToSnapshot(fixture))` deep-equals `PERFORMER_SNAPSHOT_KEYS` (order, not just membership). The whole point of INV-43 + the diff UI.
10. **`snapshotToPerformer` output order = `PERFORMER_API_KEYS`** — `Object.keys(...)` deep-equals, in order.

### C. Asymmetric `us_`-prefix rule tests

11. **Bare-name collisions get `us_`-prefixed on the US side** — assert the mapping contains: `orgForm→org_form` AND `usOrgForm→us_org_form`; `fullName→full_name` AND `usFullName→us_full_name`; `bankName→bank_name` AND `usBankName→us_bank_name`; `phone→phone` AND `usPhone→us_phone`; `email→email` AND `usEmail→us_email`. (5 collision pairs.)
12. **US-only fields stay bare (no `us_` prefix)** — `orgName→org_name`, `regAddress→reg_address`, `regBody→reg_body`, `regDate→reg_date`, `regNumber→reg_number`, `beneficiary→beneficiary`, `swift→swift`, `iban→iban` map without a `us_` prefix.
13. **The prefix rule is total** — exactly the 5 names that collide with a RU bare name are prefixed; no other US field is. (Derive the collision set from the RU block and assert it equals `{org_form,full_name,bank_name,phone,email}`.)

### D. Round-trip (inverse) property tests

14. **`snapshotToPerformer(performerToSnapshot(x)) === x` (lossless)** — for a fully-populated 30-field camelCase fixture `x`, deep-equal round-trip. Happy path.
15. **Round-trip with nulls is lossless** — fixture with every nullable field `null` (a US-jurisdiction performer where all RU fields are null, and vice-versa); round-trip deep-equals (INV-43: snapshot always emits all 30 keys, missing → null, never dropped).
16. **`performerToSnapshot(snapshotToPerformer(snap)) === snap`** — the other direction, from a full snake_case snapshot fixture. Confirms true bijection, not one-way.
17. **`performerToSnapshot` always emits all 30 keys even for a partial/sparse input** — given an input missing some optional fields, the output STILL has all 30 snake_case keys (absent → `null`/`undefined` per nullability), so the snapshot is a full object not a diff (INV-43). Assert `Object.keys(out).length === 30`.
18. **Unknown/extra keys on input are ignored, not leaked** — `performerToSnapshot({ ...fixture, devId: 'x', version: 7 })` does NOT include `dev_id`/`version` (operational columns excluded from the snapshot); output key set is still exactly the 30.
19. **Excluded operational columns never appear** — assert `PERFORMER_SNAPSHOT_KEYS` contains none of `dev_id`, `work_email`, `edo_enabled`, `version`, `created_at`, `updated_at`.

### E. Type-level tests — `performer-fields.type-test.ts` (compile-time, via `bun run type-check`)

20. **`PerformerApiPii` has exactly the 30 camelCase keys** — `expectTypeOf<keyof PerformerApiPii>()` equals the 30-key union; a missing/extra key is a `// @ts-expect-error`.
21. **`PerformerSnapshot` has exactly the 30 snake_case keys** — same.
22. **`regDate` is the `isoDate` codec type, not `isoDateTime`** — field #24 is a Drizzle `date`; assert its type aligns with payroll-314's `isoDate` (string `YYYY-MM-DD`), distinct from the timestamptz codec.
23. **Enum-typed PII fields reuse payroll-314 codecs** — `orgForm`/`usOrgForm` types are the `org_form_ru_performer`/`org_form_us_performer` unions imported from payroll-314 (no duplicated enum type). A wrong literal is a `@ts-expect-error`.
24. **Const-tuple order is preserved at the type level** — `PERFORMER_SNAPSHOT_KEYS` / `PERFORMER_API_KEYS` are `readonly [...]` `as const` tuples (type carries order), not `string[]`.
25. **Barrel re-export compiles** — `import { PERFORMER_PII_FIELDS, performerToSnapshot, snapshotToPerformer, PERFORMER_SNAPSHOT_KEYS } from '@payrollinc/shared'` type-checks.

### Spec notes

- **Single source of truth**: everything derives from the ordered `PERFORMER_PII_FIELDS` tuple. Both mappers iterate that same tuple, so they are inverses by construction — the round-trip tests (§D) are the guard against anyone hand-writing a second list. Never restate the 30 fields twice in code.
- **Invariants**:
  - INV-43: the snapshot is a FULL 30-key object every time (missing → null), never a diff. Tests 9/15/17 enforce.
  - G-07 order is canonical and stable: the snapshot key ORDER feeds the DocRole history-diff UI (F-10), which compares two snapshots key-by-key. Order tests (§B) are not cosmetic.
  - Asymmetric `us_` rule: prefix a US field IFF a RU field already claims the bare snake_case name → exactly `{org_form, full_name, bank_name, phone, email}` are prefixed; the 8 US-only fields stay bare (§C).
- **Authoritative ordered 30** (golden fixtures must match): RU(18) `org_form, full_name, phone, email, region, district, city, street, inn, kpp, ogrnip, rs, bank_name, bik, ks, emergency_name, emergency_relation, emergency_phone`; US(12) `us_org_form, org_name, us_full_name, reg_address, reg_body, reg_date, reg_number, beneficiary, us_bank_name, swift, iban, us_phone, us_email`. (Note: US block in the Plan lists 13 camelCase names but the cardinality contract is 30 total / 12 US per scope — the implementer MUST reconcile to exactly 30 against the Drizzle performer columns and decisions.md §G-07 before green; the cardinality tests in §A are the gate that forces this reconciliation.)
- **Fixtures**: (a) `fullRuPerformer` — all 30 camelCase keys populated with valid values (RU org-form Cyrillic, money/string fields, `regDate` as `YYYY-MM-DD`); (b) `fullUsPerformer` — US fields populated, RU fields null; (c) the two golden ordered key arrays (snake + camel) as hard-coded expected constants. Keep fixtures inside the test file or a local `performer-fields.fixtures.ts`.
- **Dependencies**: behavioral tests need payroll-huj (`bun test`); reuses payroll-314 enum/primitive codecs (do not duplicate). Type tests run under `bun run type-check`.
- **Downstream consumer contract**: payroll-eho's history-snapshot WRITER must call `performerToSnapshot` as its ONLY source of snapshot key names — a future integration test there asserts the written JSONB keys deep-equal `PERFORMER_SNAPSHOT_KEYS` (named here so the contract is explicit, implemented in payroll-eho).

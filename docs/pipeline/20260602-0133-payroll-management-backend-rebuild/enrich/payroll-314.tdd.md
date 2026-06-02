## TDD

Runner: `bun test` (payroll-huj). Tests are `*.test.ts` colocated next to source in `packages/shared`. Two behavioral spec files (`enums.test.ts`, `primitives.test.ts`, `schemas.test.ts`) plus a compile-time type-parity file (`schemas.type-test.ts`). Write each test first (red), implement the codec/schema to pass (green), then refactor the base-schema composition to remove duplication. Behavioral criteria depend on payroll-huj; the type-check criterion is satisfiable today via `bun run type-check`.

### A. Enum tests — `packages/shared/enums.test.ts`

1. **Every enum accepts each documented value** — for all 17 enums, `enum.parse(value)` succeeds for each value in its set. Drive from a fixture table mapping enum→value tuple (the §1.7 verbatim sets). 17 `describe` blocks.
2. **Every enum rejects an out-of-set value** — `enum.safeParse('__nope__').success === false`; `.error.issues[0].code === 'invalid_enum_value'`.
3. **`paymentSplitStatus` rejects `deferred` (INV-17 / FINDING-011)** — `paymentSplitStatusEnum.safeParse('deferred').success === false`. The flagship test. Conversely `paymentStatusEnum.safeParse('deferred').success === true`. Asserts the two status enums are DISTINCT objects, not aliases.
4. **`paymentStatus` has exactly 5 values incl. `deferred`; `paymentsplit_status` has exactly 4 excl. `deferred`** — assert `paymentStatusEnum.options.length === 5` and set-equals `[not_ready,ready,deferred,payment_ready,paid]`; `paymentSplitStatusEnum.options.length === 4` and set-equals `[not_ready,ready,payment_ready,paid]`.
5. **`userRole` is exactly `{curator,fd,docrole}`** — `roleEnum.options` set-equals the 3; rejects `admin`/`''`.
6. **`reimbursementStatus` excludes `ready` (INV-21)** — `.safeParse('ready').success === false`; set-equals the 6 `[pending,sent,approved,rejected,returned,paid]`.
7. **Cyrillic org-form values parse verbatim** — `orgFormRuPerformerEnum.parse('Самозанятый')`, `'ИП'`, `'ООО'`, `'ФЛ'` all succeed; rejects Latin look-alikes. Same for `org_form_ru_contractor` (`ИП`,`ООО`).
8. **US org-form value with space parses** — `orgFormUsPerformerEnum.parse('Sole Proprietorship')` succeeds (asserts the space-bearing literal is preserved, not split/trimmed).
9. **Enum option order matches the Drizzle pgEnum tuple order** — for each enum, `enum.options` deep-equals the documented ordered tuple (lockstep contract with payroll-w41). Order, not just set membership.
10. **Inferred TS types are unions** (type-test, see §D) — `Role`, `PaymentStatus`, `PaymentSplitStatus` etc. are the expected string-literal unions.

### B. Primitive/codec tests — `packages/shared/primitives.test.ts`

11. **`money` accepts string decimals up to 4 dp** — parses `'0'`, `'100'`, `'100.5'`, `'100.1234'`, `'-50.25'`; rejects `'100.12345'` (5 dp), `'1,000'`, `'abc'`, `''`, and the NUMBER `100` (must be string — G-19/INV-30/31). Assert `money.safeParse(100).success === false`.
12. **`money` round-trips losslessly as string** — `money.parse('19.9900')` returns exactly `'19.9900'` (no numeric coercion, trailing zeros preserved).
13. **`fx` accepts up to 6 dp** — parses `'1.234567'`; rejects 7 dp `'1.2345678'`; rejects number.
14. **`spread` accepts up to 4 dp** — parses `'0.0150'`; rejects 5 dp.
15. **`isoDateTime` accepts UTC ISO timestamps, rejects bare dates** — `.parse('2026-06-02T00:00:00.000Z')` ok; `'2026-06-02'` rejected; `'not-a-date'` rejected.
16. **`isoDate` accepts `YYYY-MM-DD`, rejects timestamps** — `.parse('2026-06-02')` ok; `'2026-06-02T00:00:00Z'` rejected; `'2026-6-2'` rejected.
17. **`monthKey` accepts `YYYY-MM`** — `.parse('2026-06')` ok; rejects `'2026-13'`? (regex-level only allows `\d{2}` so `'2026-13'` PASSES the regex — assert this is documented; do NOT over-assert calendar validity unless the implementer adds a refine). Reject `'2026-6'`, `'2026'`.
18. **`id` accepts any non-empty string** — `.parse(crypto.randomUUID())` ok; (text UUID PK, no format enforcement per plan).

### C. Entity-schema behavioral tests — `packages/shared/schemas.test.ts`

19. **Select schema parses a full valid row (happy path)** — pick ≥3 representative entities (one money-bearing e.g. payment, one enum-bearing e.g. paymentSplit, one date-bearing). `xSelectSchema.parse(validRow)` succeeds with all id/audit cols present, camelCase keys.
20. **Select schema rejects a row missing a required column** — drop `id` (or a NOT NULL col) → `safeParse` fails with `invalid_type`/`undefined`.
21. **Insert schema omits server-managed cols** — `xInsertSchema` has NO `id`, no audit cols (`createdAt`/`updatedAt`), no `version`; `.safeParse({...validInsert})` succeeds and a payload that INCLUDES `id` either strips it or (if `.strict()`) fails — assert the chosen behavior explicitly.
22. **Insert schema enforces NOT NULL / applies DEFAULTs** — a required-without-default field missing → fail; an optional/defaulted field missing → pass.
23. **Patch schema = insert.partial()** — `xPatchSchema.safeParse({})` succeeds (all optional); a single-field patch with a BAD enum value still fails (partial relaxes presence, not validity).
24. **Money columns reject JS numbers end-to-end** — for an entity with a money column, `xInsertSchema.safeParse({ ...valid, amount: 100 })` fails (string-decimal discipline propagates from the `money` codec). No `z.number()` anywhere in domain schemas.
25. **Enum columns reject out-of-set at the entity level** — e.g. a paymentSplit insert with `status: 'deferred'` fails (INV-17 surfaces through the entity schema, giving routes 422-on-bad-enum for free).
26. **Date columns use the right codec** — a `date` column (e.g. `regDate`, `contractDate`) rejects a full timestamp; a timestamptz column rejects a bare date.
27. **Better-Auth schemas untouched** — `userSchema`/`sessionSchema`/`accountSchema`/`verificationSchema` still parse their existing shapes (regression guard; they keep `z.date()` legacy). Import them and parse one valid fixture each.

### D. Type-parity / import tests — `packages/shared/schemas.type-test.ts` (compile-time)

28. **Inferred select types match the documented column list** — `expectTypeOf`/`satisfies` assertions: each `XSelect = z.infer<typeof xSelectSchema>` is structurally compatible with the documented column set (until payroll-6qa lands; then swap the target to Drizzle `$inferSelect`). Use `// @ts-expect-error`-guarded negative cases for a deliberately wrong field type.
29. **Both apps can import the named types** — a throwaway import line `import type { PaymentSelect, Role } from '@payrollinc/shared'` compiles (and a parallel import from `apps/api` and `apps/web` tsconfig paths resolves). Satisfied by `bun run type-check` across the workspace.
30. **Barrel re-exports enums + primitives** — `import { roleEnum, money, paymentSplitStatusEnum } from '@payrollinc/shared'` compiles; existing Better-Auth exports still resolve from the barrel.

### Spec notes

- **Contracts / invariants**:
  - Money/fx/spread are STRING decimals, never JS `number` (G-19, INV-30/31). The number→reject test is load-bearing.
  - `paymentsplit_status` ≠ `payment_status`: 4 vs 5 values, no `deferred` in split (INV-17). `reimbursement_status` excludes `ready` (INV-21).
  - Enum value ORDER mirrors the Drizzle pgEnum tuples 1:1 (payroll-w41) — order tests, not just membership.
  - Schema keys are camelCase (client wire contract); DB snake_case mapping is out of scope here except performer (payroll-9v6).
  - The select/insert/patch triple per entity must be composed from ONE base `z.object` via `.omit`/`.partial`/`.extend` — the refactor step removes any field re-listing. A drift test (insert+id keys ⊇ patch keys ⊇ derived from base) can guard this.
- **Fixtures / seed data**: a `fixtures.ts` (test-only) with one valid row per representative entity (payment, paymentSplit, reimbursement, performer-subset, one date-bearing entity) and the §1.7 enum value table. Keep fixtures minimal — only the entities the tests touch, not all ~31.
- **Dependencies**: behavioral tests (A–C) require payroll-huj's `bun test` wiring. Type tests (D) run under `bun run type-check` today. Enum value sets/order are the lockstep contract with payroll-w41 — if Drizzle pgEnums deviate, these tests are the canary.
- **Out of scope**: idempotency_status enum (only add if payroll-6qa defines it; not in the §1.7 list of 17); drizzle-zod (schemas are hand-authored).

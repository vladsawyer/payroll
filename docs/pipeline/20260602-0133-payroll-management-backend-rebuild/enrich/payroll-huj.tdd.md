## TDD

Minimal smoke story: prove `bun test` discovers & runs a `*.test.ts` in `packages/shared`, and that `turbo run test` includes the package. No domain logic here — the bar is "the harness is wired and green". Red→green is mechanical: each assertion below fails before the wiring exists and passes once it does.

### Test list (ordered red → green → refactor)

1. **`bun test` discovers a sample test** — `packages/shared/smoke.test.ts`
   - Asserts: a trivial `test('bun test runs in packages/shared', () => { expect(1 + 1).toBe(2) })` passes.
   - Red: no `*.test.ts` exists, so `bun test` from `packages/shared/` reports "0 tests" (or the script is missing). Green: file added, runner reports `1 pass, 0 fail`.
   - Purpose: proves discovery glob + `bun:test` import resolve in this package.

2. **Per-package `test` script exists and exits 0** — `packages/shared/package.json`
   - Asserts (manual/CI gate, not a `*.test.ts`): `bun run test` inside `packages/shared` invokes `bun test`, exits status 0, and prints ≥1 passing test.
   - Red: `scripts.test` absent → `bun run test` errors "Script not found". Green: `"test": "bun test"` added.

3. **`turbo run test` includes packages/shared** — root `turbo.json` + root `package.json`
   - Asserts (CI gate): root has a `test` turbo task; `turbo run test` runs the `shared` package's `test` script and the run is green. Verify the shared package appears in turbo's task output (e.g. `@payrollinc/shared:test`).
   - Red: `turbo.json` has no `test` task → `turbo run test` errors "Could not find task `test`". Green: `tasks.test` added (no `dependsOn ^test` needed for a leaf; `outputs: []` since tests produce none, `cache: false` or default cache ok), plus root `package.json` `"test": "turbo run test"`.

4. **Imports of `@payrollinc/shared` resolve inside a test** — extend `smoke.test.ts`
   - Asserts: `import { z } from 'zod'` (or any existing shared export, e.g. `userSchema`) is importable and usable inside the test file with no module-resolution error. Guards against `bun test` not respecting the workspace/tsconfig paths the schemas tests in payroll-314/9v6 will rely on.
   - Red: if path/workspace resolution is broken, the import throws at test load. Green: resolves.

### Spec notes

- **Contract**: invariant for downstream stories — `bun test` is the runner; tests are `*.test.ts` colocated next to source (e.g. `enums.test.ts` beside `enums.ts`). payroll-314 and payroll-9v6 assume this convention and the `bun:test` API (`import { test, expect, describe } from 'bun:test'`).
- **Why bun test (not vitest)**: API already runs on Bun (`packageManager: bun@1.1.0`); zero extra deps, native TS, no vitest config. Keep it dependency-free.
- **turbo task shape**: `"test": { "outputs": [] }` (tests emit no build artifacts); leave caching at default or `cache:false` to avoid stale green. Do NOT add `dependsOn: ["^test"]` — packages don't need each other's tests to run; only `^build`/`^type-check` chains exist today.
- **Scope guard**: this story adds the wiring + ONE smoke test only. The real enum-rejection and performer round-trip tests are authored under payroll-314 / payroll-9v6 respectively; do not pull them forward here.
- **No fixtures/seed data** — pure in-memory smoke; no DB, no env.
- **Definition of done**: from repo root, `bun run test` (→ `turbo run test`) is green and the output shows `@payrollinc/shared:test` ran ≥1 passing test.

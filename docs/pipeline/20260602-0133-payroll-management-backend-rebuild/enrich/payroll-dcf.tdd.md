## TDD

Minimal smoke — this is a dependency + thin wrapper, not feature logic. Runner: **vitest** in `apps/web` (jsdom + `@testing-library/react`), since the wrapper is a React component (`bun test` covers the api side; the web app has no test runner yet, so this story also lands the vitest config + `"test": "vitest run"` script as part of going GREEN). Test file: `apps/web/src/components/ui/data-table.test.tsx`.

### Spec notes
- **Dep contract.** `@tanstack/react-table` must be a direct dependency of `apps/web/package.json` and resolvable. Wrapper `apps/web/src/components/ui/data-table.tsx` renders through the existing shadcn `table.tsx` primitives and wires `getCoreRowModel` + `getGroupedRowModel` + `getExpandedRowModel` + `getFilteredRowModel`.
- **Fixture.** A tiny dataset of ~3 rows over 2 developers with a `devId` grouping column and a numeric `payout` column, so a grouped render produces ≥1 group header row + member rows.
- **Scope guard.** No grouping/subtotal *business* logic here (that's payroll-2pp's pure aggregators) — this only proves the headless table renders grouped rows through the shadcn primitives.

### Test list (red → green order)
1. **Dep present:** `import { useReactTable, getGroupedRowModel } from '@tanstack/react-table'` resolves (RED until added to package.json + installed). A trivial assertion that `getGroupedRowModel` is a function.
2. **Wrapper renders flat:** `<DataTable columns data />` with the 3-row fixture renders a `<table>` with a header and 3 body rows (queryable via testing-library `getAllByRole('row')`).
3. **Grouped rows:** given a `grouping=['devId']` state, the wrapper renders group header rows for each distinct `devId` (2 groups) plus the member rows — assert ≥2 group-header cells appear (proves `getGroupedRowModel` is wired through shadcn `TableRow`/`TableCell`).
4. **Expand/collapse:** a grouped header row exposes a toggle (`row.getToggleExpandedHandler`); collapsed by default hides members, clicking shows them — assert row count changes on toggle (proves `getExpandedRowModel`).

(4 is optional polish; 1–3 are the required smoke to call the dep "wired".)

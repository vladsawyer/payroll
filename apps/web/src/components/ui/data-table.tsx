import {
  type ColumnDef,
  type ColumnFiltersState,
  type ExpandedState,
  flexRender,
  type GroupingState,
  getCoreRowModel,
  getExpandedRowModel,
  getFilteredRowModel,
  getGroupedRowModel,
  type Row,
  useReactTable,
} from '@tanstack/react-table';
import * as React from 'react';

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

/**
 * Thin headless-table wrapper (payroll-dcf) rendering `@tanstack/react-table`
 * through the shadcn `table.tsx` primitives. It wires the four row models the FD
 * grids need — core, grouped (group-by-developer), expanded (collapse/expand),
 * and filtered (per-column refine) — so feature grids (FD payout summary,
 * reimbursements, payments) reuse one consistent table surface.
 *
 * It is intentionally presentational/uncontrolled-by-default: grouping,
 * expansion, and column filters are controllable from the parent but fall back
 * to internal state so a flat `<DataTable columns data />` "just renders".
 *
 * Grouping rendering contract: a grouped row renders ONE cell (the grouping
 * column's aggregated/group cell) so a parent can drive subtotal chips; member
 * rows render every column. A `renderGroupRow` escape hatch lets a feature grid
 * (e.g. per-currency subtotal chips) fully own the group-header row.
 */

export interface DataTableProps<TData, TValue> {
  columns: ColumnDef<TData, TValue>[];
  data: TData[];
  /** Controlled grouping; falls back to internal state. */
  grouping?: GroupingState;
  onGroupingChange?: (next: GroupingState) => void;
  /** Controlled expansion; falls back to internal state. */
  expanded?: ExpandedState;
  onExpandedChange?: (next: ExpandedState) => void;
  /** Controlled per-column filters; falls back to internal state. */
  columnFilters?: ColumnFiltersState;
  onColumnFiltersChange?: (next: ColumnFiltersState) => void;
  /** Whether expanded children render under their group (default true). */
  enableGrouping?: boolean;
  /** Fully custom group-header row (e.g. per-currency subtotal chips). */
  renderGroupRow?: (row: Row<TData>) => React.ReactNode;
  /** Empty-state node when there are no rows. */
  emptyState?: React.ReactNode;
}

export function DataTable<TData, TValue>({
  columns,
  data,
  grouping,
  onGroupingChange,
  expanded,
  onExpandedChange,
  columnFilters,
  onColumnFiltersChange,
  enableGrouping = true,
  renderGroupRow,
  emptyState,
}: DataTableProps<TData, TValue>) {
  const [internalGrouping, setInternalGrouping] = React.useState<GroupingState>(grouping ?? []);
  const [internalExpanded, setInternalExpanded] = React.useState<ExpandedState>(expanded ?? {});
  const [internalFilters, setInternalFilters] = React.useState<ColumnFiltersState>(
    columnFilters ?? []
  );

  const groupingState = grouping ?? internalGrouping;
  const expandedState = expanded ?? internalExpanded;
  const filtersState = columnFilters ?? internalFilters;

  const table = useReactTable({
    data,
    columns,
    state: {
      grouping: groupingState,
      expanded: expandedState,
      columnFilters: filtersState,
    },
    enableGrouping,
    onGroupingChange: (updater) => {
      const next = typeof updater === 'function' ? updater(groupingState) : updater;
      if (grouping === undefined) setInternalGrouping(next);
      onGroupingChange?.(next);
    },
    onExpandedChange: (updater) => {
      const next = typeof updater === 'function' ? updater(expandedState) : updater;
      if (expanded === undefined) setInternalExpanded(next);
      onExpandedChange?.(next);
    },
    onColumnFiltersChange: (updater) => {
      const next = typeof updater === 'function' ? updater(filtersState) : updater;
      if (columnFilters === undefined) setInternalFilters(next);
      onColumnFiltersChange?.(next);
    },
    getCoreRowModel: getCoreRowModel(),
    getGroupedRowModel: getGroupedRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
  });

  const rows = table.getRowModel().rows;

  return (
    <Table>
      <TableHeader>
        {table.getHeaderGroups().map((headerGroup) => (
          <TableRow key={headerGroup.id}>
            {headerGroup.headers.map((header) => (
              <TableHead key={header.id} colSpan={header.colSpan}>
                {header.isPlaceholder
                  ? null
                  : flexRender(header.column.columnDef.header, header.getContext())}
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <TableRow>
            <TableCell colSpan={columns.length} className="h-24 text-center">
              {emptyState ?? 'Нет данных'}
            </TableCell>
          </TableRow>
        ) : (
          rows.map((row) => {
            if (row.getIsGrouped() && renderGroupRow) {
              return <React.Fragment key={row.id}>{renderGroupRow(row)}</React.Fragment>;
            }
            return (
              <TableRow
                key={row.id}
                data-grouped={row.getIsGrouped() ? '' : undefined}
                className={row.getIsGrouped() ? 'bg-muted/50 font-medium' : undefined}
              >
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id}>
                    {cell.getIsGrouped() || !cell.getIsPlaceholder()
                      ? flexRender(cell.column.columnDef.cell, cell.getContext())
                      : null}
                  </TableCell>
                ))}
              </TableRow>
            );
          })
        )}
      </TableBody>
    </Table>
  );
}

import type { ReactNode } from 'react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { DocTaskListItem } from '@/lib/api/doc-tasks';

/**
 * Shared presentational table for the closing-docs views (payroll-icw; payroll-58y
 * extends it via the generic `renderActions` slot, no column rewrite). Both the
 * curator (editable) and audit (read-only) panels reuse it so columns stay
 * aligned. The `Задача` and `Готовность` cells are panel-specific → injected via
 * `renderTask` / `renderReady` so the curator can render editors and the audit
 * panel plain text/badges.
 */

export type DocTasksTableProps = {
  rows: DocTaskListItem[];
  /** Whether to show the curator column (audit mode shows it; curator mode hides). */
  showCurator?: boolean;
  renderTask: (row: DocTaskListItem) => ReactNode;
  renderReady: (row: DocTaskListItem) => ReactNode;
  renderStatus: (row: DocTaskListItem) => ReactNode;
  renderActions?: (row: DocTaskListItem) => ReactNode;
};

export function DocTasksTable({
  rows,
  showCurator = false,
  renderTask,
  renderReady,
  renderStatus,
  renderActions,
}: DocTasksTableProps) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Разработчик</TableHead>
            {showCurator ? <TableHead>Куратор</TableHead> : null}
            <TableHead className="min-w-64">Задача</TableHead>
            <TableHead>Готовность</TableHead>
            <TableHead>Статус</TableHead>
            {renderActions ? <TableHead className="text-right">Действия</TableHead> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell className="font-medium">{row.devName}</TableCell>
              {showCurator ? (
                <TableCell className="text-muted-foreground">{row.curatorUserId}</TableCell>
              ) : null}
              <TableCell>{renderTask(row)}</TableCell>
              <TableCell>{renderReady(row)}</TableCell>
              <TableCell>{renderStatus(row)}</TableCell>
              {renderActions ? (
                <TableCell className="text-right">{renderActions(row)}</TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

import type { SnapshotDiffEntry } from '@payrollinc/shared';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { fieldLabel } from '@/lib/field-labels';
import { cn } from '@/lib/utils';

function render(v: unknown): string {
  if (v == null || v === '') return '—';
  return String(v);
}

/** Field-level before/after diff table (changed-only by default). */
export function SnapshotDiffTable({
  diff,
  onlyChanged,
}: {
  diff: SnapshotDiffEntry[];
  onlyChanged: boolean;
}) {
  const rows = onlyChanged ? diff.filter((d) => d.changed) : diff;
  if (rows.length === 0) {
    return <p className="text-muted-foreground py-6 text-center">Изменений нет.</p>;
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Поле</TableHead>
          <TableHead>Было</TableHead>
          <TableHead>Стало</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((d) => {
          const glyph = !d.changed
            ? ''
            : d.before == null || d.before === ''
              ? '+'
              : d.after == null || d.after === ''
                ? '−'
                : '~';
          return (
            <TableRow key={d.field}>
              <TableCell className="font-medium">
                {glyph && <span className="mr-1 text-primary">{glyph}</span>}
                {fieldLabel(d.field)}
              </TableCell>
              <TableCell className={cn(d.changed && 'line-through text-muted-foreground')}>
                {render(d.before)}
              </TableCell>
              <TableCell className={cn(d.changed && 'bg-primary/10')}>{render(d.after)}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

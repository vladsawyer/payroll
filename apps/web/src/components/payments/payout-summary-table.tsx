import type { ColumnDef, ExpandedState, Row } from '@tanstack/react-table';
import { ChevronDown, ChevronRight, ClipboardCopy, Loader2 } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { TableCell, TableRow } from '@/components/ui/table';
import { getPayoutText, type PayoutSummary, type PayoutSummaryRow } from '@/lib/payments/api';
import { formatMoney, toMonthKey } from '@/lib/payments/format';
import { SplitDialog } from './split-dialog';
import { statusMeta } from './status-meta';

/**
 * FD payout summary grid (payroll-2pp §Design), on the @tanstack/react-table
 * DataTable wrapper. Grouped by developer; each group header shows per-currency
 * subtotal chips (INV-31 — never summed across currencies). The last column
 * copies the per-entry payout text to the clipboard.
 */

function subtotalsFor(group: PayoutSummary['groups'][number] | undefined) {
  return group?.subtotalsByCurrency ?? [];
}

export function PayoutSummaryTable({ data, month }: { data: PayoutSummary; month?: string }) {
  const [expanded, setExpanded] = React.useState<ExpandedState>({});
  const [copyingId, setCopyingId] = React.useState<string | null>(null);

  // Map devId → its group for per-currency subtotal chips in the header row.
  const groupByDev = React.useMemo(() => {
    const m = new Map<string, PayoutSummary['groups'][number]>();
    for (const g of data.groups) m.set(g.devId, g);
    return m;
  }, [data.groups]);

  async function copyText(entryId: string) {
    setCopyingId(entryId);
    try {
      const { text } = await getPayoutText(entryId);
      await navigator.clipboard.writeText(text);
      toast.success('Выписка скопирована');
    } catch {
      toast.error('Не удалось получить выписку');
    } finally {
      setCopyingId(null);
    }
  }

  const columns: ColumnDef<PayoutSummaryRow>[] = [
    { accessorKey: 'devId', header: 'Разработчик', cell: ({ row }) => row.original.devName },
    { accessorKey: 'project', header: 'Проект' },
    { accessorKey: 'role', header: 'Роль', cell: ({ row }) => row.original.role ?? '—' },
    {
      accessorKey: 'payout',
      header: 'К выплате',
      cell: ({ row }) => (
        <span className="font-mono">
          {formatMoney(row.original.payout, row.original.payoutCurrency)}
        </span>
      ),
    },
    {
      accessorKey: 'paymentStatus',
      header: 'Статус',
      cell: ({ row }) => {
        const meta = statusMeta(row.original.paymentStatus);
        return (
          <Badge variant="outline" className={`gap-1.5 ${meta.badge}`}>
            <span className={`size-2 rounded-full ${meta.dot}`} />
            {meta.label}
          </Badge>
        );
      },
    },
    { accessorKey: 'curator', header: 'Куратор', cell: ({ row }) => row.original.curator ?? '—' },
    { accessorKey: 'payer', header: 'Плательщик', cell: ({ row }) => row.original.payer ?? '—' },
    { accessorKey: 'performer', header: 'ЮЛ', cell: ({ row }) => row.original.performer ?? '—' },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <div className="flex items-center justify-end gap-1">
          {month && row.original.performerId ? (
            <SplitDialog
              month={toMonthKey(month)}
              devId={row.original.devId}
              performerId={row.original.performerId}
              performer={row.original.performer}
            />
          ) : null}
          <Button
            variant="ghost"
            size="icon"
            aria-label="Скопировать выписку"
            disabled={copyingId === row.original.entryId}
            onClick={() => copyText(row.original.entryId)}
          >
            {copyingId === row.original.entryId ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <ClipboardCopy className="size-4" />
            )}
          </Button>
        </div>
      ),
    },
  ];

  const renderGroupRow = (row: Row<PayoutSummaryRow>) => {
    const devId = row.getGroupingValue('devId') as string;
    const group = groupByDev.get(devId);
    const subtotals = subtotalsFor(group);
    return (
      <TableRow className="bg-muted/50 font-medium" data-grouped="">
        <TableCell colSpan={9}>
          <button
            type="button"
            className="flex items-center gap-2"
            aria-expanded={row.getIsExpanded()}
            onClick={row.getToggleExpandedHandler()}
          >
            {row.getIsExpanded() ? (
              <ChevronDown className="size-4" />
            ) : (
              <ChevronRight className="size-4" />
            )}
            <span>{group?.devName ?? devId}</span>
            <span className="ml-2 flex flex-wrap gap-1">
              {subtotals.map((s) => (
                <Badge key={s.currency} variant="secondary" className="font-mono">
                  {formatMoney(s.amount, s.currency)}
                </Badge>
              ))}
            </span>
          </button>
        </TableCell>
      </TableRow>
    );
  };

  return (
    <DataTable
      columns={columns}
      data={data.rows}
      grouping={['devId']}
      expanded={expanded}
      onExpandedChange={setExpanded}
      renderGroupRow={renderGroupRow}
      emptyState={
        <div className="flex flex-col items-center gap-1 py-6 text-muted-foreground">
          <span>Ничего не найдено</span>
          <span className="text-xs">Измените период или фильтры</span>
        </div>
      }
    />
  );
}

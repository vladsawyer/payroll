import type { ChargeTarget, ReimbCategory, ReimbursementStatus } from '@payrollinc/shared';
import { AlertCircle, Receipt } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useProjectReimbursements } from '@/lib/api/reimbursements';
import { formatDate, formatRate } from '@/lib/format';
import { ChargeTargetSelect } from './charge-target-select';
import { categoryLabel } from './reimbursement-categories';
import {
  ReimbursementStatusBadge,
  STATUS_LABELS,
  STATUS_ORDER,
} from './reimbursement-status-badge';

/**
 * Project-card «Возмещения» tab content (F-26 / payroll-uwx). Pure read surface:
 * all curators' reimbursements on this project (G-01, unscoped), grouped by
 * curator with per-status sums grouped by currency. Reuses the shared status
 * badge + charge-target display + category labels + ru-RU money helper.
 */

/** Render per-currency amounts on their own lines (never cross-currency summed). */
function CurrencyAmounts({ amounts }: { amounts: Record<string, string> }) {
  const entries = Object.entries(amounts);
  if (entries.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="space-x-2">
      {entries.map(([currency, total]) => (
        <span key={currency} className="text-sm font-medium">
          {formatRate(total, currency)}
        </span>
      ))}
    </span>
  );
}

export function ProjectReimbursementsTab({ projectId }: { projectId: string }) {
  const { data, isLoading, isError, refetch } = useProjectReimbursements(projectId);

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-20 w-full" />
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    );
  }

  if (isError) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="size-4" />
        <AlertTitle>Не удалось загрузить возмещения по проекту</AlertTitle>
        <AlertDescription>
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            Повторить
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  if (!data || data.rows.length === 0) {
    return (
      <Card className="flex flex-col items-center justify-center gap-2 p-10 text-center">
        <Receipt className="size-10 text-muted-foreground" />
        <p className="font-medium">Возмещений по проекту нет</p>
        <p className="text-sm text-muted-foreground">
          Заявки кураторов по этому проекту появятся здесь.
        </p>
      </Card>
    );
  }

  const presentStatuses = STATUS_ORDER.filter((s) => data.totals[s] !== undefined);

  return (
    <div className="space-y-6">
      {/* Per-status summary strip */}
      <div className="flex flex-wrap gap-3">
        {presentStatuses.map((status) => {
          const sum = data.totals[status]!;
          return (
            <div key={status} className="rounded-lg border bg-muted/40 p-3 space-y-1">
              <ReimbursementStatusBadge status={status as ReimbursementStatus} />
              <div className="text-xs text-muted-foreground">{sum.count} заявок</div>
              <CurrencyAmounts amounts={sum.amountByCurrency} />
            </div>
          );
        })}
      </div>

      {/* Grouped-by-curator table */}
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Категория</TableHead>
              <TableHead className="text-right">Сумма</TableHead>
              <TableHead>Желаемая дата</TableHead>
              <TableHead>Источник списания</TableHead>
              <TableHead>Статус</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.byCurator.map((group) => (
              <CuratorGroup key={group.curatorUserId} group={group} rows={data.rows} />
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function CuratorGroup({
  group,
  rows,
}: {
  group: {
    curatorUserId: string;
    curatorName: string;
    statusSums: Record<string, { count: number; amountByCurrency: Record<string, string> }>;
  };
  rows: {
    id: string;
    createdBy: string;
    category: ReimbCategory;
    otherText: string | null;
    amount: string;
    currency: string;
    desiredPayDate: string | null;
    chargeTarget: ChargeTarget | null;
    status: ReimbursementStatus;
  }[];
}) {
  const groupRows = rows.filter((r) => r.createdBy === group.curatorUserId);
  return (
    <>
      <TableRow className="bg-muted/50">
        <TableCell colSpan={5} className="font-medium">
          {group.curatorName}
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            {Object.entries(group.statusSums)
              .map(([s, sum]) => `${STATUS_LABELS[s as ReimbursementStatus]}: ${sum.count}`)
              .join(' · ')}
          </span>
        </TableCell>
      </TableRow>
      {groupRows.map((r) => (
        <TableRow key={r.id}>
          <TableCell>{categoryLabel(r.category, r.otherText)}</TableCell>
          <TableCell className="text-right">{formatRate(r.amount, r.currency)}</TableCell>
          <TableCell>{formatDate(r.desiredPayDate)}</TableCell>
          <TableCell>
            <ChargeTargetSelect value={r.chargeTarget} readOnly />
          </TableCell>
          <TableCell>
            <ReimbursementStatusBadge status={r.status} />
          </TableCell>
        </TableRow>
      ))}
    </>
  );
}

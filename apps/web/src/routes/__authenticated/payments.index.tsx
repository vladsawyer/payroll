import { createFileRoute, redirect } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, Inbox, Lock } from 'lucide-react';
import { useState } from 'react';
import { CalcBreakdownDialog } from '@/components/payments/calc-breakdown-dialog';
import { DeferControl } from '@/components/payments/defer-dialog';
import { EditableCell } from '@/components/payments/editable-cell';
import { ReservePanel } from '@/components/payments/reserve-panel';
import { StatusToggle } from '@/components/payments/status-toggle';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { getSession, useSession } from '@/lib/auth-client';
import { type EntryRow, usePayments, useUpdateEntry } from '@/lib/payments/api';
import {
  currentMonthKey,
  formatMoney,
  formatMonthRu,
  recentMonths,
  shiftMonth,
} from '@/lib/payments/format';

/**
 * «Выплаты» — the payments page shell + 11-column entries table (epic
 * payroll-b7w). `month` is URL-driven (validateSearch) so the view is
 * shareable/back-safe. The Статус cell hosts eg8's StatusToggle + 3xp's defer
 * control; the Reserve panel mounts above the table (single-month only).
 */

type Search = { month: string };

export const Route = createFileRoute('/__authenticated/payments/')({
  validateSearch: (search: Record<string, unknown>): Search => ({
    month: typeof search.month === 'string' ? search.month : currentMonthKey(),
  }),
  beforeLoad: async ({ search }) => {
    // FD reads the all-curators payout summary, not the curator entries list
    // (the GET /payments role-branch returns the summary shape for FD, payroll-2pp).
    const session = await getSession();
    if (session.data?.user?.role === 'fd') {
      throw redirect({ to: '/payments/summary', search: { month: search.month } });
    }
  },
  component: PaymentsPage,
});

const COLUMNS = [
  'Разработчик',
  'Проект',
  'Роль',
  'Вид',
  'Ставка',
  'Отработано',
  'К выплате',
  'Статус',
  'Комментарий',
  'Плательщик',
  'ЮЛ',
] as const;
const SKELETON_ROWS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];

function PaymentsPage() {
  const { month } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data: session } = useSession();
  const role = session?.user?.role === 'fd' ? 'fd' : 'curator';

  const query = usePayments(month);
  const updateEntry = useUpdateEntry(month);
  const [breakdownEntry, setBreakdownEntry] = useState<EntryRow | null>(null);

  function setMonth(next: string) {
    navigate({ search: { month: next } });
  }

  const months = recentMonths(currentMonthKey(), 18);
  if (!months.includes(month)) months.unshift(month);

  return (
    <TooltipProvider>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Выплаты</h1>
          <p className="text-muted-foreground">{formatMonthRu(month)}</p>
        </div>

        {/* Toolbar: month picker (left); FD range controls slot (right, future). */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="icon"
              aria-label="Предыдущий месяц"
              onClick={() => setMonth(shiftMonth(month, -1))}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <Select value={month} onValueChange={setMonth}>
              <SelectTrigger className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {months.map((m) => (
                  <SelectItem key={m} value={m}>
                    {formatMonthRu(m)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="icon"
              aria-label="Следующий месяц"
              onClick={() => setMonth(shiftMonth(month, 1))}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
          <div />
        </div>

        {query.data?.reserve ? <ReservePanel reserve={query.data.reserve} month={month} /> : null}

        {query.isError ? (
          <Alert variant="destructive">
            <AlertDescription className="flex items-center justify-between gap-2">
              Не удалось загрузить выплаты.
              <Button variant="outline" size="sm" onClick={() => query.refetch()}>
                Повторить
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  {COLUMNS.map((c) => (
                    <TableHead
                      key={c}
                      className={
                        c === 'Ставка' || c === 'Отработано' || c === 'К выплате'
                          ? 'text-right'
                          : ''
                      }
                    >
                      {c}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {query.isLoading ? (
                  SKELETON_ROWS.map((s) => (
                    <TableRow key={s}>
                      {COLUMNS.map((c) => (
                        <TableCell key={c}>
                          <Skeleton className="h-5 w-full" />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : query.data && query.data.entries.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={COLUMNS.length} className="py-12 text-center">
                      <Inbox className="mx-auto mb-2 size-8 text-muted-foreground" />
                      <p className="font-medium">За этот месяц записей нет</p>
                      <p className="text-sm text-muted-foreground">
                        Записи создаются из ваших назначений при первом открытии месяца.
                      </p>
                    </TableCell>
                  </TableRow>
                ) : (
                  query.data?.entries.map((entry) => (
                    <EntryTableRow
                      key={entry.id}
                      entry={entry}
                      month={month}
                      role={role}
                      onUpdate={(patch) =>
                        updateEntry.mutate({ id: entry.id, version: entry.version, patch })
                      }
                      pending={updateEntry.isPending && updateEntry.variables?.id === entry.id}
                      onOpenBreakdown={() => setBreakdownEntry(entry)}
                    />
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        )}

        {breakdownEntry ? (
          <CalcBreakdownDialog
            entry={breakdownEntry}
            open={Boolean(breakdownEntry)}
            onOpenChange={(o) => !o && setBreakdownEntry(null)}
          />
        ) : null}
      </div>
    </TooltipProvider>
  );
}

function EntryTableRow({
  entry,
  month,
  role,
  onUpdate,
  pending,
  onOpenBreakdown,
}: {
  entry: EntryRow;
  month: string;
  role: 'curator' | 'fd';
  onUpdate: (patch: { worked?: string; comment?: string | null }) => void;
  pending: boolean;
  onOpenBreakdown: () => void;
}) {
  const locked = entry.entryEditLocked;
  return (
    <TableRow>
      <TableCell className="font-medium">
        <span className="inline-flex items-center gap-1">
          {entry.developer}
          {locked ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Lock className="size-3 text-muted-foreground" />
              </TooltipTrigger>
              <TooltipContent>
                Редактирование закрыто: выплата готова/оплачена или есть сплиты
              </TooltipContent>
            </Tooltip>
          ) : null}
        </span>
      </TableCell>
      <TableCell className="text-muted-foreground">{entry.project}</TableCell>
      <TableCell>{entry.clientRole ?? '—'}</TableCell>
      <TableCell>
        <Badge variant="outline">{entry.rateType === 'hourly' ? 'Почасовая' : 'Помесячная'}</Badge>
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {formatMoney(entry.rate, entry.breakdown.rateCurrency)}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {locked ? (
          <span className="text-muted-foreground">{entry.worked}</span>
        ) : (
          <EditableCell
            value={entry.worked}
            numeric
            pending={pending}
            onCommit={(worked) => onUpdate({ worked })}
          />
        )}
      </TableCell>
      <TableCell className="text-right">
        <button
          type="button"
          className="tabular-nums underline-offset-2 hover:underline"
          onClick={onOpenBreakdown}
        >
          {formatMoney(entry.payout, entry.breakdown.payoutCurrency)}
        </button>
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-1">
          <StatusToggle entry={entry} month={month} role={role} />
          <DeferControl entry={entry} month={month} role={role} />
        </div>
      </TableCell>
      <TableCell className="max-w-[14rem]">
        {locked ? (
          <span className="block truncate text-muted-foreground">{entry.comment ?? '—'}</span>
        ) : (
          <EditableCell
            value={entry.comment ?? ''}
            pending={pending}
            onCommit={(comment) => onUpdate({ comment: comment === '' ? null : comment })}
          />
        )}
      </TableCell>
      <TableCell className="text-muted-foreground">{entry.contractor ?? '—'}</TableCell>
      <TableCell className="text-muted-foreground">{entry.performer ?? '—'}</TableCell>
    </TableRow>
  );
}

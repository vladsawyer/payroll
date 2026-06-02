import { useQuery } from '@tanstack/react-query';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { useState } from 'react';
import { MultiSelect, type MultiSelectOption } from '@/components/payments/multi-select';
import { PayoutSummaryTable } from '@/components/payments/payout-summary-table';
import { statusMeta } from '@/components/payments/status-meta';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { listUsers } from '@/lib/api';
import { useContractors } from '@/lib/api/contractors';
import { useDevelopers } from '@/lib/api/developers';
import { listProjects } from '@/lib/api/projects';
import { getSession } from '@/lib/auth-client';
import { type SummaryFilters, usePayoutSummary } from '@/lib/payments/api';
import { currentMonthKey, formatMoney, formatMonthRu, recentMonths } from '@/lib/payments/format';

/**
 * «Свод выплат» — the FD payout summary view (payroll-2pp). FD-only (a curator
 * is redirected). Server-side filtering: every control writes to the query key,
 * which the server reduces to one consistent { rows, groups, summary } snapshot.
 * Per-currency amounts are never summed across currencies (INV-31).
 */

type Search = {
  month: string;
  range?: boolean;
  endMonth?: string;
  developerIds?: string[];
  projectIds?: string[];
  paymentStatuses?: string[];
  payerIds?: string[];
  curatorIds?: string[];
};

function asStrArr(v: unknown): string[] | undefined {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === 'string' && v) return v.split(',');
  return undefined;
}

export const Route = createFileRoute('/__authenticated/payments/summary')({
  beforeLoad: async () => {
    const session = await getSession();
    if (session.data?.user?.role !== 'fd') {
      throw redirect({ to: '/payments', search: { month: currentMonthKey() } });
    }
  },
  validateSearch: (search: Record<string, unknown>): Search => ({
    month: typeof search.month === 'string' ? search.month : currentMonthKey(),
    range: search.range === true || search.range === 'true',
    endMonth: typeof search.endMonth === 'string' ? search.endMonth : undefined,
    developerIds: asStrArr(search.developerIds),
    projectIds: asStrArr(search.projectIds),
    paymentStatuses: asStrArr(search.paymentStatuses),
    payerIds: asStrArr(search.payerIds),
    curatorIds: asStrArr(search.curatorIds),
  }),
  component: SummaryPage,
});

const STATUS_OPTIONS = ['not_ready', 'ready', 'deferred', 'payment_ready', 'paid'];

function SummaryPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [months] = useState(() => recentMonths(currentMonthKey(), 18));

  const rangeInvalid = Boolean(search.range) && !search.endMonth;

  const filters: SummaryFilters = {
    month: search.month,
    range: search.range,
    endMonth: search.endMonth,
    developerIds: search.developerIds,
    projectIds: search.projectIds,
    paymentStatuses: search.paymentStatuses,
    payerIds: search.payerIds,
    curatorIds: search.curatorIds,
  };

  const query = usePayoutSummary(filters, !rangeInvalid);

  // Filter option directories.
  const developers = useDevelopers({});
  const contractors = useContractors({});
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => listProjects() });
  const users = useQuery({ queryKey: ['users'], queryFn: () => listUsers() });

  const devOptions: MultiSelectOption[] = (developers.data?.developers ?? []).map((d) => ({
    value: d.id,
    label: d.name,
  }));
  const projectOptions: MultiSelectOption[] = (projects.data?.projects ?? []).map((p) => ({
    value: p.id,
    label: p.name,
  }));
  const payerOptions: MultiSelectOption[] = (contractors.data?.contractors ?? []).map((c) => ({
    value: c.id,
    label: c.displayName,
    badge: (
      <Badge variant="outline" className="ml-2">
        {c.jurisdiction}
      </Badge>
    ),
  }));
  const curatorOptions: MultiSelectOption[] = (users.data?.users ?? [])
    .filter((u) => u.role === 'curator')
    .map((u) => ({ value: u.id, label: u.name }));
  const statusOptions: MultiSelectOption[] = STATUS_OPTIONS.map((s) => ({
    value: s,
    label: statusMeta(s).label,
  }));

  function patch(next: Partial<Search>) {
    navigate({ search: { ...search, ...next } });
  }

  const hasFilters = Boolean(
    search.developerIds?.length ||
      search.projectIds?.length ||
      search.paymentStatuses?.length ||
      search.payerIds?.length ||
      search.curatorIds?.length
  );

  function resetFilters() {
    navigate({ search: { month: search.month } });
  }

  const periodLabel =
    search.range && search.endMonth
      ? `${formatMonthRu(search.month)} – ${formatMonthRu(search.endMonth)}`
      : formatMonthRu(search.month);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Свод выплат</h1>
          <p className="text-muted-foreground">{periodLabel}</p>
        </div>
        {hasFilters ? (
          <Button variant="outline" onClick={resetFilters}>
            Сбросить фильтры
          </Button>
        ) : null}
      </div>

      {/* Period + filter bar */}
      <div className="space-y-3 rounded-md border p-3">
        <div className="flex flex-wrap items-center gap-3">
          <Select value={search.month} onValueChange={(m) => patch({ month: m })}>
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
          <span className="flex items-center gap-2 text-sm">
            <Switch
              checked={Boolean(search.range)}
              aria-label="Диапазон месяцев"
              onCheckedChange={(c) =>
                patch({ range: c, endMonth: c ? search.endMonth : undefined })
              }
            />
            Диапазон
          </span>
          {search.range ? (
            <Select value={search.endMonth ?? ''} onValueChange={(m) => patch({ endMonth: m })}>
              <SelectTrigger className="w-48">
                <SelectValue placeholder="По месяц" />
              </SelectTrigger>
              <SelectContent>
                {months.map((m) => (
                  <SelectItem key={m} value={m}>
                    {formatMonthRu(m)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
        </div>
        {rangeInvalid ? <p className="text-xs text-destructive">Укажите конечный месяц</p> : null}
        <div className="flex flex-wrap gap-2">
          <MultiSelect
            label="Разработчик"
            options={devOptions}
            value={search.developerIds ?? []}
            onChange={(v) => patch({ developerIds: v.length ? v : undefined })}
          />
          <MultiSelect
            label="Проект"
            options={projectOptions}
            value={search.projectIds ?? []}
            onChange={(v) => patch({ projectIds: v.length ? v : undefined })}
          />
          <MultiSelect
            label="Статус"
            options={statusOptions}
            value={search.paymentStatuses ?? []}
            onChange={(v) => patch({ paymentStatuses: v.length ? v : undefined })}
          />
          <MultiSelect
            label="Плательщик"
            options={payerOptions}
            value={search.payerIds ?? []}
            onChange={(v) => patch({ payerIds: v.length ? v : undefined })}
          />
          <MultiSelect
            label="Куратор"
            options={curatorOptions}
            value={search.curatorIds ?? []}
            onChange={(v) => patch({ curatorIds: v.length ? v : undefined })}
          />
        </div>
      </div>

      {/* Grid */}
      <div className="overflow-x-auto rounded-md border">
        {query.isLoading ? (
          <div className="space-y-2 p-4">
            {['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'].map((k) => (
              <Skeleton key={k} className="h-8 w-full" />
            ))}
          </div>
        ) : query.isError ? (
          <Alert variant="destructive" className="m-4">
            <AlertDescription className="flex items-center justify-between gap-2">
              Не удалось загрузить свод
              <Button variant="outline" size="sm" onClick={() => query.refetch()}>
                Повторить
              </Button>
            </AlertDescription>
          </Alert>
        ) : query.data ? (
          <PayoutSummaryTable data={query.data} month={search.month} />
        ) : null}
      </div>

      {/* Summary block (6 sections) */}
      {query.data ? <SummaryBlock data={query.data} /> : null}
    </div>
  );
}

function SummaryBlock({
  data,
}: {
  data: NonNullable<ReturnType<typeof usePayoutSummary>['data']>;
}) {
  return (
    <div className="space-y-4">
      <Separator />
      <h2 className="text-xl font-semibold">Итоги</h2>
      <div className="grid gap-4 md:grid-cols-3">
        {data.summary.statusSections.map((s) => {
          const meta = statusMeta(s.status);
          return (
            <Card key={s.status}>
              <CardHeader className="flex-row items-center justify-between gap-2 space-y-0">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Badge variant="outline" className={`gap-1.5 ${meta.badge}`}>
                    <span className={`size-2 rounded-full ${meta.dot}`} />
                    {meta.label}
                  </Badge>
                </CardTitle>
                <span className="text-sm text-muted-foreground">{s.count}</span>
              </CardHeader>
              <CardContent className="space-y-1">
                {s.amountsByCurrency.length === 0 ? (
                  <p className="text-sm text-muted-foreground">—</p>
                ) : (
                  s.amountsByCurrency.map((a) => (
                    <p key={a.currency} className="text-right font-mono text-sm">
                      {formatMoney(a.amount, a.currency)}
                    </p>
                  ))
                )}
              </CardContent>
            </Card>
          );
        })}
        {data.summary.currencySections.map((c) => (
          <Card key={c.currency}>
            <CardHeader className="space-y-0">
              <CardTitle className="text-base">{c.currency}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-right font-mono text-lg text-primary">
                {formatMoney(c.total, c.currency)}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

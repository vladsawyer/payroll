import type { DaysMap } from '@payrollinc/shared';
import { createFileRoute } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { SyncToPaymentsButton } from '@/components/timesheet/sync-to-payments-button';
import { TimesheetGrid } from '@/components/timesheet/timesheet-grid';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { currentMonthKey, formatMonthRu, recentMonths, shiftMonth } from '@/lib/payments/format';
import { useClientTimesheet, useUpsertTimesheetEntry } from '@/lib/timesheet/api';

/**
 * «Таймшит» — the per-client hours grid (payroll-cd8 / F-22). `month` is
 * URL-driven (validateSearch). Renders one `TimesheetGrid` per project (UR-22 —
 * единая сетка по всем проектам заказчика). The «→ В выплаты» action
 * (payroll-nat) sits in the toolbar, gated on the aggregate `totalFilledHours`.
 */

type Search = { month: string };

export const Route = createFileRoute('/__authenticated/clients/$clientId/timesheet')({
  validateSearch: (search: Record<string, unknown>): Search => ({
    month: typeof search.month === 'string' ? search.month : currentMonthKey(),
  }),
  component: TimesheetPage,
});

function TimesheetPage() {
  const { clientId } = Route.useParams();
  const { month } = Route.useSearch();
  const navigate = Route.useNavigate();
  const query = useClientTimesheet(clientId, month);
  const upsert = useUpsertTimesheetEntry(clientId, month);

  function setMonth(next: string) {
    navigate({ search: { month: next } });
  }
  function onCommit(teamMemberId: string, version: number, days: DaysMap) {
    // The grid commits at the (project, member) level; resolve the project from
    // the cached data so the PATCH path is complete.
    const project = query.data?.projects.find((p) =>
      p.members.some((mm) => mm.teamMemberId === teamMemberId)
    );
    if (!project) return;
    upsert.mutate({ projectId: project.projectId, teamMemberId, version, days });
  }

  const months = recentMonths(currentMonthKey(), 18);
  if (!months.includes(month)) months.unshift(month);

  const totalFilledHours =
    query.data?.projects.reduce((acc, p) => acc + p.totalFilledHours, 0) ?? 0;
  const participantsWithHours =
    query.data?.projects.reduce(
      (acc, p) => acc + p.members.filter((mm) => mm.totalHours > 0).length,
      0
    ) ?? 0;
  // The norm/source is per-project, but a client month shares one calc month, so
  // use the first project's values for the toolbar chip.
  const firstProject = query.data?.projects[0];

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Таймшит</h1>
        <p className="text-muted-foreground">
          {query.data?.clientName ?? '…'} · {formatMonthRu(month)}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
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
              {months.map((mm) => (
                <SelectItem key={mm} value={mm}>
                  {formatMonthRu(mm)}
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
        <div className="flex items-center gap-2">
          {firstProject && firstProject.workHoursSource !== 'unset' ? (
            <Badge variant="secondary">
              Норма: {firstProject.workHours} ч ({firstProject.workDays} раб. дн.)
            </Badge>
          ) : null}
          <SyncToPaymentsButton
            clientId={clientId}
            month={month}
            totalFilledHours={totalFilledHours}
            participantsWithHours={participantsWithHours}
          />
        </div>
      </div>

      {firstProject?.workHoursSource === 'unset' ? (
        <Alert variant="destructive">
          <AlertTitle>Не задан рабочий календарь</AlertTitle>
          <AlertDescription>
            Укажите work_days в Параметрах ФД — иначе норма часов и переработки не рассчитываются.
          </AlertDescription>
        </Alert>
      ) : null}

      {query.isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : query.isError ? (
        <Alert variant="destructive">
          <AlertTitle>Не удалось загрузить таймшит</AlertTitle>
          <AlertDescription>Обновите страницу или попробуйте позже.</AlertDescription>
        </Alert>
      ) : query.data && query.data.projects.length === 0 ? (
        <Card>
          <CardContent className="text-muted-foreground py-8 text-center text-sm">
            У заказчика нет проектов
          </CardContent>
        </Card>
      ) : (
        query.data?.projects.map((grid) => (
          <TimesheetGrid key={grid.projectId} grid={grid} onCommit={onCommit} />
        ))
      )}
    </div>
  );
}

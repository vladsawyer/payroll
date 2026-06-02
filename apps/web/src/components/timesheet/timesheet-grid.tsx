import type { DaysMap, TimesheetGridResponse } from '@payrollinc/shared';
import { Zap } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { formatMoney } from '@/lib/payments/format';
import { cn } from '@/lib/utils';

/**
 * One project's timesheet grid (payroll-cd8 / F-22). Sticky ФИО column, weekend
 * grey/disabled cells (`Date.getUTCDay ∈ {0,6}`, UR-22), number inputs (step
 * 0.5 / 0..24), per-row FT 8h toggle, «Ч итого» orange overtime, tfoot day
 * totals + Исполнителю/Заказчику currency rows. Cell commits (blur/Enter) and
 * FT toggle both PATCH the member's whole day map via `onCommit`.
 */

const WEEKDAY_LETTERS = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

function monthParts(month: string): { year: number; m: number } {
  const [y, mm] = month.split('-').map(Number);
  return { year: y, m: mm };
}

function isWorkingDay(year: number, m: number, day: number): boolean {
  const dow = new Date(Date.UTC(year, m - 1, day)).getUTCDay();
  return dow !== 0 && dow !== 6;
}

function weekdayLetter(year: number, m: number, day: number): string {
  return WEEKDAY_LETTERS[new Date(Date.UTC(year, m - 1, day)).getUTCDay()];
}

export function TimesheetGrid({
  grid,
  onCommit,
}: {
  grid: TimesheetGridResponse;
  onCommit: (teamMemberId: string, version: number, days: DaysMap) => void;
}) {
  const { year, m } = monthParts(grid.month);
  const dayCols = Array.from({ length: grid.monthDays }, (_, i) => i + 1);
  const showOvertime = grid.workHoursSource !== 'unset';

  if (grid.members.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{grid.projectName}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground py-8 text-center text-sm">
            В этом проекте нет активных участников
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="text-base">{grid.projectName}</CardTitle>
        <CardDescription>Заполнено: {grid.totalFilledHours} ч</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <Table className="text-xs">
          <TableHeader>
            <TableRow>
              <TableHead className="bg-background sticky left-0 z-[2] min-w-[200px] border-r">
                ФИО
              </TableHead>
              <TableHead className="text-center">FT</TableHead>
              {dayCols.map((d) => {
                const weekend = !isWorkingDay(year, m, d);
                return (
                  <TableHead
                    key={d}
                    className={cn(
                      'w-12 text-center tabular-nums',
                      weekend && 'bg-muted text-muted-foreground'
                    )}
                  >
                    <div>{d}</div>
                    <div className="text-[10px] font-normal">{weekdayLetter(year, m, d)}</div>
                  </TableHead>
                );
              })}
              <TableHead className="bg-background sticky right-0 z-[2] border-l text-center">
                Ч итого
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {grid.members.map((member) => {
              const overtime = showOvertime && member.overtime;
              return (
                <TableRow key={member.teamMemberId} className="group">
                  <TableCell className="bg-background group-hover:bg-muted/50 sticky left-0 z-[2] border-r">
                    <div className="max-w-[200px] truncate font-medium">{member.name}</div>
                    <div className="text-muted-foreground text-[11px]">
                      {member.roleName ?? '—'}
                    </div>
                  </TableCell>
                  <TableCell className="text-center">
                    <FtToggle
                      member={member}
                      year={year}
                      m={m}
                      monthDays={grid.monthDays}
                      onCommit={onCommit}
                    />
                  </TableCell>
                  {dayCols.map((d) => {
                    const weekend = !isWorkingDay(year, m, d);
                    return (
                      <TableCell
                        key={d}
                        className={cn('p-0 text-center', weekend && 'bg-muted')}
                      >
                        <DayCell
                          member={member}
                          day={d}
                          disabled={weekend}
                          onCommit={onCommit}
                        />
                      </TableCell>
                    );
                  })}
                  <TableCell
                    className={cn(
                      'bg-background group-hover:bg-muted/50 sticky right-0 z-[2] border-l text-center font-semibold tabular-nums',
                      overtime &&
                        'bg-orange-100 text-orange-600 dark:bg-orange-950/40 dark:text-orange-400'
                    )}
                  >
                    {overtime ? (
                      <TooltipProvider>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span>{member.totalHours}</span>
                          </TooltipTrigger>
                          <TooltipContent>
                            Переработка: +{member.totalHours - grid.workHours} ч
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    ) : (
                      member.totalHours
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="bg-muted sticky left-0 z-[2] border-r">Итого по дням</TableCell>
              <TableCell />
              {dayCols.map((d) => (
                <TableCell key={d} className="text-center tabular-nums">
                  {grid.dayTotals[String(d)] ?? ''}
                </TableCell>
              ))}
              <TableCell className="bg-muted sticky right-0 z-[2] border-l text-center tabular-nums">
                {grid.totalFilledHours}
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
        <div className="flex flex-col gap-1 p-3 text-xs">
          <CurrencyRow label="Исполнителю" totals={grid.totalsToPerformer} />
          <CurrencyRow label="Заказчику" totals={grid.totalsToClient} />
        </div>
      </CardContent>
    </Card>
  );
}

function CurrencyRow({
  label,
  totals,
}: {
  label: string;
  totals: { currency: string; amount: string }[];
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-muted-foreground w-24">{label}:</span>
      {totals.length === 0 ? (
        <span className="text-muted-foreground">—</span>
      ) : (
        totals.map((t) => (
          <span key={t.currency} className="tabular-nums">
            {formatMoney(t.amount, t.currency)}
          </span>
        ))
      )}
    </div>
  );
}

function DayCell({
  member,
  day,
  disabled,
  onCommit,
}: {
  member: TimesheetGridResponse['members'][number];
  day: number;
  disabled: boolean;
  onCommit: (teamMemberId: string, version: number, days: DaysMap) => void;
}) {
  const stored = member.days[String(day)];
  const [value, setValue] = useState(stored === undefined ? '' : String(stored));

  function commit() {
    const trimmed = value.trim();
    const next: DaysMap = { ...member.days };
    if (trimmed === '' || Number(trimmed) === 0) {
      delete next[String(day)];
    } else {
      next[String(day)] = Number(trimmed);
    }
    // Skip a no-op commit.
    if ((stored === undefined ? '' : String(stored)) === trimmed) return;
    onCommit(member.teamMemberId, member.version, next);
  }

  return (
    <Input
      type="number"
      step={0.5}
      min={0}
      max={24}
      disabled={disabled}
      value={value}
      placeholder={disabled ? '' : '·'}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setValue(stored === undefined ? '' : String(stored));
      }}
      className="h-8 w-12 rounded-none border-0 bg-transparent text-center tabular-nums shadow-none focus-visible:ring-1 focus-visible:ring-inset"
    />
  );
}

function FtToggle({
  member,
  year,
  m,
  monthDays,
  onCommit,
}: {
  member: TimesheetGridResponse['members'][number];
  year: number;
  m: number;
  monthDays: number;
  onCommit: (teamMemberId: string, version: number, days: DaysMap) => void;
}) {
  const workingDays: number[] = [];
  for (let d = 1; d <= monthDays; d++) {
    if (isWorkingDay(year, m, d)) workingDays.push(d);
  }
  const allEight = workingDays.length > 0 && workingDays.every((d) => member.days[String(d)] === 8);

  function toggle() {
    const next: DaysMap = {};
    if (!allEight) {
      for (const d of workingDays) next[String(d)] = 8;
    }
    onCommit(member.teamMemberId, member.version, next);
  }

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant={allEight ? 'secondary' : 'ghost'} size="sm" onClick={toggle}>
            <Zap className="size-3" />
            8ч
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {allEight ? 'Снять 8ч' : 'Заполнить 8ч по рабочим дням'}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

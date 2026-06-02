import type {
  DashboardByCurrency,
  DashboardByStatus,
  DashboardEdoPending,
} from '@payrollinc/shared';
import { Calendar, CheckCircle2, Coins } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { paymentStatusLabel } from '@/lib/labels';

/* ---- Month picker -------------------------------------------------------- */

/** «месяц год» e.g. «июнь 2026 г.» from a 'YYYY-MM' key. */
function monthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  return new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' }).format(
    new Date(Date.UTC(y, m - 1, 1))
  );
}

export function MonthPicker({
  month,
  months,
  onChange,
}: {
  month: string;
  months: string[];
  onChange: (month: string) => void;
}) {
  return (
    <Select value={month} onValueChange={onChange}>
      <SelectTrigger className="w-[200px]">
        <Calendar className="h-4 w-4 mr-2 opacity-60" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {months.map((m) => (
          <SelectItem key={m} value={m}>
            {monthLabel(m)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/* ---- «По валютам» -------------------------------------------------------- */

const CHART_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
];

export function ByCurrencySection({ data }: { data: DashboardByCurrency[] }) {
  const chartData = data.map((d, i) => ({
    currency: d.currency,
    total: Number(d.total),
    fill: CHART_COLORS[i % CHART_COLORS.length],
  }));
  const config: ChartConfig = { total: { label: 'Сумма' } };

  return (
    <Card>
      <CardHeader>
        <CardTitle>По валютам</CardTitle>
        <CardDescription>Сумма выплат по валютам за месяц</CardDescription>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <div className="flex min-h-[260px] flex-col items-center justify-center text-center">
            <Coins className="h-10 w-10 text-muted-foreground mb-2" />
            <p className="text-sm text-muted-foreground">Нет выплат за выбранный месяц</p>
          </div>
        ) : (
          <ChartContainer config={config} className="min-h-[260px] w-full">
            <BarChart accessibilityLayer data={chartData}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="currency" tickLine={false} axisLine={false} />
              <YAxis tickLine={false} axisLine={false} width={48} />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Bar dataKey="total" radius={4} />
            </BarChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}

/* ---- «По статусам» (5 stat tiles, zero-filled) --------------------------- */

export function ByStatusSection({ data }: { data: DashboardByStatus[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>По статусам</CardTitle>
        <CardDescription>Распределение записей по статусам выплат</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {data.map((s, i) => (
            <div
              key={s.status}
              className="rounded-lg border p-3"
              style={{ borderLeftColor: CHART_COLORS[i % CHART_COLORS.length], borderLeftWidth: 4 }}
            >
              <div className="text-2xl font-semibold">
                {new Intl.NumberFormat('ru-RU').format(s.count)}
              </div>
              <div className="text-xs text-muted-foreground">{paymentStatusLabel(s.status)}</div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

/* ---- «ЭДО-нотификации» --------------------------------------------------- */

function edoMonthLabel(monthDate: string): string {
  const [y, m] = monthDate.split('-').map(Number);
  return new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' }).format(
    new Date(Date.UTC(y, m - 1, 1))
  );
}

export function EdoPendingSection({ data }: { data: DashboardEdoPending[] }) {
  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <CardTitle>ЭДО-нотификации</CardTitle>
        <CardDescription>Документы, ожидающие подписания ЭДО</CardDescription>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <CheckCircle2 className="h-10 w-10 text-green-600 mb-3" />
            <p className="text-sm">Нет несигнатурных ЭДО</p>
            <p className="text-xs text-muted-foreground">Все документы за месяц подписаны</p>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Разработчик</TableHead>
                <TableHead>Месяц</TableHead>
                <TableHead>Статус</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((row) => (
                <TableRow key={row.docTaskId}>
                  <TableCell>{row.devName}</TableCell>
                  <TableCell>{edoMonthLabel(row.month)}</TableCell>
                  <TableCell>
                    <Badge variant="destructive">Не подписано</Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

import { createFileRoute } from '@tanstack/react-router';
import { AlertCircle, Inbox } from 'lucide-react';
import { AuditPanel } from '@/components/doc-tasks/AuditPanel';
import { CuratorPanel } from '@/components/doc-tasks/CuratorPanel';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useDocTasks } from '@/lib/api/doc-tasks';
import { useSession } from '@/lib/auth-client';
import { currentMonthKey, formatMonthRu, recentMonths } from '@/lib/payments/format';

/**
 * «Закрывающие документы» (F-27 payroll-icw + F-28 payroll-58y). One route, two
 * role-scoped panels over the same doc_tasks data: a curator sees own paid-RUB
 * tasks (editable task + readiness); DocRole·FD see the all-curators audit with
 * form-docs + sign-edo actions. A user has exactly ONE role (G-06) → exactly one
 * panel renders. `month` is URL-driven for shareable/back-safe views.
 */

type Search = { month: string };

export const Route = createFileRoute('/__authenticated/doc-tasks')({
  validateSearch: (search: Record<string, unknown>): Search => ({
    month: typeof search.month === 'string' ? search.month : currentMonthKey(),
  }),
  component: DocTasksPage,
});

function DocTasksPage() {
  const { data: session } = useSession();
  const role = session?.user?.role;
  const isCurator = role === 'curator';
  const isDocRole = role === 'docrole';

  const { month } = Route.useSearch();
  const navigate = Route.useNavigate();
  const setMonth = (m: string) => navigate({ search: { month: m } });

  const { data, isLoading, isError, refetch } = useDocTasks(month);
  const rows = data?.docTasks ?? [];

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Закрывающие документы</h1>
          <p className="text-muted-foreground">
            {isCurator ? 'Ваши задачи по документам' : 'Аудит по всем кураторам'}
          </p>
        </div>
        <Select value={month} onValueChange={setMonth}>
          <SelectTrigger className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {recentMonths(currentMonthKey(), 12).map((m) => (
              <SelectItem key={m} value={m}>
                {formatMonthRu(m)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{isCurator ? 'Мои задачи' : 'Все задачи по документам'}</CardTitle>
        </CardHeader>
        <CardContent>
          {isError ? (
            <Alert variant="destructive">
              <AlertCircle className="size-4" />
              <AlertTitle>Не удалось загрузить документы</AlertTitle>
              <AlertDescription>
                <Button variant="outline" size="sm" onClick={() => refetch()}>
                  Повторить
                </Button>
              </AlertDescription>
            </Alert>
          ) : isLoading ? (
            <div className="space-y-2">
              {['s1', 's2', 's3', 's4', 's5'].map((k) => (
                <Skeleton key={k} className="h-10 w-full" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-12 text-center">
              <Inbox className="size-10 text-muted-foreground" />
              <p className="font-medium">Нет задач по документам за {formatMonthRu(month)}</p>
              <p className="text-sm text-muted-foreground">
                {isCurator
                  ? 'Задачи появятся после оплаты RUB-выплат'
                  : 'Кураторы ещё не завели задачи'}
              </p>
            </div>
          ) : isCurator ? (
            <CuratorPanel rows={rows} />
          ) : (
            <AuditPanel rows={rows} isDocRole={isDocRole} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import {
  ByCurrencySection,
  ByStatusSection,
  EdoPendingSection,
  MonthPicker,
} from '@/components/dashboard/sections';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { getDashboard } from '@/lib/api';
import { useSession } from '@/lib/auth-client';
import { currentMonthKey, recentMonths } from '@/lib/payments/format';

type Search = { month: string };

export const Route = createFileRoute('/__authenticated/dashboard')({
  validateSearch: (search: Record<string, unknown>): Search => ({
    month: typeof search.month === 'string' ? search.month : currentMonthKey(),
  }),
  component: Dashboard,
});

function Dashboard() {
  const { data: session } = useSession();
  const role = session?.user?.role;
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const month = search.month;
  const months = recentMonths(currentMonthKey(), 12);

  // Hooks must run unconditionally; the query is disabled for non-FD (the API
  // would 403 anyway).
  const isFd = role === 'fd';
  const query = useQuery({
    queryKey: ['dashboard', month],
    queryFn: () => getDashboard(month),
    enabled: isFd,
  });

  // FD-only (UR-31). /dashboard is the universal landing for every role, so we
  // can't redirect non-FD elsewhere — render a friendly FD-only state instead.
  if (role && !isFd) {
    return (
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-6">
        <Card>
          <CardHeader>
            <CardTitle>Дашборд</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              Дашборд доступен только финансовому директору
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-6" lang="ru">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-3xl font-bold tracking-tight">Дашборд</h1>
        <MonthPicker
          month={month}
          months={months}
          onChange={(m) => navigate({ search: { month: m } })}
        />
      </div>

      {query.isError ? (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between gap-4">
            <span>Не удалось загрузить данные дашборда</span>
            <Button variant="outline" size="sm" onClick={() => query.refetch()}>
              Повторить
            </Button>
          </AlertDescription>
        </Alert>
      ) : query.isLoading || !query.data ? (
        <DashboardSkeleton />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <ByCurrencySection data={query.data.byCurrency} />
          <ByStatusSection data={query.data.byStatus} />
          <EdoPendingSection data={query.data.edoPending} />
        </div>
      )}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Skeleton className="h-[340px] w-full" />
      <Skeleton className="h-[340px] w-full" />
      <Skeleton className="h-[200px] w-full lg:col-span-2" />
    </div>
  );
}

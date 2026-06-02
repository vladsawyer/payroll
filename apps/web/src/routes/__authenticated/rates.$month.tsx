import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Info,
  Loader2,
  Lock,
  TriangleAlert,
} from 'lucide-react';
import { useState } from 'react';
import { CurrenciesTable } from '@/components/rates/currencies-table';
import { CurrencyPicker } from '@/components/rates/currency-picker';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useActivateCurrency,
  useCbrDictionary,
  useDeactivateCurrency,
  useFetchCbr,
  useRates,
  useUpdateCurrency,
  useUpdateWorkDays,
} from '@/lib/api/rates';
import { useSession } from '@/lib/auth-client';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Shift a 'YYYY-MM' by ±1 month. */
function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export const Route = createFileRoute('/__authenticated/rates/$month')({
  beforeLoad: ({ params }) => {
    if (!MONTH_RE.test(params.month)) {
      throw redirect({ to: '/rates/$month', params: { month: currentMonth() } });
    }
  },
  component: RatesPage,
});

function RatesPage() {
  const { month } = Route.useParams();
  const navigate = useNavigate();
  const { data: session } = useSession();
  const canEdit = session?.user?.role === 'fd';

  const ratesQuery = useRates(month);
  const dictionaryQuery = useCbrDictionary();
  const updateWorkDays = useUpdateWorkDays(month);
  const activate = useActivateCurrency(month);
  const updateCurrency = useUpdateCurrency(month);
  const deactivate = useDeactivateCurrency(month);
  const fetchCbr = useFetchCbr(month);

  const [workDaysDraft, setWorkDaysDraft] = useState<string | null>(null);
  const [cbrConfirm, setCbrConfirm] = useState(false);
  const [deactivateTarget, setDeactivateTarget] = useState<string | null>(null);

  const view = ratesQuery.data;
  const goMonth = (m: string) => navigate({ to: '/rates/$month', params: { month: m } });

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">
            Параметры расчёта
            {!canEdit && (
              <Badge variant="secondary" className="ml-3 align-middle">
                <Lock className="h-3 w-3 mr-1" /> Только просмотр
              </Badge>
            )}
          </h1>
          <p className="text-muted-foreground">Рабочие дни и активные валюты месяца</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            aria-label="Предыдущий месяц"
            onClick={() => goMonth(shiftMonth(month, -1))}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="font-mono text-sm w-20 text-center">{month}</span>
          <Button
            variant="outline"
            size="icon"
            aria-label="Следующий месяц"
            onClick={() => goMonth(shiftMonth(month, 1))}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
          {canEdit && (
            <Button onClick={() => setCbrConfirm(true)} disabled={fetchCbr.isPending}>
              {fetchCbr.isPending ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Download className="h-4 w-4 mr-2" />
              )}
              Загрузить с ЦБ
            </Button>
          )}
        </div>
      </div>

      {ratesQuery.isError ? (
        <Alert variant="destructive">
          <TriangleAlert className="h-4 w-4" />
          <AlertDescription className="flex items-center justify-between">
            Не удалось загрузить параметры расчёта
            <Button variant="outline" size="sm" onClick={() => ratesQuery.refetch()}>
              Повторить
            </Button>
          </AlertDescription>
        </Alert>
      ) : ratesQuery.isLoading || !view ? (
        <div className="space-y-6">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : (
        <>
          {!view.isRatesReady && (
            <Alert>
              <Info className="h-4 w-4" />
              <AlertDescription>
                Параметры расчёта не готовы: укажите количество рабочих дней и добавьте хотя бы одну
                валюту.
              </AlertDescription>
            </Alert>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Рабочие дни</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <Label htmlFor="work-days">Рабочих дней в месяце</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="work-days"
                  type="number"
                  min={0}
                  max={31}
                  inputMode="numeric"
                  disabled={!canEdit}
                  className="max-w-32"
                  placeholder={view.suggestedWorkDays != null ? String(view.suggestedWorkDays) : ''}
                  value={
                    workDaysDraft ?? (view.rates.workDays === 0 ? '' : String(view.rates.workDays))
                  }
                  onChange={(e) => setWorkDaysDraft(e.target.value)}
                  onBlur={() => {
                    if (workDaysDraft === null || workDaysDraft === '') return;
                    const n = Number(workDaysDraft);
                    if (Number.isInteger(n) && n !== view.rates.workDays) {
                      updateWorkDays.mutate({ workDays: n, version: view.version });
                    }
                    setWorkDaysDraft(null);
                  }}
                />
                {updateWorkDays.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              </div>
              {canEdit &&
                view.rates.workDays === 0 &&
                view.suggestedWorkDays != null &&
                ((suggested) => (
                  <p className="text-sm text-muted-foreground">
                    Предложено по производственному календарю: <strong>{suggested}</strong>{' '}
                    <Button
                      variant="link"
                      size="sm"
                      className="px-1"
                      onClick={() =>
                        updateWorkDays.mutate({ workDays: suggested, version: view.version })
                      }
                    >
                      Применить
                    </Button>
                  </p>
                ))(view.suggestedWorkDays)}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>Активные валюты</CardTitle>
              {canEdit && (
                <CurrencyPicker
                  options={dictionaryQuery.data?.currencies ?? []}
                  activeCodes={view.currencies.map((c) => c.currencyCode)}
                  onSelect={(code) => activate.mutate(code)}
                  disabled={activate.isPending}
                />
              )}
            </CardHeader>
            <CardContent>
              <CurrenciesTable
                currencies={view.currencies}
                canEdit={canEdit}
                onPatch={(code, patch) => updateCurrency.mutate({ code, patch })}
                onDeactivate={(code) => setDeactivateTarget(code)}
              />
            </CardContent>
          </Card>
        </>
      )}

      <AlertDialog open={cbrConfirm} onOpenChange={setCbrConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Загрузить курсы ЦБ?</AlertDialogTitle>
            <AlertDialogDescription>
              Будут обновлены только <strong>курс</strong> и <strong>номинал</strong> активных
              валют; спреды и количество рабочих дней не изменятся.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction onClick={() => fetchCbr.mutate()}>Загрузить</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={deactivateTarget != null}
        onOpenChange={(v) => !v && setDeactivateTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Убрать валюту {deactivateTarget} из расчёта?</AlertDialogTitle>
            <AlertDialogDescription>Курсы для этого месяца будут удалены.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deactivateTarget) deactivate.mutate(deactivateTarget);
                setDeactivateTarget(null);
              }}
            >
              Убрать
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

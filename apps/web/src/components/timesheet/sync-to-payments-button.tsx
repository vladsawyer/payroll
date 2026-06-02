import { CheckCircle2, Loader2, Send } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { ApiError } from '@/lib/api';
import { formatMonthRu } from '@/lib/payments/format';
import { useSyncToPayments } from '@/lib/timesheet/api';

/**
 * «→ В выплаты» action surface (payroll-nat / F-23). Lives in the cd8 timesheet
 * toolbar. Disabled when `totalFilledHours === 0` (UR-23). Confirms via an
 * AlertDialog (sync writes to payments), then fires the sync with a fresh
 * Idempotency-Key per click; a 200 toasts the {created,updated,skipped,errors}
 * summary, a 409 toasts «уже выполняется / другие данные».
 */

export function SyncToPaymentsButton({
  clientId,
  month,
  totalFilledHours,
  participantsWithHours,
}: {
  clientId: string;
  month: string;
  totalFilledHours: number;
  participantsWithHours: number;
}) {
  const [open, setOpen] = useState(false);
  const sync = useSyncToPayments(clientId, month);
  const disabled = totalFilledHours === 0;

  function onConfirm() {
    const idempotencyKey = crypto.randomUUID();
    sync.mutate(
      { idempotencyKey },
      {
        onSuccess: (result) => {
          setOpen(false);
          const counters = `Создано: ${result.created} · Обновлено: ${result.updated} · Пропущено: ${result.skipped}`;
          if (result.errors.length === 0) {
            toast.success('Перенесено в выплаты', { description: counters });
          } else {
            const lines = result.errors.slice(0, 3).map((e) => e.reason);
            const extra = result.errors.length > 3 ? `\nи ещё ${result.errors.length - 3}…` : '';
            toast.warning('Перенесено с замечаниями', {
              description: `${counters}\n${lines.join('\n')}${extra}`,
              duration: 8000,
            });
          }
        },
        onError: (err: unknown) => {
          setOpen(false);
          if (err instanceof ApiError && err.status === 409) {
            toast.error('Синхронизация уже выполняется или запрос обработан с другими данными');
            return;
          }
          toast.error(
            err instanceof ApiError
              ? err.message
              : 'Не удалось перенести в выплаты, попробуйте ещё раз'
          );
        },
      }
    );
  }

  const trigger = (
    <Button disabled={disabled || sync.isPending}>
      {sync.isPending ? (
        <Loader2 className="size-4 animate-spin" />
      ) : sync.isSuccess ? (
        <CheckCircle2 className="size-4" />
      ) : (
        <Send className="size-4" />
      )}
      {sync.isPending ? 'Переносим…' : '→ В выплаты'}
    </Button>
  );

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      {disabled ? (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              {/* a disabled <button> swallows hover → wrap for the tooltip target */}
              <span className="inline-block">{trigger}</span>
            </TooltipTrigger>
            <TooltipContent>Заполните часы, чтобы перенести в выплаты</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ) : (
        <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      )}
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Перенести часы в выплаты?</AlertDialogTitle>
          <AlertDialogDescription>
            Часы участников за {formatMonthRu(month)} будут перенесены в выплаты по кураторам. Уже
            оплаченные записи будут пропущены. Действие идемпотентно — повторный перенос не создаст
            дублей.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="text-muted-foreground text-sm">
          <Badge variant="secondary">Участников с часами: {participantsWithHours}</Badge>{' '}
          <Badge variant="outline">Всего часов: {totalFilledHours}</Badge>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>Отмена</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm} disabled={sync.isPending}>
            Перенести
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

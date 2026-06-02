import { Clock, Loader2, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ApiError } from '@/lib/api';
import { type EntryRow, useDeferEntry, useEntryGuards, useUndeferEntry } from '@/lib/payments/api';
import {
  formatMoney,
  formatMonthRu,
  futureMonths,
  shiftMonth,
  toMonthKey,
} from '@/lib/payments/format';
import { statusMeta } from './status-meta';

/**
 * Defer flow (3xp §Design): 🕐 button (disabled when `locked_for_reset`) opens a
 * month-pick Dialog defaulting to next month; the deferred state shows a violet
 * «🕐 Месяц» badge + ✕ un-defer (curator-only). All writes carry If-Match.
 */

export function DeferControl({
  entry,
  month,
  role,
}: {
  entry: EntryRow;
  month: string;
  role: 'curator' | 'fd';
}) {
  const [open, setOpen] = useState(false);
  const nextMonth = shiftMonth(toMonthKey(month), 1);
  const [target, setTarget] = useState(nextMonth);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const guards = useEntryGuards(entry.id).data;
  const deferMutation = useDeferEntry(month);
  const undeferMutation = useUndeferEntry(month);

  // Deferred → violet badge + ✕ un-defer (curator only).
  if (entry.paymentStatus === 'deferred') {
    return (
      <div className="flex items-center gap-1">
        <Badge variant="outline" className={`gap-1 ${statusMeta('deferred').badge}`}>
          <Clock className="size-3" />
          {formatMonthRu(entry.deferredToMonth)}
        </Badge>
        {role === 'curator' ? (
          <Button
            variant="ghost"
            size="icon"
            className="size-7 hover:text-destructive"
            aria-label="Снять отсрочку"
            disabled={undeferMutation.isPending}
            onClick={() => undeferMutation.mutate({ id: entry.id, version: entry.version })}
          >
            {undeferMutation.isPending ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <X className="size-3.5" />
            )}
          </Button>
        ) : null}
      </div>
    );
  }

  // Defer is a legal transition only from not_ready/ready.
  const deferable = entry.paymentStatus === 'not_ready' || entry.paymentStatus === 'ready';
  if (!deferable) return null;

  const lockedForReset = guards?.locked_for_reset ?? false;

  function confirm() {
    setInlineError(null);
    deferMutation.mutate(
      { id: entry.id, version: entry.version, deferredToMonth: target },
      {
        onSuccess: () => {
          setOpen(false);
          toast.success(`Выплата отложена на ${formatMonthRu(target)}`);
        },
        onError: (err) => {
          if (err instanceof ApiError && err.status === 422) {
            setInlineError(err.message);
          }
        },
      }
    );
  }

  const trigger = (
    <Button
      variant="ghost"
      size="icon"
      className="size-7"
      aria-label="Отложить выплату"
      disabled={lockedForReset}
      onClick={() => setOpen(true)}
    >
      <Clock className="size-4" />
    </Button>
  );

  return (
    <>
      {lockedForReset ? (
        <Tooltip>
          <TooltipTrigger asChild>
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a disabled icon Button swallows pointer events, so the tooltip needs a focusable wrapper to stay keyboard-reachable (3xp §Design). */}
            <span tabIndex={0} className="inline-flex">
              {trigger}
            </span>
          </TooltipTrigger>
          <TooltipContent>Нельзя отложить: есть готовые сплиты</TooltipContent>
        </Tooltip>
      ) : (
        trigger
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Отложить выплату</DialogTitle>
            <DialogDescription>
              {entry.developer} · {entry.project} ·{' '}
              {formatMoney(entry.payout, entry.breakdown.payoutCurrency)}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <Select value={target} onValueChange={setTarget}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {futureMonths(nextMonth, 12).map((m) => (
                  <SelectItem key={m} value={m}>
                    {formatMonthRu(m)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground">
              Запись останется в текущем месяце и появится в резерве выбранного месяца.
            </p>
            {inlineError ? <p className="text-sm text-destructive">{inlineError}</p> : null}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Отмена
            </Button>
            <Button onClick={confirm} disabled={deferMutation.isPending}>
              {deferMutation.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Clock className="size-4" />
              )}
              Отложить
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

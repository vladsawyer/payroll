import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { EntryRow } from '@/lib/payments/api';
import { formatAmount, formatMoney } from '@/lib/payments/format';

/**
 * «Расчёт выплаты» — the calc_payout breakdown modal (8uk §Design). Renders the
 * inlined `breakdown` DTO (no extra round-trip): effective rate → gross →
 * conversion → final payout. Degenerate (currencies inactive) shows a graceful
 * note instead of a broken breakdown. Copy button copies a plain-text version.
 */

export function CalcBreakdownDialog({
  entry,
  open,
  onOpenChange,
}: {
  entry: EntryRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [copied, setCopied] = useState(false);
  const b = entry.breakdown;

  const grossLabel =
    b.kind === 'monthly'
      ? `(${formatAmount(b.rate)} / ${b.workDays}) × ${formatAmount(b.worked)}`
      : `${formatAmount(b.rate)} × ${formatAmount(b.worked)}`;

  const plain = [
    `Расчёт выплаты — ${entry.developer} · ${entry.project}`,
    `Ставка: ${formatMoney(b.rate, b.rateCurrency)}`,
    `Вид: ${b.kind === 'monthly' ? 'помесячно' : 'почасово'}`,
    `Отработано: ${formatAmount(b.worked)}`,
    `К выплате: ${formatMoney(b.payout, b.payoutCurrency)}`,
  ].join('\n');

  async function copy() {
    try {
      await navigator.clipboard.writeText(plain);
      setCopied(true);
      toast.success('Скопировано');
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Не удалось скопировать');
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Расчёт выплаты</DialogTitle>
          <DialogDescription>
            {entry.developer} · {entry.project}
          </DialogDescription>
        </DialogHeader>

        {b.currenciesReady ? (
          <div className="grid grid-cols-[1fr_auto] gap-y-1.5 text-sm">
            <span className="text-muted-foreground">Ставка</span>
            <span className="text-right tabular-nums">{formatMoney(b.rate, b.rateCurrency)}</span>
            <span className="text-muted-foreground">Вид</span>
            <span className="text-right">{b.kind === 'monthly' ? 'Помесячно' : 'Почасово'}</span>
            <span className="text-muted-foreground">Расчёт</span>
            <span className="text-right tabular-nums">{grossLabel}</span>
            {b.rateCurrency !== b.payoutCurrency ? (
              <>
                <span className="text-muted-foreground">Конвертация</span>
                <span className="text-right tabular-nums">
                  {b.rateCurrency} → {b.payoutCurrency}
                </span>
              </>
            ) : null}
            <span className="col-span-2 border-t pt-2" />
            <span className="font-medium">К выплате</span>
            <span className="text-right font-medium tabular-nums">
              {formatMoney(b.payout, b.payoutCurrency)}
            </span>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Курсы валют за месяц не заданы.</p>
        )}

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={copy}>
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
            {copied ? 'Скопировано' : 'Скопировать'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

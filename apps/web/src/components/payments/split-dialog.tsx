import { useQueryClient } from '@tanstack/react-query';
import { Plus, Split as SplitIcon, Trash2 } from 'lucide-react';
import * as React from 'react';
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
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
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
import { ApiError } from '@/lib/api';
import { useContractors } from '@/lib/api/contractors';
import { useRates } from '@/lib/api/rates';
import {
  createSplit,
  deleteSplits,
  type SplitStatus,
  splitsQueryKey,
  transitionSplit,
  useSplits,
} from '@/lib/payments/api';
import { formatMoney, formatMonthRu, toMonthKey } from '@/lib/payments/format';
import { SplitStatusControl } from './split-status-control';

/**
 * FD SplitUI (payroll-1uy §Design). A Dialog scoped to one (month, devId) entry:
 * lists existing splits, an add-split row (jurisdiction-constrained currency
 * select — a hint; the backend 422 is authoritative), a per-row status control
 * (S1-S6), and a reset-all button (G-d/INV-18). All reads/writes via TanStack
 * Query keyed ['splits', month, devId]; backend 422/409 reasons surface as toasts.
 */

export function SplitDialog({
  month,
  devId,
  performerId,
  performer,
  splitCount,
}: {
  /** 'YYYY-MM' month key. */
  month: string;
  devId: string;
  /** The entry's performer — fixed for all splits of this (month, dev). */
  performerId: string;
  performer: string | null;
  splitCount?: number;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="gap-1.5" aria-label="Сплиты выплаты">
          <SplitIcon className="size-4" />
          Сплиты
          {splitCount ? (
            <Badge variant="secondary" className="ml-1">
              {splitCount}
            </Badge>
          ) : null}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            Сплиты выплаты — {performer ?? 'исполнитель'} · {formatMonthRu(month)}
          </DialogTitle>
        </DialogHeader>
        {open ? (
          <SplitDialogBody month={month} devId={devId} performerId={performerId} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function SplitDialogBody({
  month,
  devId,
  performerId,
}: {
  month: string;
  devId: string;
  performerId: string;
}) {
  const qc = useQueryClient();
  const splitsQuery = useSplits(month, devId, true);
  const ratesQuery = useRates(toMonthKey(month));
  const contractorsQuery = useContractors({});

  const activeCurrencies = (ratesQuery.data?.currencies ?? []).map((c) => c.currencyCode);
  const contractors = contractorsQuery.data?.contractors ?? [];
  const splits = splitsQuery.data ?? [];

  const [pendingId, setPendingId] = React.useState<string | null>(null);
  const invalidate = () => qc.invalidateQueries({ queryKey: splitsQueryKey(month, devId) });

  const lockedForReset = splits.some((s) => s.status === 'payment_ready' || s.status === 'paid');

  function handleError(err: unknown) {
    toast.error(
      err instanceof ApiError
        ? err.status === 409
          ? 'Сплит изменён другим пользователем — обновляю'
          : err.message
        : 'Не удалось сохранить'
    );
    invalidate();
  }

  async function onTransition(
    splitId: string,
    from: SplitStatus,
    to: SplitStatus,
    version: number
  ) {
    setPendingId(splitId);
    try {
      await transitionSplit(devId, splitId, from, to, version);
      invalidate();
    } catch (err) {
      handleError(err);
    } finally {
      setPendingId(null);
    }
  }

  async function onReset() {
    try {
      const { deleted } = await deleteSplits(month, devId);
      toast.success(`Сброшено сплитов: ${deleted}`);
      invalidate();
    } catch (err) {
      handleError(err);
    }
  }

  return (
    <div className="space-y-4">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Плательщик</TableHead>
            <TableHead>ЮЛ</TableHead>
            <TableHead className="text-right">Сумма</TableHead>
            <TableHead>Валюта</TableHead>
            <TableHead>Статус</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {splits.length === 0 ? (
            <TableRow>
              <TableCell colSpan={5} className="h-20 text-center text-muted-foreground">
                Сплитов пока нет
              </TableCell>
            </TableRow>
          ) : (
            splits.map((s) => (
              <TableRow key={s.id}>
                <TableCell>{s.contractor ?? '—'}</TableCell>
                <TableCell>{s.performer ?? '—'}</TableCell>
                <TableCell className="text-right font-mono">{formatMoney(s.amount, '')}</TableCell>
                <TableCell>{s.currency}</TableCell>
                <TableCell>
                  <SplitStatusControl
                    status={s.status}
                    pending={pendingId === s.id}
                    onTransition={(to) =>
                      onTransition(s.id, s.status as SplitStatus, to, s.version)
                    }
                  />
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

      <AddSplitRow
        month={month}
        devId={devId}
        performerId={performerId}
        activeCurrencies={activeCurrencies}
        contractors={contractors.map((c) => ({
          id: c.id,
          label: c.displayName,
          jurisdiction: c.jurisdiction,
        }))}
        onCreated={invalidate}
        onError={handleError}
      />

      <div className="flex justify-start">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="destructive" disabled={lockedForReset} className="gap-1.5">
              <Trash2 className="size-4" />
              Сбросить сплиты
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Сбросить все сплиты?</AlertDialogTitle>
              <AlertDialogDescription>
                Будут удалены все {splits.length} сплитов за {formatMonthRu(month)}. Действие
                необратимо.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Отмена</AlertDialogCancel>
              <AlertDialogAction onClick={onReset}>Сбросить</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}

function AddSplitRow({
  month,
  devId,
  performerId,
  activeCurrencies,
  contractors,
  onCreated,
  onError,
}: {
  month: string;
  devId: string;
  performerId: string;
  activeCurrencies: string[];
  contractors: { id: string; label: string; jurisdiction: string }[];
  onCreated: () => void;
  onError: (err: unknown) => void;
}) {
  const [contractorId, setContractorId] = React.useState<string>('');
  const [amount, setAmount] = React.useState('');
  const [currency, setCurrency] = React.useState('');
  const [saving, setSaving] = React.useState(false);

  const selected = contractors.find((c) => c.id === contractorId);
  const canSubmit = contractorId && amount && currency && Number(amount) > 0;

  async function submit() {
    if (!selected) return;
    setSaving(true);
    try {
      // The performer is fixed by the entry; the FD only picks the payer +
      // amount + currency. The backend re-validates the (performer, contractor)
      // pair against the contract gate (INV-12) and the jurisdiction/currency
      // rules (INV-9/10/11) — the client is a hint, the 422 is authoritative.
      await createSplit(month, devId, {
        contractorId,
        performerId,
        amount,
        currency,
        payDate: null,
      });
      setContractorId('');
      setAmount('');
      setCurrency('');
      onCreated();
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-wrap items-end gap-2 rounded-md border bg-muted/30 p-3">
      <Select value={contractorId} onValueChange={setContractorId}>
        <SelectTrigger className="w-48">
          <SelectValue placeholder="Плательщик" />
        </SelectTrigger>
        <SelectContent>
          {contractors.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {c.label}
              <Badge variant="outline" className="ml-2">
                {c.jurisdiction}
              </Badge>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Input
        inputMode="decimal"
        placeholder="Сумма"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        className="w-32 font-mono"
      />
      <Select value={currency} onValueChange={setCurrency} disabled={!contractorId}>
        <SelectTrigger className="w-28">
          <SelectValue placeholder="Валюта" />
        </SelectTrigger>
        <SelectContent>
          {activeCurrencies.map((code) => (
            <SelectItem key={code} value={code}>
              {code}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button disabled={!canSubmit || saving} onClick={submit} className="gap-1.5">
        <Plus className="size-4" />
        Добавить сплит
      </Button>
    </div>
  );
}

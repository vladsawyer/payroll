import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { CurrencyPatch, RateCurrency } from '@/lib/api/rates';

/**
 * Active-currency table. FD edits rate/nominal/buy/sell in place (commit on blur
 * when the value changed); curator sees right-aligned static text and no
 * actions. Money/FX/spread bind to STRING values (never JS floats).
 */

const BASE_CODES = ['RUB', 'USD', 'EUR'];

function EditableCell({
  value,
  ariaLabel,
  onCommit,
  disabled,
}: {
  value: string;
  ariaLabel: string;
  onCommit: (next: string) => void;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  if (disabled) {
    return <span className="font-mono tabular-nums">{value}</span>;
  }
  return (
    <Input
      aria-label={ariaLabel}
      inputMode="decimal"
      className="h-8 border-0 bg-transparent text-right font-mono tabular-nums focus-visible:ring-1"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const normalized = draft.replace(',', '.').trim();
        if (normalized !== value) onCommit(normalized);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setDraft(value);
      }}
    />
  );
}

export function CurrenciesTable({
  currencies,
  canEdit,
  onPatch,
  onDeactivate,
}: {
  currencies: RateCurrency[];
  canEdit: boolean;
  onPatch: (code: string, patch: CurrencyPatch) => void;
  onDeactivate: (code: string) => void;
}) {
  if (currencies.length === 0) {
    return (
      <div className="rounded-md border p-10 text-center text-muted-foreground">
        Нет активных валют. Добавьте валюту, чтобы задать курсы.
      </div>
    );
  }
  return (
    <div className="rounded-md border overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Валюта</TableHead>
            <TableHead className="text-right">Курс</TableHead>
            <TableHead className="text-right">Номинал</TableHead>
            <TableHead className="text-right">Спред покупки, %</TableHead>
            <TableHead className="text-right">Спред продажи, %</TableHead>
            {canEdit && <TableHead />}
          </TableRow>
        </TableHeader>
        <TableBody>
          {currencies.map((c) => (
            <TableRow key={c.id}>
              <TableCell>
                <span className="font-mono">{c.currencyCode}</span>
                {BASE_CODES.includes(c.currencyCode) && (
                  <Badge variant="outline" className="ml-2">
                    база
                  </Badge>
                )}
              </TableCell>
              <TableCell className="text-right">
                <EditableCell
                  value={c.rate}
                  ariaLabel={`Курс ${c.currencyCode}`}
                  disabled={!canEdit}
                  onCommit={(rate) => onPatch(c.currencyCode, { rate })}
                />
              </TableCell>
              <TableCell className="text-right">
                <EditableCell
                  value={String(c.nominal)}
                  ariaLabel={`Номинал ${c.currencyCode}`}
                  disabled={!canEdit}
                  onCommit={(n) => onPatch(c.currencyCode, { nominal: Number(n) })}
                />
              </TableCell>
              <TableCell className="text-right">
                <EditableCell
                  value={c.buy}
                  ariaLabel={`Спред покупки ${c.currencyCode}`}
                  disabled={!canEdit}
                  onCommit={(buy) => onPatch(c.currencyCode, { buy })}
                />
              </TableCell>
              <TableCell className="text-right">
                <EditableCell
                  value={c.sell}
                  ariaLabel={`Спред продажи ${c.currencyCode}`}
                  disabled={!canEdit}
                  onCommit={(sell) => onPatch(c.currencyCode, { sell })}
                />
              </TableCell>
              {canEdit && (
                <TableCell className="text-right">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Убрать ${c.currencyCode}`}
                    onClick={() => onDeactivate(c.currencyCode)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

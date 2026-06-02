import { ArrowDownLeft, ArrowUpRight, Package } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { Reserve, ReserveLine } from '@/lib/payments/api';
import { formatAmount, formatMonthRu } from '@/lib/payments/format';

/**
 * «📦 Резерв выплат» (3xp §Design). A violet-accented Card above the table,
 * single-month only. Two columns: incoming (deferred INTO this month) +
 * outgoing (deferred OUT). Hidden entirely when both lists are empty.
 */

function sum(lines: ReserveLine[]): string {
  const total = lines.reduce((acc, l) => acc + Number(l.amount || 0), 0);
  return formatAmount(String(total));
}

function ReserveColumn({
  title,
  lines,
  direction,
}: {
  title: string;
  lines: ReserveLine[];
  direction: 'in' | 'out';
}) {
  const Icon = direction === 'in' ? ArrowDownLeft : ArrowUpRight;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
          <Icon className="size-3.5 text-violet-600 dark:text-violet-400" />
          {title}
          <span className="text-xs">({lines.length})</span>
        </span>
        {lines.length > 0 ? (
          <span className="text-sm font-medium tabular-nums">Σ {sum(lines)}</span>
        ) : null}
      </div>
      {lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {direction === 'in' ? 'Нет входящих' : 'Нет исходящих'}
        </p>
      ) : (
        <ul className="space-y-1.5">
          {lines.map((l) => (
            <li key={l.entry_id} className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">
                {l.developer} · <span className="text-muted-foreground">{l.project}</span>
                <span className="block text-xs text-muted-foreground">
                  {formatMonthRu(l.source_month)} → {formatMonthRu(l.target_month)}
                </span>
              </span>
              <span className="shrink-0 font-medium tabular-nums">
                {formatAmount(l.amount)} {l.currency}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ReservePanel({ reserve, month }: { reserve: Reserve; month: string }) {
  if (reserve.incoming.length === 0 && reserve.outgoing.length === 0) {
    return null; // hide to reduce noise (3xp §Design)
  }
  return (
    <Card className="border-violet-500/30 bg-violet-500/5">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Package className="size-5 text-violet-600 dark:text-violet-400" />
          Резерв выплат
          <span className="text-sm font-normal text-muted-foreground">{formatMonthRu(month)}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-6 md:grid-cols-2">
        <ReserveColumn title="Входящие" lines={reserve.incoming} direction="in" />
        <ReserveColumn title="Исходящие" lines={reserve.outgoing} direction="out" />
      </CardContent>
    </Card>
  );
}

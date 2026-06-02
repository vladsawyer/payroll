import { AlertCircle, ChevronDown, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { type EntryRow, useChangeStatus, useEntryGuards } from '@/lib/payments/api';
import { statusMeta } from './status-meta';

/**
 * The Статус cell control (eg8 §Design). Role-aware:
 *   - curator: a not_ready↔ready Switch, disabled with a missing-params tooltip
 *     when `!is_rates_ready`.
 *   - fd: a next-state DropdownMenu fed by `allowed_transitions`; guarded options
 *     render disabled with the `blocked_reason` tooltip.
 * The deferred state is owned by the defer badge (rendered by the page), so this
 * control returns the read-only badge for `deferred`.
 */

export function StatusBadge({ status }: { status: string }) {
  const meta = statusMeta(status);
  return (
    <Badge variant="outline" className={`gap-1.5 ${meta.badge}`}>
      <span className={`size-2 rounded-full ${meta.dot}`} />
      {meta.label}
    </Badge>
  );
}

export function StatusToggle({
  entry,
  month,
  role,
}: {
  entry: EntryRow;
  month: string;
  role: 'curator' | 'fd';
}) {
  const changeStatus = useChangeStatus(month);
  // Hint refresh on demand; the list already carries entry_edit_locked, but the
  // transition disabled-states need the full guards bundle.
  const guardsQuery = useEntryGuards(entry.id);
  const guards = guardsQuery.data;
  const pending = changeStatus.isPending;

  // deferred is rendered by the page's defer badge — show just the badge here.
  if (entry.paymentStatus === 'deferred') {
    return <StatusBadge status={entry.paymentStatus} />;
  }

  if (role === 'curator') {
    const ratesReady = guards?.is_rates_ready.ready ?? false;
    const missing = guards?.is_rates_ready.missing ?? [];
    const canToggle = entry.paymentStatus === 'not_ready' || entry.paymentStatus === 'ready';
    // ready toggle disabled when rates not ready (only blocks not_ready→ready).
    const switchDisabled =
      pending || !canToggle || (entry.paymentStatus === 'not_ready' && !ratesReady) || !guards;

    const toggle = (
      <Switch
        checked={entry.paymentStatus === 'ready'}
        disabled={switchDisabled}
        aria-label="Готово к выплате"
        onCheckedChange={(checked) =>
          changeStatus.mutate({
            id: entry.id,
            version: entry.version,
            to: checked ? 'ready' : 'not_ready',
          })
        }
      />
    );

    return (
      <div className="flex items-center gap-2">
        <StatusBadge status={entry.paymentStatus} />
        {entry.paymentStatus === 'not_ready' && !ratesReady && guards ? (
          <Tooltip>
            <TooltipTrigger asChild>
              {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a disabled Radix Switch swallows pointer events, so the tooltip needs a focusable wrapper to remain reachable by keyboard (eg8 §Design). */}
              <span tabIndex={0} className="inline-flex items-center">
                {toggle}
                <AlertCircle className="ml-1 size-3.5 text-muted-foreground" />
              </span>
            </TooltipTrigger>
            <TooltipContent>
              Нельзя отметить готовым: не заданы параметры — {missing.join(', ')}
            </TooltipContent>
          </Tooltip>
        ) : (
          toggle
        )}
        {pending ? <Loader2 className="size-3 animate-spin text-muted-foreground" /> : null}
      </div>
    );
  }

  // FD: next-state dropdown from allowed_transitions.
  const transitions = guards?.allowed_transitions ?? [];
  return (
    <div className="flex items-center gap-2">
      <StatusBadge status={entry.paymentStatus} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" disabled={pending || !guards}>
            Статус
            {pending ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <ChevronDown className="size-3" />
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {transitions.length === 0 ? (
            <DropdownMenuItem disabled>Нет доступных переходов</DropdownMenuItem>
          ) : (
            transitions.map((t) => {
              const item = (
                <DropdownMenuItem
                  key={t.to}
                  disabled={t.disabled}
                  onSelect={() =>
                    changeStatus.mutate({ id: entry.id, version: entry.version, to: t.to })
                  }
                >
                  {statusMeta(t.to).label}
                  {t.disabled ? <AlertCircle className="ml-auto size-3.5" /> : null}
                </DropdownMenuItem>
              );
              return t.disabled && t.disabledHint ? (
                <Tooltip key={t.to}>
                  <TooltipTrigger asChild>
                    <span>{item}</span>
                  </TooltipTrigger>
                  <TooltipContent>{t.disabledHint}</TooltipContent>
                </Tooltip>
              ) : (
                item
              );
            })
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

import { Check, ChevronDown, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { SplitStatus } from '@/lib/payments/api';

/**
 * The split 4-status control (payroll-1uy §Status control). Renders the current
 * status as a colored Badge and a dropdown offering ONLY the legal adjacent
 * transitions from the S-matrix (the client mirrors the matrix; the backend
 * still validates). `deferred` is not representable (S7/INV-17).
 */

const SPLIT_STATUS_META: Record<SplitStatus, { label: string; badge: string }> = {
  not_ready: { label: 'Не готов', badge: 'bg-muted text-muted-foreground border-transparent' },
  ready: {
    label: 'Готов',
    badge: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/20',
  },
  payment_ready: {
    label: 'К оплате',
    badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/20',
  },
  paid: {
    label: 'Оплачен',
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/20',
  },
};

/** Legal adjacent transitions (forward + reversible rollback) per the S-matrix. */
const LEGAL_NEXT: Record<SplitStatus, SplitStatus[]> = {
  not_ready: ['ready'],
  ready: ['not_ready', 'payment_ready'],
  payment_ready: ['ready', 'paid'],
  paid: ['payment_ready'],
};

function splitStatusMeta(status: string) {
  return SPLIT_STATUS_META[status as SplitStatus] ?? SPLIT_STATUS_META.not_ready;
}

export function SplitStatusControl({
  status,
  pending = false,
  disabled = false,
  onTransition,
}: {
  status: string;
  pending?: boolean;
  disabled?: boolean;
  onTransition: (to: SplitStatus) => void;
}) {
  const meta = splitStatusMeta(status);
  const next = LEGAL_NEXT[status as SplitStatus] ?? [];

  return (
    <div className="flex items-center gap-2">
      <Badge
        variant="outline"
        className={`gap-1 ${meta.badge}`}
        aria-label={`Статус: ${meta.label}`}
      >
        {status === 'paid' ? <Check className="size-3" /> : null}
        {meta.label}
      </Badge>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            disabled={pending || disabled || next.length === 0}
            aria-label="Сменить статус сплита"
          >
            {pending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <ChevronDown className="size-4" />
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {next.map((to) => (
            <DropdownMenuItem key={to} onSelect={() => onTransition(to)}>
              {splitStatusMeta(to).label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

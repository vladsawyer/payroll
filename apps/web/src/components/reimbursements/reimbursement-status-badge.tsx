import type { ReimbursementStatus } from '@payrollinc/shared';
import { BadgeCheck, CheckCircle2, Clock, Undo2, XCircle } from 'lucide-react';
import type { ComponentType } from 'react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

/**
 * Reimbursement status → {ru label, Badge variant, icon} (F-24). OWNED HERE and
 * reused by the FD actions (payroll-ubx) and the project tab (payroll-uwx) —
 * keep the props stable. `returned`/`paid` use the base `outline` variant plus a
 * single token-safe state-color class (amber/emerald) kept in this one map so
 * the whole feature stays consistent (no hardcoded colors anywhere else).
 */

type BadgeVariant = 'default' | 'secondary' | 'destructive' | 'outline';

interface StatusMeta {
  label: string;
  variant: BadgeVariant;
  icon: ComponentType<{ className?: string }>;
  className?: string;
}

export const STATUS_META: Record<ReimbursementStatus, StatusMeta> = {
  pending: { label: 'Черновик', variant: 'secondary', icon: Clock },
  sent: { label: 'На рассмотрении', variant: 'outline', icon: Clock },
  returned: {
    label: 'Возвращён',
    variant: 'outline',
    icon: Undo2,
    className: 'border-amber-500 text-amber-600 dark:text-amber-400',
  },
  approved: { label: 'Утверждён', variant: 'default', icon: CheckCircle2 },
  rejected: { label: 'Отклонён', variant: 'destructive', icon: XCircle },
  paid: {
    label: 'Оплачен',
    variant: 'outline',
    icon: BadgeCheck,
    className: 'border-emerald-600 text-emerald-700 dark:text-emerald-400',
  },
};

/** Status → ru label (reused for grouping/sorting in uwx). */
export const STATUS_LABELS: Record<ReimbursementStatus, string> = {
  pending: STATUS_META.pending.label,
  sent: STATUS_META.sent.label,
  returned: STATUS_META.returned.label,
  approved: STATUS_META.approved.label,
  rejected: STATUS_META.rejected.label,
  paid: STATUS_META.paid.label,
};

/** Canonical status ordering for grouping/sorting (uwx summary tiles). */
export const STATUS_ORDER: ReimbursementStatus[] = [
  'pending',
  'sent',
  'returned',
  'approved',
  'rejected',
  'paid',
];

export function ReimbursementStatusBadge({
  status,
  className,
}: {
  status: ReimbursementStatus;
  className?: string;
}) {
  const meta = STATUS_META[status];
  const Icon = meta.icon;
  return (
    <Badge variant={meta.variant} className={cn(meta.className, className)} aria-label={meta.label}>
      <Icon className="size-3" />
      {meta.label}
    </Badge>
  );
}

/**
 * The ONE status color/label vocabulary (eg8 §Design). Imported by 8uk (status
 * chips), eg8 (StatusToggle badge) and 3xp (defer badge + Reserve accent) so the
 * deferred VIOLET accent and every status color stay consistent. No new theme
 * tokens — Tailwind palette utilities (tinted bg + colored text + border).
 */

export type PaymentStatus = 'not_ready' | 'ready' | 'deferred' | 'payment_ready' | 'paid';

export type StatusMeta = {
  label: string;
  /** Badge classes (light + dark). */
  badge: string;
  /** Leading dot color. */
  dot: string;
};

export const STATUS_META: Record<PaymentStatus, StatusMeta> = {
  not_ready: {
    label: 'Не готово',
    badge: 'bg-muted text-muted-foreground border-transparent',
    dot: 'bg-muted-foreground',
  },
  ready: {
    label: 'Готово',
    badge: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/20',
    dot: 'bg-blue-500',
  },
  deferred: {
    label: 'Отложено',
    badge: 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/20',
    dot: 'bg-violet-500',
  },
  payment_ready: {
    label: 'К оплате',
    badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/20',
    dot: 'bg-amber-500',
  },
  paid: {
    label: 'Оплачено',
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/20',
    dot: 'bg-emerald-500',
  },
};

export function statusMeta(status: string): StatusMeta {
  return STATUS_META[status as PaymentStatus] ?? STATUS_META.not_ready;
}

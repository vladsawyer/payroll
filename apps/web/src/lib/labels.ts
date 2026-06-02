import type { PaymentStatus } from '@payrollinc/shared';

/**
 * ru-RU labels for the 5 payment_status values. Co-located so the dashboard
 * tiles, chart labels, and any future status display read identically (CLAUDE.md
 * — never render a raw enum string like `not_ready`).
 */
const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  not_ready: 'Не готово',
  ready: 'Готово',
  deferred: 'Отложено',
  payment_ready: 'Готово к выплате',
  paid: 'Выплачено',
};

export function paymentStatusLabel(status: PaymentStatus): string {
  return PAYMENT_STATUS_LABELS[status] ?? status;
}

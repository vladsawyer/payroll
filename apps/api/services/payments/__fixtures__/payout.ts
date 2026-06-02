import type { PayoutRow } from '../payout-summary';

/**
 * Canonical pure-test fixture for the FD payout summary (payroll-2pp). Builds a
 * `PayoutRow` with sane defaults so a test overrides only the dimension it pins
 * (devId / currency / payout / paymentStatus / curator / project / payer). Used
 * across the groupByDeveloper / buildSummarySections / formatPayoutText tests —
 * all DB-free.
 */
export function makePayoutRow(over: Partial<PayoutRow> = {}): PayoutRow {
  return {
    entryId: 'e-1',
    devId: 'dev-1',
    devName: 'Анна Иванова',
    project: 'Проект А',
    role: 'Backend',
    rateType: 'monthly',
    rate: '100000.0000',
    worked: '20',
    payout: '100000.0000',
    payoutCurrency: 'RUB',
    paymentStatus: 'ready',
    curatorUserId: 'cur-1',
    curator: 'Куратор 1',
    payerId: 'c-1',
    payer: 'ООО Плательщик',
    performerId: 'pf-1',
    performer: 'ИП Иванова',
    ...over,
  };
}

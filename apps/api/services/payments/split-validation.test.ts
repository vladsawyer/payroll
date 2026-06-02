import { describe, expect, test } from 'bun:test';
import { ValidationError } from '../../lib/errors';
import {
  assertEntrySavable,
  classifyBlockPresence,
  validateJurisdictionCurrency,
} from './split-validation';

/**
 * payroll-1uy — the G-c jurisdiction/currency heart (INV-9/10/11), the contract
 * gate (INV-12), and the entry-savable gate (INV-20). Pure, DB-free: rows are
 * injected as plain args (`assertContractExists` is integration-tested where a
 * live DB is available). The 422 `reason` strings are load-bearing — the UI
 * surfaces them verbatim — so they are asserted literally.
 */

const ACTIVE = ['RUB', 'USD', 'EUR'];

function expectValidation(fn: () => void, message: string) {
  try {
    fn();
    throw new Error('expected a ValidationError to be thrown');
  } catch (err) {
    expect(err).toBeInstanceOf(ValidationError);
    expect((err as ValidationError).status).toBe(422);
    expect((err as ValidationError).message).toBe(message);
  }
}

// ---- B. classifyBlockPresence (G-08) --------------------------------------

describe('classifyBlockPresence (G-08 block markers)', () => {
  test('6. orgForm set + usOrgForm null → ruOnly; null+set → usOnly; both → both; none → neither', () => {
    expect(classifyBlockPresence({ orgForm: 'ИП', usOrgForm: null })).toBe('ruOnly');
    expect(classifyBlockPresence({ orgForm: null, usOrgForm: 'LLC' })).toBe('usOnly');
    expect(classifyBlockPresence({ orgForm: 'ИП', usOrgForm: 'LLC' })).toBe('both');
    expect(classifyBlockPresence({ orgForm: null, usOrgForm: null })).toBe('neither');
  });
});

// ---- B. validateJurisdictionCurrency (INV-9/10/11) ------------------------

describe('validateJurisdictionCurrency — INV-9/10/11', () => {
  test('7. INV-9 (RU-only + contractor RU): EUR → 422; RUB → passes', () => {
    const performer = { orgForm: 'ИП', usOrgForm: null };
    expectValidation(
      () =>
        validateJurisdictionCurrency({
          performer,
          contractor: { jurisdiction: 'RU' },
          currency: 'EUR',
          activeCurrencies: ACTIVE,
        }),
      'RU-исполнителю можно только RUB'
    );
    expect(() =>
      validateJurisdictionCurrency({
        performer,
        contractor: { jurisdiction: 'RU' },
        currency: 'RUB',
        activeCurrencies: ACTIVE,
      })
    ).not.toThrow();
  });

  test('8. INV-10 (US-only + contractor US): RUB → 422; USD (active) → passes', () => {
    const performer = { orgForm: null, usOrgForm: 'LLC' };
    expectValidation(
      () =>
        validateJurisdictionCurrency({
          performer,
          contractor: { jurisdiction: 'US' },
          currency: 'RUB',
          activeCurrencies: ACTIVE,
        }),
      'US-исполнителю нельзя RUB'
    );
    expect(() =>
      validateJurisdictionCurrency({
        performer,
        contractor: { jurisdiction: 'US' },
        currency: 'USD',
        activeCurrencies: ACTIVE,
      })
    ).not.toThrow();
  });

  test('9. INV-11 (both/neither): any active currency passes; inactive → 422', () => {
    const performer = { orgForm: 'ИП', usOrgForm: 'LLC' }; // both
    expect(() =>
      validateJurisdictionCurrency({
        performer,
        contractor: { jurisdiction: 'US' },
        currency: 'EUR',
        activeCurrencies: ACTIVE,
      })
    ).not.toThrow();
    expectValidation(
      () =>
        validateJurisdictionCurrency({
          performer,
          contractor: { jurisdiction: 'RU' },
          currency: 'GBP',
          activeCurrencies: ACTIVE,
        }),
      'Валюта не активна в этом месяце'
    );
  });

  test('10. INV-11 edge: US-only performer but contractor RU (mismatch) → active-currency rule only', () => {
    const performer = { orgForm: null, usOrgForm: 'LLC' }; // usOnly
    // contractor RU ≠ us → NOT INV-10; RUB is active so it passes the active-currency gate.
    expect(() =>
      validateJurisdictionCurrency({
        performer,
        contractor: { jurisdiction: 'RU' },
        currency: 'RUB',
        activeCurrencies: ACTIVE,
      })
    ).not.toThrow();
    // an inactive currency is still rejected by the active-currency rule.
    expectValidation(
      () =>
        validateJurisdictionCurrency({
          performer,
          contractor: { jurisdiction: 'RU' },
          currency: 'JPY',
          activeCurrencies: ACTIVE,
        }),
      'Валюта не активна в этом месяце'
    );
  });

  test('11. inactive currency rejected even when the jurisdiction rule would allow it (RU/RU, RUB not active)', () => {
    const performer = { orgForm: 'ИП', usOrgForm: null }; // ruOnly
    // RU-only wants RUB, but RUB is not active this month → 422 active-currency.
    expectValidation(
      () =>
        validateJurisdictionCurrency({
          performer,
          contractor: { jurisdiction: 'RU' },
          currency: 'RUB',
          activeCurrencies: ['USD', 'EUR'],
        }),
      'Валюта не активна в этом месяце'
    );
  });
});

// ---- C. assertEntrySavable (INV-20) ---------------------------------------

describe('assertEntrySavable — INV-20', () => {
  test('14. passes for ready/payment_ready/paid; 422 for not_ready and deferred', () => {
    for (const paymentStatus of ['ready', 'payment_ready', 'paid']) {
      expect(() => assertEntrySavable({ paymentStatus })).not.toThrow();
    }
    for (const paymentStatus of ['not_ready', 'deferred']) {
      expectValidation(
        () => assertEntrySavable({ paymentStatus }),
        'Выплата не готова к разнесению'
      );
    }
  });
});

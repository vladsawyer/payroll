import { describe, expect, test } from 'bun:test';
import {
  cbrCurrencies,
  idempotencyKeys,
  lastWorkDays,
  onboardSystems,
  prodCalendar,
  rateCurrencies,
  rates,
  reimbCategories,
} from './schema';
import { col, colNames, fkFor, hasCol, indexByName, uniqueIndexes } from './test-helpers';

const AUDIT = ['created_at', 'updated_at', 'updated_by', 'deleted_at', 'version'];

describe('Tier-4 seed reference tables (static)', () => {
  // 1 — natural PKs
  test('5 seed tables with natural PKs', () => {
    expect(col(prodCalendar, 'month')!.primary).toBe(true);
    expect(col(cbrCurrencies, 'code')!.primary).toBe(true);
    expect(col(cbrCurrencies, 'code')!.getSQLType()).toBe('varchar(3)');
    expect(col(lastWorkDays, 'month')!.primary).toBe(true);
    expect(col(reimbCategories, 'value')!.primary).toBe(true);
    expect(col(reimbCategories, 'value')!.getSQLType()).toBe('varchar(32)');
    expect(col(onboardSystems, 'value')!.primary).toBe(true);
    // no generated text id
    for (const t of [prodCalendar, cbrCurrencies, lastWorkDays, reimbCategories, onboardSystems]) {
      expect(hasCol(t, 'id')).toBe(false);
    }
  });

  // 2 — zero audit columns
  test('seed tables have ZERO audit columns', () => {
    for (const t of [prodCalendar, cbrCurrencies, lastWorkDays, reimbCategories, onboardSystems]) {
      for (const c of AUDIT) expect(hasCol(t, c)).toBe(false);
    }
  });

  // 3 — column types
  test('seed column types', () => {
    expect(col(prodCalendar, 'work_days')!.getSQLType()).toBe('smallint');
    expect(col(prodCalendar, 'work_days')!.notNull).toBe(true);
    expect(col(cbrCurrencies, 'name')!.getSQLType()).toBe('varchar(255)');
    expect(col(cbrCurrencies, 'name')!.notNull).toBe(true);
    expect(col(lastWorkDays, 'last_work_day')!.getSQLType()).toBe('date');
    expect(col(lastWorkDays, 'last_work_day')!.notNull).toBe(true);
    expect(col(reimbCategories, 'label')!.getSQLType()).toBe('varchar(255)');
    expect(col(reimbCategories, 'label')!.notNull).toBe(true);
    expect(colNames(onboardSystems)).toEqual(['value']);
  });
});

describe('rates / rate_currencies (static)', () => {
  // 4
  test('rates shape + month UNIQUE', () => {
    expect(col(rates, 'id')!.primary).toBe(true);
    expect(col(rates, 'month')!.notNull).toBe(true);
    expect(col(rates, 'work_days')!.getSQLType()).toBe('smallint');
    expect(col(rates, 'work_days')!.notNull).toBe(true);
    expect(col(rates, 'work_days')!.default).toBe(0);
    expect(col(rates, 'last_auto_fetch')!.notNull).toBe(false);
    for (const c of ['created_at', 'updated_at', 'updated_by']) expect(hasCol(rates, c)).toBe(true);
    expect(hasCol(rates, 'deleted_at')).toBe(false);
    expect(col(rates, 'month')!.isUnique).toBe(true);
  });

  // 5 — FX precision INV-41
  test('rate_currencies shape + FX precision (INV-41)', () => {
    expect(col(rateCurrencies, 'id')!.primary).toBe(true);
    expect(fkFor(rateCurrencies, 'rates_id')!.onDelete).toBe('cascade');
    expect(col(rateCurrencies, 'currency_code')!.getSQLType()).toBe('varchar(3)');
    expect(col(rateCurrencies, 'currency_code')!.notNull).toBe(true);
    expect(col(rateCurrencies, 'rate')!.getSQLType()).toBe('numeric(20, 6)');
    expect(col(rateCurrencies, 'rate')!.notNull).toBe(true);
    expect(col(rateCurrencies, 'nominal')!.getSQLType()).toBe('smallint');
    expect(col(rateCurrencies, 'nominal')!.default).toBe(1);
    expect(col(rateCurrencies, 'buy')!.getSQLType()).toBe('numeric(8, 4)');
    expect(col(rateCurrencies, 'sell')!.getSQLType()).toBe('numeric(8, 4)');
  });

  // 6 — INV-7
  test('INV-7 UNIQUE (rates_id, currency_code)', () => {
    expect(
      uniqueIndexes(rateCurrencies).some((i) => i.columns.join(',') === 'rates_id,currency_code')
    ).toBe(true);
  });
});

describe('idempotency_keys (static, G-15)', () => {
  // 7
  test('idempotency_keys shape', () => {
    const key = col(idempotencyKeys, 'key')!;
    expect(key.primary).toBe(true);
    expect(key.getSQLType()).toBe('varchar(255)');
    expect(col(idempotencyKeys, 'scope')!.getSQLType()).toBe('varchar(128)');
    expect(col(idempotencyKeys, 'scope')!.notNull).toBe(true);
    expect(col(idempotencyKeys, 'request_hash')!.getSQLType()).toBe('varchar(64)');
    expect(col(idempotencyKeys, 'request_hash')!.notNull).toBe(true);
    expect(col(idempotencyKeys, 'status')!.notNull).toBe(true);
    expect(col(idempotencyKeys, 'status')!.default).toBe('in_progress');
    expect(col(idempotencyKeys, 'response_json')!.getSQLType()).toBe('jsonb');
    expect(col(idempotencyKeys, 'response_json')!.notNull).toBe(false);
    expect(col(idempotencyKeys, 'status_code')!.getSQLType()).toBe('integer');
    expect(col(idempotencyKeys, 'status_code')!.notNull).toBe(false);
    expect(col(idempotencyKeys, 'created_at')!.notNull).toBe(true);
  });

  // 8
  test('status binds idempotency_status enum', () => {
    expect(col(idempotencyKeys, 'status')!.enumValues).toEqual(['in_progress', 'completed']);
  });

  // 9
  test('idx_idempotency_created present over [created_at]', () => {
    const idx = indexByName(idempotencyKeys, 'idx_idempotency_created')!;
    expect(idx).toBeDefined();
    expect(idx.columns.join(',')).toBe('created_at');
  });
});

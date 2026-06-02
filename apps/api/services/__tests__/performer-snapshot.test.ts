import { describe, expect, test } from 'bun:test';
import {
  diffSnapshots,
  hasRuBlock,
  hasUsBlock,
  PERFORMER_SNAPSHOT_KEYS,
  performerToSnapshot,
} from '@payrollinc/shared';

const fullPerformer = {
  orgForm: 'ИП',
  fullName: 'Иван Петров',
  phone: '+7',
  email: 'iv@ex.ru',
  region: 'Москва',
  district: 'ЦАО',
  city: 'Москва',
  street: 'Тверская',
  inn: '111',
  kpp: '222',
  ogrnip: '333',
  rs: '444',
  bankName: 'Сбер',
  bik: '555',
  ks: '666',
  emergencyName: 'Анна',
  emergencyRelation: 'жена',
  emergencyPhone: '+7000',
  usOrgForm: 'LLC',
  orgName: 'Acme',
  usFullName: 'Ivan P',
  regAddress: 'NY',
  regBody: 'SoS',
  regDate: '2026-01-01',
  regNumber: 'R1',
  beneficiary: 'Ivan',
  usBankName: 'Chase',
  swift: 'SW',
  iban: 'IB',
  usPhone: '+1',
  usEmail: 'iv@ex.us',
} as const;

describe('performer snapshot/predicates (payroll-05e A)', () => {
  test('performerToSnapshot keys === PERFORMER_SNAPSHOT_KEYS in order, all present (A1)', () => {
    const snap = performerToSnapshot(fullPerformer);
    expect(Object.keys(snap)).toEqual([...PERFORMER_SNAPSHOT_KEYS]);
  });

  test('hasRuBlock / hasUsBlock (G-08, A2)', () => {
    expect(hasRuBlock({ orgForm: 'ИП' })).toBe(true);
    expect(hasRuBlock({ orgForm: null })).toBe(false);
    expect(hasUsBlock({ usOrgForm: 'LLC' })).toBe(true);
    expect(hasUsBlock({ usOrgForm: null })).toBe(false);
    // both / neither
    expect(hasRuBlock(fullPerformer) && hasUsBlock(fullPerformer)).toBe(true);
    expect(hasRuBlock({}) || hasUsBlock({})).toBe(false);
    // snake_case snapshot shape also supported
    expect(hasRuBlock({ org_form: 'ИП' })).toBe(true);
    expect(hasUsBlock({ us_org_form: 'LLC' })).toBe(true);
  });

  test('diffSnapshots: one entry per key in order; changed flags (A3)', () => {
    const a = performerToSnapshot({ ...fullPerformer });
    const b = performerToSnapshot({ ...fullPerformer, fullName: 'Пётр Иванов', city: null });
    const diff = diffSnapshots(a, b);
    expect(diff.map((d) => d.field)).toEqual([...PERFORMER_SNAPSHOT_KEYS]);
    const changed = diff.filter((d) => d.changed).map((d) => d.field);
    expect(changed).toContain('full_name');
    expect(changed).toContain('city');
    expect(changed.length).toBe(2);

    // identical snapshots → every changed:false
    const same = diffSnapshots(a, a);
    expect(same.every((d) => !d.changed)).toBe(true);
  });
});

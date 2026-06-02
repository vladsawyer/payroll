import { describe, expect, test } from 'bun:test';
import { type DisplayableContractor, displayContractor } from '../index';

const ru = (over: Partial<DisplayableContractor> = {}): DisplayableContractor => ({
  id: 'ru-0123456789',
  jurisdiction: 'RU',
  companyName: 'ООО Ромашка',
  orgForm: 'ООО',
  usCompanyName: null,
  usOrgForm: null,
  ...over,
});

const us = (over: Partial<DisplayableContractor> = {}): DisplayableContractor => ({
  id: 'us-0123456789',
  jurisdiction: 'US',
  usCompanyName: 'Acme LLC',
  usOrgForm: 'LLC',
  companyName: null,
  orgForm: null,
  ...over,
});

describe('displayContractor (payroll-34e A)', () => {
  test('RU → companyName; US → usCompanyName (A1)', () => {
    expect(displayContractor(ru())).toBe('ООО Ромашка');
    expect(displayContractor(us())).toBe('Acme LLC');
  });

  test('name-null fallback uses org form + id, never empty (A2)', () => {
    const ruFallback = displayContractor(ru({ companyName: null }));
    expect(ruFallback).toContain('ООО');
    expect(ruFallback.length).toBeGreaterThan(0);
    const usFallback = displayContractor(us({ usCompanyName: null }));
    expect(usFallback).toContain('LLC');
    expect(usFallback.length).toBeGreaterThan(0);
  });

  test('RU row never reads usCompanyName and vice-versa (A3)', () => {
    // An RU row that ALSO (illegally) carries a us name still displays the RU name.
    expect(displayContractor(ru({ usCompanyName: 'SHOULD NOT SHOW' }))).toBe('ООО Ромашка');
    // A US row that ALSO carries a ru name still displays the US name.
    expect(displayContractor(us({ companyName: 'SHOULD NOT SHOW' }))).toBe('Acme LLC');
  });
});

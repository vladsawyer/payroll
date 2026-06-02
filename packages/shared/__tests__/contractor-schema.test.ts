import { describe, expect, test } from 'bun:test';
import { contractorCreateSchema, contractorUpdateSchema } from '../index';

const ruPayload = (over: Record<string, unknown> = {}) => ({
  jurisdiction: 'RU' as const,
  orgForm: 'ООО' as const,
  companyName: 'ООО Ромашка',
  ruPhone: '+7 999',
  ...over,
});

const usPayload = (over: Record<string, unknown> = {}) => ({
  jurisdiction: 'US' as const,
  usOrgForm: 'LLC' as const,
  usCompanyName: 'Acme LLC',
  ...over,
});

describe('contractorCreateSchema — XOR at the edge (payroll-34e B)', () => {
  test('RU payload parses; carries the RU block only (B4)', () => {
    const parsed = contractorCreateSchema.parse(ruPayload());
    expect(parsed.jurisdiction).toBe('RU');
    expect('usCompanyName' in parsed).toBe(false);
  });

  test('US payload parses with the US block only (B5)', () => {
    const parsed = contractorCreateSchema.parse(usPayload());
    expect(parsed.jurisdiction).toBe('US');
    expect('companyName' in parsed).toBe(false);
  });

  test('both blocks together → ZodError (B6)', () => {
    expect(() =>
      contractorCreateSchema.parse({ ...ruPayload(), usCompanyName: 'Acme', usOrgForm: 'LLC' })
    ).toThrow();
  });

  test('RU payload carrying any us_* field → ZodError (B6)', () => {
    expect(() => contractorCreateSchema.parse(ruPayload({ usSwift: 'X' }))).toThrow();
  });

  test('unknown jurisdiction → ZodError (B7)', () => {
    expect(() =>
      contractorCreateSchema.parse({ jurisdiction: 'EU', orgForm: 'ООО', companyName: 'X' })
    ).toThrow();
  });

  test('orgForm not in the enum → ZodError (B7)', () => {
    expect(() =>
      contractorCreateSchema.parse(ruPayload({ orgForm: 'НЕ_ФОРМА' }))
    ).toThrow();
  });
});

describe('contractorUpdateSchema', () => {
  test('partial RU update parses', () => {
    const parsed = contractorUpdateSchema.parse({ jurisdiction: 'RU', companyName: 'Новое' });
    expect(parsed.jurisdiction).toBe('RU');
  });

  test('a us_* field on an RU update → ZodError', () => {
    expect(() =>
      contractorUpdateSchema.parse({ jurisdiction: 'RU', usCompanyName: 'X' })
    ).toThrow();
  });
});

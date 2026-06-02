import type { PerformerCreate } from '@payrollinc/shared';

/**
 * Test fixtures for the performers registry (payroll-05e). A full 31-PII-field
 * create payload by default; `ruOnly`/`usOnly`/`both` toggle block presence via
 * the anchor fields (org_form / us_org_form, G-08).
 */

const RU_BLOCK = {
  orgForm: 'ИП',
  fullName: 'Иван Петров',
  phone: '+7 900 000-00-00',
  email: 'ivan@example.ru',
  region: 'Москва',
  district: 'ЦАО',
  city: 'Москва',
  street: 'Тверская 1',
  inn: '7700000000',
  kpp: '770001001',
  ogrnip: '300000000000000',
  rs: '40802810000000000000',
  bankName: 'Сбербанк',
  bik: '044525225',
  ks: '30101810400000000225',
  emergencyName: 'Анна Петрова',
  emergencyRelation: 'супруга',
  emergencyPhone: '+7 900 111-11-11',
} as const;

const US_BLOCK = {
  usOrgForm: 'LLC',
  orgName: 'Ivan Consulting LLC',
  usFullName: 'Ivan Petrov',
  regAddress: '1 Main St, NY',
  regBody: 'NY Secretary of State',
  regDate: '2026-01-15',
  regNumber: 'NY-12345',
  beneficiary: 'Ivan Petrov',
  usBankName: 'Chase',
  swift: 'CHASUS33',
  iban: 'US00CHAS0000000000',
  usPhone: '+1 212 000 0000',
  usEmail: 'ivan@example.us',
} as const;

export function seedPerformer(overrides: Partial<PerformerCreate> = {}): PerformerCreate {
  return {
    workEmail: 'ivan.work@example.com',
    edoEnabled: false,
    ...RU_BLOCK,
    ...US_BLOCK,
    ...overrides,
  } as PerformerCreate;
}

export function ruOnly(overrides: Partial<PerformerCreate> = {}): PerformerCreate {
  return {
    workEmail: 'ru@example.com',
    edoEnabled: false,
    ...RU_BLOCK,
    ...overrides,
  } as PerformerCreate;
}

export function usOnly(overrides: Partial<PerformerCreate> = {}): PerformerCreate {
  return {
    workEmail: 'us@example.com',
    edoEnabled: false,
    ...US_BLOCK,
    ...overrides,
  } as PerformerCreate;
}

export function both(overrides: Partial<PerformerCreate> = {}): PerformerCreate {
  return seedPerformer(overrides);
}

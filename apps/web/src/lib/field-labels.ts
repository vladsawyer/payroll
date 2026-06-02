import type { PerformerApiKey, PerformerSnapshotKey } from '@payrollinc/shared';

/**
 * ru-RU labels for the performer PII fields. Keyed by BOTH the camelCase api key
 * and the snake_case snapshot key so the form (api keys) and the history diff
 * (snapshot keys) read from one map — labels never drift from the shared tuple.
 */
export const PERFORMER_FIELD_LABELS: Record<string, string> = {
  // Основное (non-PII operational)
  devId: 'Разработчик',
  workEmail: 'Рабочий e-mail',
  edoEnabled: 'ЭДО подключён',
  // RU block (camelCase + snake_case)
  orgForm: 'Орг. форма (РФ)',
  org_form: 'Орг. форма (РФ)',
  fullName: 'ФИО',
  full_name: 'ФИО',
  phone: 'Телефон',
  email: 'E-mail',
  region: 'Регион',
  district: 'Район',
  city: 'Город',
  street: 'Улица',
  inn: 'ИНН',
  kpp: 'КПП',
  ogrnip: 'ОГРНИП',
  rs: 'Расчётный счёт',
  bankName: 'Банк',
  bank_name: 'Банк',
  bik: 'БИК',
  ks: 'Корр. счёт',
  emergencyName: 'Контакт (ФИО)',
  emergency_name: 'Контакт (ФИО)',
  emergencyRelation: 'Контакт (родство)',
  emergency_relation: 'Контакт (родство)',
  emergencyPhone: 'Контакт (телефон)',
  emergency_phone: 'Контакт (телефон)',
  // US block
  usOrgForm: 'Орг. форма (США)',
  us_org_form: 'Орг. форма (США)',
  orgName: 'Название организации',
  org_name: 'Название организации',
  usFullName: 'ФИО (США)',
  us_full_name: 'ФИО (США)',
  regAddress: 'Адрес регистрации',
  reg_address: 'Адрес регистрации',
  regBody: 'Орган регистрации',
  reg_body: 'Орган регистрации',
  regDate: 'Дата регистрации',
  reg_date: 'Дата регистрации',
  regNumber: 'Рег. номер',
  reg_number: 'Рег. номер',
  beneficiary: 'Бенефициар',
  usBankName: 'Банк (США)',
  us_bank_name: 'Банк (США)',
  swift: 'SWIFT',
  iban: 'IBAN',
  usPhone: 'Телефон (США)',
  us_phone: 'Телефон (США)',
  usEmail: 'E-mail (США)',
  us_email: 'E-mail (США)',
};

export function fieldLabel(key: PerformerApiKey | PerformerSnapshotKey | string): string {
  return PERFORMER_FIELD_LABELS[key] ?? key;
}

/** RU-block camelCase keys (anchor org_form first). */
export const RU_FORM_KEYS: PerformerApiKey[] = [
  'orgForm',
  'fullName',
  'phone',
  'email',
  'region',
  'district',
  'city',
  'street',
  'inn',
  'kpp',
  'ogrnip',
  'rs',
  'bankName',
  'bik',
  'ks',
  'emergencyName',
  'emergencyRelation',
  'emergencyPhone',
];

/** US-block camelCase keys (anchor us_org_form first). */
export const US_FORM_KEYS: PerformerApiKey[] = [
  'usOrgForm',
  'orgName',
  'usFullName',
  'regAddress',
  'regBody',
  'regDate',
  'regNumber',
  'beneficiary',
  'usBankName',
  'swift',
  'iban',
  'usPhone',
  'usEmail',
];

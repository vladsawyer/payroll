import { describe, expect, test } from 'bun:test';
import {
  contractors,
  developers,
  performerContracts,
  performerPersonalDataHistory,
  performers,
} from './schema';
import {
  checks,
  col,
  colNames,
  fkFor,
  hasCol,
  indexByName,
  indexes,
  uniqueIndexes,
} from './test-helpers';

// G-07 authoritative: 18 RU + 13 US = 31 PII columns, in order.
const PII_31 = [
  'org_form',
  'full_name',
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
  'bank_name',
  'bik',
  'ks',
  'emergency_name',
  'emergency_relation',
  'emergency_phone',
  'us_org_form',
  'org_name',
  'us_full_name',
  'reg_address',
  'reg_body',
  'reg_date',
  'reg_number',
  'beneficiary',
  'us_bank_name',
  'swift',
  'iban',
  'us_phone',
  'us_email',
];

describe('performers PII (static, G-07)', () => {
  const names = colNames(performers);

  // 1
  test('exact 31-name ordered list present as columns', () => {
    for (const n of PII_31) {
      expect(names).toContain(n);
    }
  });

  // 2
  test('count = 18 RU + 13 US = 31 PII', () => {
    expect(PII_31.length).toBe(31);
    expect(PII_31.slice(0, 18).every((n) => names.includes(n))).toBe(true);
    expect(PII_31.slice(18).every((n) => names.includes(n))).toBe(true);
    expect(PII_31.slice(18).length).toBe(13);
  });

  // 3 — asymmetric us_ prefix verbatim
  test('us_-prefix asymmetry is verbatim', () => {
    const prefixed = ['us_org_form', 'us_full_name', 'us_bank_name', 'us_phone', 'us_email'];
    const bare = [
      'org_name',
      'reg_address',
      'reg_body',
      'reg_date',
      'reg_number',
      'beneficiary',
      'swift',
      'iban',
    ];
    for (const n of [...prefixed, ...bare]) expect(names).toContain(n);
    // negative: do not normalize the prefix
    for (const bad of ['us_swift', 'us_iban', 'us_org_name', 'us_reg_address']) {
      expect(names).not.toContain(bad);
    }
  });

  // 4 — block-presence markers nullable, no forcing CHECK
  test('block-presence markers nullable, no forcing CHECK', () => {
    expect(col(performers, 'org_form')!.notNull).toBe(false);
    expect(col(performers, 'us_org_form')!.notNull).toBe(false);
    expect(col(performers, 'org_form')!.enumValues).toEqual(['Самозанятый', 'ИП', 'ООО', 'ФЛ']);
    expect(col(performers, 'us_org_form')!.enumValues).toEqual([
      'LLC',
      'Sole Proprietorship',
      'INC',
      'Other',
    ]);
    expect(checks(performers).length).toBe(0);
  });

  // 5 — operational cols present, excluded from PII set
  test('operational columns present but not in PII set', () => {
    for (const c of [
      'dev_id',
      'work_email',
      'edo_enabled',
      'version',
      'created_at',
      'updated_at',
      'updated_by',
      'deleted_at',
    ]) {
      expect(hasCol(performers, c)).toBe(true);
      expect(PII_31).not.toContain(c);
    }
    expect(fkFor(performers, 'dev_id')!.onDelete).toBe('restrict');
    expect(fkFor(performers, 'dev_id')!.foreignTable).toBe('developers');
    expect(col(performers, 'edo_enabled')!.notNull).toBe(true);
    expect(col(performers, 'edo_enabled')!.default).toBe(false);
    expect(col(performers, 'version')!.default).toBe(1);
  });

  // 6 — type spot-checks
  test('type spot-checks', () => {
    expect(col(performers, 'phone')!.getSQLType()).toBe('varchar(64)');
    expect(col(performers, 'reg_address')!.getSQLType()).toBe('text');
    expect(col(performers, 'reg_body')!.getSQLType()).toBe('text');
    expect(col(performers, 'reg_date')!.getSQLType()).toBe('date');
    expect(col(performers, 'reg_number')!.getSQLType()).toBe('varchar(64)');
  });
});

describe('developers / history / performer_contracts / contractors (static)', () => {
  // 7
  test('developers Tier-1 + trigram GIN index', () => {
    expect(col(developers, 'name')!.notNull).toBe(true);
    for (const c of ['created_at', 'updated_at', 'updated_by', 'deleted_at']) {
      expect(hasCol(developers, c)).toBe(true);
    }
    const trgm = indexByName(developers, 'idx_developers_name_trgm')!;
    expect(trgm).toBeDefined();
    expect(trgm.method).toBe('gin');
  });

  // 8 — Tier-3 history
  test('performer_personal_data_history shape (Tier-3)', () => {
    expect(fkFor(performerPersonalDataHistory, 'performer_id')!.onDelete).toBe('cascade');
    expect(fkFor(performerPersonalDataHistory, 'saved_by')!.onDelete).toBe('set null');
    expect(col(performerPersonalDataHistory, 'snapshot')!.getSQLType()).toBe('jsonb');
    expect(col(performerPersonalDataHistory, 'snapshot')!.notNull).toBe(true);
    expect(hasCol(performerPersonalDataHistory, 'updated_at')).toBe(false);
    expect(hasCol(performerPersonalDataHistory, 'deleted_at')).toBe(false);
    expect(indexByName(performerPersonalDataHistory, 'idx_pdh_performer_saved')).toBeDefined();
  });

  // 9 — INV-6
  test('performer_contracts shape + INV-6 unique', () => {
    expect(fkFor(performerContracts, 'performer_id')!.onDelete).toBe('cascade');
    expect(col(performerContracts, 'jurisdiction')!.notNull).toBe(true);
    expect(fkFor(performerContracts, 'contractor_id')!.onDelete).toBe('restrict');
    expect(col(performerContracts, 'contractor_id')!.notNull).toBe(true);
    expect(col(performerContracts, 'contract_exists')!.notNull).toBe(true);
    expect(col(performerContracts, 'contract_exists')!.default).toBe(false);
    const uq = uniqueIndexes(performerContracts).find(
      (i) => i.columns.join(',') === 'performer_id,contractor_id,jurisdiction'
    );
    expect(uq).toBeDefined();
  });

  // 10 — INV-13 CHECK + columns + trigram on both company names
  test('contractors columns + INV-13 CHECK + trigram', () => {
    for (const c of [
      'org_form',
      'company_name',
      'ru_phone',
      'ru_email',
      'ru_bank_account',
      'ru_bank_bik',
      'ru_bank_corr_account',
      'ru_bank_name',
      'ru_address',
      'us_org_form',
      'us_company_name',
      'us_reg_authority',
      'us_bank',
      'us_beneficiary',
      'us_swift',
      'us_iban',
      'us_full_name',
    ]) {
      expect(hasCol(contractors, c)).toBe(true);
    }
    expect(col(contractors, 'jurisdiction')!.notNull).toBe(true);
    expect(col(contractors, 'org_form')!.notNull).toBe(false);
    expect(col(contractors, 'org_form')!.enumValues).toEqual(['ИП', 'ООО']);
    expect(col(contractors, 'us_org_form')!.enumValues).toEqual(['LLC', 'INC', 'Other']);
    expect(col(contractors, 'us_reg_authority')!.getSQLType()).toBe('text');
    expect(col(contractors, 'ru_address')!.getSQLType()).toBe('text');
    expect(checks(contractors)).toContain('contractors_jurisdiction_xor');
    expect(indexByName(contractors, 'idx_contractors_company_trgm')!.method).toBe('gin');
    expect(indexByName(contractors, 'idx_contractors_us_company_trgm')!.method).toBe('gin');
  });

  test('performers trigram + secondary indexes', () => {
    expect(indexByName(performers, 'idx_performers_full_name_trgm')!.method).toBe('gin');
    expect(indexes(performers).some((i) => i.name === 'idx_performers_dev')).toBe(true);
    expect(indexes(performers).some((i) => i.name === 'idx_performers_work_email')).toBe(true);
  });
});

import { describe, expect, test } from 'bun:test';
import {
  PERFORMER_API_KEYS,
  PERFORMER_PII_FIELDS,
  PERFORMER_SNAPSHOT_KEYS,
  type PerformerApiPii,
  performerToSnapshot,
  snapshotToPerformer,
} from './performer-fields';
import { performerSelectSchema } from './schemas';

// ---- Golden ordered key lists (hard-coded; the lockstep contract) ----------

const EXPECTED_SNAPSHOT_KEYS: string[] = [
  // RU (18)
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
  // US (13)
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

const EXPECTED_API_KEYS: string[] = [
  // RU (18)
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
  // US (13)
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

// ---- Fixtures --------------------------------------------------------------

const fullRuPerformer: PerformerApiPii = {
  orgForm: 'Самозанятый',
  fullName: 'Иван Иванов',
  phone: '+7 900 000 00 00',
  email: 'ivan@example.ru',
  region: 'Москва',
  district: 'ЦАО',
  city: 'Москва',
  street: 'Тверская 1',
  inn: '123456789012',
  kpp: '770101001',
  ogrnip: '321770000000000',
  rs: '40802810000000000001',
  bankName: 'Сбербанк',
  bik: '044525225',
  ks: '30101810400000000225',
  emergencyName: 'Мария',
  emergencyRelation: 'сестра',
  emergencyPhone: '+7 900 111 11 11',
  usOrgForm: null,
  orgName: null,
  usFullName: null,
  regAddress: null,
  regBody: null,
  regDate: null,
  regNumber: null,
  beneficiary: null,
  usBankName: null,
  swift: null,
  iban: null,
  usPhone: null,
  usEmail: null,
};

const fullUsPerformer: PerformerApiPii = {
  orgForm: null,
  fullName: null,
  phone: null,
  email: null,
  region: null,
  district: null,
  city: null,
  street: null,
  inn: null,
  kpp: null,
  ogrnip: null,
  rs: null,
  bankName: null,
  bik: null,
  ks: null,
  emergencyName: null,
  emergencyRelation: null,
  emergencyPhone: null,
  usOrgForm: 'LLC',
  orgName: 'Acme LLC',
  usFullName: 'John Doe',
  regAddress: '1 Main St',
  regBody: 'Delaware SoS',
  regDate: '2024-01-15',
  regNumber: 'REG-001',
  beneficiary: 'John Doe',
  usBankName: 'Chase',
  swift: 'CHASUS33',
  iban: 'US00CHAS0000000001',
  usPhone: '+1 555 000 0000',
  usEmail: 'john@example.com',
};

// ---- A. Cardinality & key-set tests ----------------------------------------

describe('A: cardinality & key sets', () => {
  test('A1: exactly 31 fields everywhere', () => {
    expect(PERFORMER_PII_FIELDS.length).toBe(31);
    expect(PERFORMER_SNAPSHOT_KEYS.length).toBe(31);
    expect(PERFORMER_API_KEYS.length).toBe(31);
  });
  test('A2: 18 RU then 13 US (split at index 18)', () => {
    expect(PERFORMER_PII_FIELDS[18].api).toBe('usOrgForm');
    expect(PERFORMER_PII_FIELDS[17].api).toBe('emergencyPhone');
  });
  test('A3: snapshot key SET = documented 31 snake_case names', () => {
    expect(new Set([...PERFORMER_SNAPSHOT_KEYS] as string[])).toEqual(
      new Set(EXPECTED_SNAPSHOT_KEYS)
    );
  });
  test('A4: api key SET = documented 31 camelCase names', () => {
    expect(new Set([...PERFORMER_API_KEYS] as string[])).toEqual(new Set(EXPECTED_API_KEYS));
  });
  test('A5: no duplicate keys', () => {
    expect(new Set(PERFORMER_SNAPSHOT_KEYS).size).toBe(31);
    expect(new Set(PERFORMER_API_KEYS).size).toBe(31);
  });
  test('A6: bidirectional uniqueness of the pairing', () => {
    const apiToDb = new Map(PERFORMER_PII_FIELDS.map((p) => [p.api, p.db]));
    const dbToApi = new Map(PERFORMER_PII_FIELDS.map((p) => [p.db, p.api]));
    expect(apiToDb.size).toBe(31);
    expect(dbToApi.size).toBe(31);
  });
});

// ---- B. Canonical-order tests ----------------------------------------------

describe('B: canonical order', () => {
  test('B7: PERFORMER_SNAPSHOT_KEYS equals the exact G-07 ordered tuple', () => {
    expect([...PERFORMER_SNAPSHOT_KEYS] as string[]).toEqual(EXPECTED_SNAPSHOT_KEYS);
  });
  test('B8: PERFORMER_API_KEYS equals the exact ordered camelCase tuple', () => {
    expect([...PERFORMER_API_KEYS] as string[]).toEqual(EXPECTED_API_KEYS);
  });
  test('B9: performerToSnapshot output order = PERFORMER_SNAPSHOT_KEYS', () => {
    expect(Object.keys(performerToSnapshot(fullRuPerformer))).toEqual(EXPECTED_SNAPSHOT_KEYS);
  });
  test('B10: snapshotToPerformer output order = PERFORMER_API_KEYS', () => {
    expect(Object.keys(snapshotToPerformer(performerToSnapshot(fullRuPerformer)))).toEqual(
      EXPECTED_API_KEYS
    );
  });
});

// ---- C. Asymmetric us_-prefix rule -----------------------------------------

describe('C: asymmetric us_ prefix rule', () => {
  const apiToDb = new Map(PERFORMER_PII_FIELDS.map((p) => [p.api, p.db]));
  test('C11: bare-name collisions get us_-prefixed on the US side (5 pairs)', () => {
    expect(apiToDb.get('orgForm')).toBe('org_form');
    expect(apiToDb.get('usOrgForm')).toBe('us_org_form');
    expect(apiToDb.get('fullName')).toBe('full_name');
    expect(apiToDb.get('usFullName')).toBe('us_full_name');
    expect(apiToDb.get('bankName')).toBe('bank_name');
    expect(apiToDb.get('usBankName')).toBe('us_bank_name');
    expect(apiToDb.get('phone')).toBe('phone');
    expect(apiToDb.get('usPhone')).toBe('us_phone');
    expect(apiToDb.get('email')).toBe('email');
    expect(apiToDb.get('usEmail')).toBe('us_email');
  });
  test('C12: US-only fields stay bare (no us_ prefix)', () => {
    expect(apiToDb.get('orgName')).toBe('org_name');
    expect(apiToDb.get('regAddress')).toBe('reg_address');
    expect(apiToDb.get('regBody')).toBe('reg_body');
    expect(apiToDb.get('regDate')).toBe('reg_date');
    expect(apiToDb.get('regNumber')).toBe('reg_number');
    expect(apiToDb.get('beneficiary')).toBe('beneficiary');
    expect(apiToDb.get('swift')).toBe('swift');
    expect(apiToDb.get('iban')).toBe('iban');
  });
  test('C13: exactly the 5 RU-bare-colliding names are prefixed', () => {
    const ruBare = new Set<string>(PERFORMER_PII_FIELDS.slice(0, 18).map((p) => p.db));
    const usFields = PERFORMER_PII_FIELDS.slice(18);
    const prefixedFromCollision = usFields
      .filter((p) => p.db.startsWith('us_'))
      .map((p) => p.db.slice('us_'.length))
      .filter((bare) => ruBare.has(bare));
    expect(new Set(prefixedFromCollision)).toEqual(
      new Set(['org_form', 'full_name', 'bank_name', 'phone', 'email'])
    );
  });
});

// ---- D. Round-trip (inverse) property tests --------------------------------

describe('D: round-trip', () => {
  test('D14: snapshotToPerformer(performerToSnapshot(x)) === x (full RU)', () => {
    expect(snapshotToPerformer(performerToSnapshot(fullRuPerformer))).toEqual(fullRuPerformer);
  });
  test('D15: round-trip with nulls is lossless (full US, RU null)', () => {
    expect(snapshotToPerformer(performerToSnapshot(fullUsPerformer))).toEqual(fullUsPerformer);
  });
  test('D16: performerToSnapshot(snapshotToPerformer(snap)) === snap', () => {
    const snap = performerToSnapshot(fullUsPerformer);
    expect(performerToSnapshot(snapshotToPerformer(snap))).toEqual(snap);
  });
  test('D17: performerToSnapshot always emits all 31 keys (sparse input)', () => {
    const sparse = { orgForm: 'ИП' } as unknown as PerformerApiPii;
    const out = performerToSnapshot(sparse);
    expect(Object.keys(out).length).toBe(31);
    expect(out.org_form).toBe('ИП');
    // missing fields default to null (INV-43: full object, not a diff).
    expect(out.full_name).toBeNull();
  });
  test('D18: unknown/extra keys on input are ignored, not leaked', () => {
    const withExtra = {
      ...fullRuPerformer,
      devId: 'x',
      version: 7,
      workEmail: 'w@e.com',
    } as unknown as PerformerApiPii;
    const out = performerToSnapshot(withExtra);
    expect(Object.keys(out)).toEqual(EXPECTED_SNAPSHOT_KEYS);
    expect('dev_id' in out).toBe(false);
    expect('version' in out).toBe(false);
  });
  test('D19: excluded operational columns never appear in snapshot keys', () => {
    for (const ex of [
      'dev_id',
      'work_email',
      'edo_enabled',
      'version',
      'created_at',
      'updated_at',
    ]) {
      expect(PERFORMER_SNAPSHOT_KEYS as readonly string[]).not.toContain(ex);
    }
  });
});

// ---- Drift guard: payroll-314 performer schema <-> the 31-field tuple -------

describe('drift guard: performer Zod schema covers exactly the 31 PII api keys', () => {
  test('every PII api key exists in performerSelectSchema', () => {
    const schemaKeys = new Set(Object.keys(performerSelectSchema.shape));
    for (const k of PERFORMER_API_KEYS) {
      expect(schemaKeys.has(k)).toBe(true);
    }
  });
  test('schema PII subset (excluding operational/audit cols) equals the tuple set', () => {
    const operationalAndAudit = new Set([
      'id',
      'devId',
      'workEmail',
      'edoEnabled',
      'version',
      'createdAt',
      'updatedAt',
      'updatedBy',
      'deletedAt',
    ]);
    const piiInSchema = Object.keys(performerSelectSchema.shape).filter(
      (k) => !operationalAndAudit.has(k)
    );
    expect(new Set(piiInSchema)).toEqual(new Set([...PERFORMER_API_KEYS] as string[]));
  });
});

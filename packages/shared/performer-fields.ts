import type { OrgFormRuPerformer, OrgFormUsPerformer } from './enums';

/**
 * The SINGLE performer PII serialization boundary (decisions.md §G-07 / UR-9).
 *
 * `PERFORMER_PII_FIELDS` is the one ordered source of truth: 18 RU fields then
 * 13 US fields = 31 (the G-07 doc's "30 / 12 US" count label is a source slip;
 * the enumerated 13-row US field list is authoritative — see payroll-9v6 scope).
 * Everything else (key arrays, both mappers, the two types) derives from this
 * tuple, so the mappers are inverses by construction and the JSONB snapshot key
 * order is stable for the F-10 history-diff UI.
 *
 * Asymmetric `us_` rule: a US field is `us_`-prefixed in snake_case IFF a RU
 * field already claims the bare name (org_form, full_name, bank_name, phone,
 * email). US-only fields stay bare. Operational columns (dev_id, work_email,
 * edo_enabled, version, audit cols) are EXCLUDED from the snapshot.
 */

export interface PerformerPiiField {
  readonly api: string;
  readonly db: string;
}

export const PERFORMER_PII_FIELDS = [
  // ---- RU block (18, no prefix) ----
  { api: 'orgForm', db: 'org_form' },
  { api: 'fullName', db: 'full_name' },
  { api: 'phone', db: 'phone' },
  { api: 'email', db: 'email' },
  { api: 'region', db: 'region' },
  { api: 'district', db: 'district' },
  { api: 'city', db: 'city' },
  { api: 'street', db: 'street' },
  { api: 'inn', db: 'inn' },
  { api: 'kpp', db: 'kpp' },
  { api: 'ogrnip', db: 'ogrnip' },
  { api: 'rs', db: 'rs' },
  { api: 'bankName', db: 'bank_name' },
  { api: 'bik', db: 'bik' },
  { api: 'ks', db: 'ks' },
  { api: 'emergencyName', db: 'emergency_name' },
  { api: 'emergencyRelation', db: 'emergency_relation' },
  { api: 'emergencyPhone', db: 'emergency_phone' },
  // ---- US block (13, asymmetric us_ prefix) ----
  { api: 'usOrgForm', db: 'us_org_form' },
  { api: 'orgName', db: 'org_name' },
  { api: 'usFullName', db: 'us_full_name' },
  { api: 'regAddress', db: 'reg_address' },
  { api: 'regBody', db: 'reg_body' },
  { api: 'regDate', db: 'reg_date' }, // Drizzle `date` -> isoDate (YYYY-MM-DD), not timestamptz.
  { api: 'regNumber', db: 'reg_number' },
  { api: 'beneficiary', db: 'beneficiary' },
  { api: 'usBankName', db: 'us_bank_name' },
  { api: 'swift', db: 'swift' },
  { api: 'iban', db: 'iban' },
  { api: 'usPhone', db: 'us_phone' },
  { api: 'usEmail', db: 'us_email' },
] as const satisfies readonly PerformerPiiField[];

export type PerformerPiiFields = typeof PERFORMER_PII_FIELDS;

/** Union of the 31 camelCase api keys. */
export type PerformerApiKey = PerformerPiiFields[number]['api'];
/** Union of the 31 snake_case snapshot keys. */
export type PerformerSnapshotKey = PerformerPiiFields[number]['db'];

/**
 * The 31 snake_case snapshot keys, in G-07 order. IS the JSONB key order.
 * Typed as a union-element array (each element is a literal snapshot key, never
 * a widened `string`); runtime order is locked by the B7 golden-tuple test.
 */
export const PERFORMER_SNAPSHOT_KEYS: readonly PerformerSnapshotKey[] = PERFORMER_PII_FIELDS.map(
  (f) => f.db
);

/** The 31 camelCase API keys, in G-07 order. */
export const PERFORMER_API_KEYS: readonly PerformerApiKey[] = PERFORMER_PII_FIELDS.map(
  (f) => f.api
);

// ---- Per-field value types (reuse payroll-314 codecs; no duplicate enums) ----

/** camelCase api key -> value type. */
type PerformerApiValue<K extends PerformerApiKey> = K extends 'orgForm'
  ? OrgFormRuPerformer | null
  : K extends 'usOrgForm'
    ? OrgFormUsPerformer | null
    : // regDate, regNumber, all addresses/banks/etc. are string | null (regDate is isoDate string).
      string | null;

/** snake_case db key -> value type. */
type PerformerSnapshotValue<K extends PerformerSnapshotKey> = K extends 'org_form'
  ? OrgFormRuPerformer | null
  : K extends 'us_org_form'
    ? OrgFormUsPerformer | null
    : string | null;

/** camelCase PII shape: exactly the 31 api keys (E20). */
export type PerformerApiPii = {
  [K in PerformerApiKey]: PerformerApiValue<K>;
};

/** snake_case JSONB snapshot shape: exactly the 31 db keys (E21). */
export type PerformerSnapshot = {
  [K in PerformerSnapshotKey]: PerformerSnapshotValue<K>;
};

// ---- Mappers (both iterate the SAME tuple -> guaranteed inverses) -----------

/**
 * Build the snake_case JSONB snapshot from a camelCase performer.
 * Emits ALL 31 keys in G-07 order; a missing field becomes `null` so the
 * snapshot is always a full object, never a diff (INV-43). Extra/operational
 * keys on the input are ignored.
 */
export function performerToSnapshot(api: Partial<PerformerApiPii>): PerformerSnapshot {
  const out = {} as Record<string, unknown>;
  for (const { api: apiKey, db } of PERFORMER_PII_FIELDS) {
    const v = (api as Record<string, unknown>)[apiKey];
    out[db] = v === undefined ? null : v;
  }
  return out as PerformerSnapshot;
}

/**
 * Inverse: build the camelCase performer from a snake_case snapshot.
 * Emits all 31 api keys in G-07 order; a missing key becomes `null`.
 */
export function snapshotToPerformer(snap: Partial<PerformerSnapshot>): PerformerApiPii {
  const out = {} as Record<string, unknown>;
  for (const { api: apiKey, db } of PERFORMER_PII_FIELDS) {
    const v = (snap as Record<string, unknown>)[db];
    out[apiKey] = v === undefined ? null : v;
  }
  return out as PerformerApiPii;
}

// ---- Block-presence predicates (G-08) --------------------------------------

/**
 * G-08 block presence: a performer holds the RU block IFF `org_form` is set, and
 * the US block IFF `us_org_form` is set. The split validator (F-19) reads exactly
 * these, so the predicate lives in shared and is unit-tested here. Accepts either
 * the camelCase performer or the snake_case snapshot shape.
 */
export function hasRuBlock(p: { orgForm?: unknown; org_form?: unknown }): boolean {
  const v = 'orgForm' in p ? p.orgForm : (p as { org_form?: unknown }).org_form;
  return v != null;
}

export function hasUsBlock(p: { usOrgForm?: unknown; us_org_form?: unknown }): boolean {
  const v = 'usOrgForm' in p ? p.usOrgForm : (p as { us_org_form?: unknown }).us_org_form;
  return v != null;
}

// ---- Snapshot diff (history view) ------------------------------------------

/** One per-field diff entry in `PERFORMER_SNAPSHOT_KEYS` order. */
export interface SnapshotDiffEntry {
  field: PerformerSnapshotKey;
  before: unknown;
  after: unknown;
  changed: boolean;
}

/**
 * Structured per-field diff of two snapshots over `PERFORMER_SNAPSHOT_KEYS` (so
 * the result is full + tuple-ordered). `changed` is true where the values differ
 * (added null→val, removed val→null, and modified are all flagged). A missing
 * key is treated as null.
 */
export function diffSnapshots(
  a: Partial<PerformerSnapshot>,
  b: Partial<PerformerSnapshot>
): SnapshotDiffEntry[] {
  return PERFORMER_SNAPSHOT_KEYS.map((field) => {
    const before = (a as Record<string, unknown>)[field] ?? null;
    const after = (b as Record<string, unknown>)[field] ?? null;
    return { field, before, after, changed: before !== after };
  });
}

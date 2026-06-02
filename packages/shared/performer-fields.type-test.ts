/**
 * Compile-time type assertions for the performer boundary (payroll-9v6 §E).
 * Validated by `bun run type-check` (tsc --noEmit); no runtime body.
 */
import type { OrgFormRuPerformer, OrgFormUsPerformer } from './enums';
import {
  snapshotToPerformer as _barrelToPerformer,
  // E25: barrel re-export compiles.
  performerToSnapshot as _barrelToSnapshot,
  type PERFORMER_API_KEYS,
  type PERFORMER_SNAPSHOT_KEYS,
  type PerformerApiPii,
  type PerformerSnapshot,
} from './index';

void _barrelToSnapshot;
void _barrelToPerformer;

// Helper: exact key-set equality at the type level.
type Expect<T extends true> = T;
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

// E20: PerformerApiPii has exactly the 31 camelCase keys.
type ApiKeys =
  | 'orgForm'
  | 'fullName'
  | 'phone'
  | 'email'
  | 'region'
  | 'district'
  | 'city'
  | 'street'
  | 'inn'
  | 'kpp'
  | 'ogrnip'
  | 'rs'
  | 'bankName'
  | 'bik'
  | 'ks'
  | 'emergencyName'
  | 'emergencyRelation'
  | 'emergencyPhone'
  | 'usOrgForm'
  | 'orgName'
  | 'usFullName'
  | 'regAddress'
  | 'regBody'
  | 'regDate'
  | 'regNumber'
  | 'beneficiary'
  | 'usBankName'
  | 'swift'
  | 'iban'
  | 'usPhone'
  | 'usEmail';
type _E20 = Expect<Equal<keyof PerformerApiPii, ApiKeys>>;

// E21: PerformerSnapshot has exactly the 31 snake_case keys.
type SnapshotKeys =
  | 'org_form'
  | 'full_name'
  | 'phone'
  | 'email'
  | 'region'
  | 'district'
  | 'city'
  | 'street'
  | 'inn'
  | 'kpp'
  | 'ogrnip'
  | 'rs'
  | 'bank_name'
  | 'bik'
  | 'ks'
  | 'emergency_name'
  | 'emergency_relation'
  | 'emergency_phone'
  | 'us_org_form'
  | 'org_name'
  | 'us_full_name'
  | 'reg_address'
  | 'reg_body'
  | 'reg_date'
  | 'reg_number'
  | 'beneficiary'
  | 'us_bank_name'
  | 'swift'
  | 'iban'
  | 'us_phone'
  | 'us_email';
type _E21 = Expect<Equal<keyof PerformerSnapshot, SnapshotKeys>>;

// E22: regDate is a string | null (isoDate codec), not Date/timestamptz.
type _E22 = Expect<Equal<PerformerApiPii['regDate'], string | null>>;

// E23: enum-typed PII fields reuse payroll-314 codecs (no duplicated enum type).
type _E23a = Expect<Equal<PerformerApiPii['orgForm'], OrgFormRuPerformer | null>>;
type _E23b = Expect<Equal<PerformerApiPii['usOrgForm'], OrgFormUsPerformer | null>>;
// Negative: a wrong enum literal is not assignable.
// @ts-expect-error 'NotARealOrgForm' is not an OrgFormRuPerformer.
const _badOrgForm: PerformerApiPii['orgForm'] = 'NotARealOrgForm';
void _badOrgForm;

// E24: key arrays carry the literal-union element type, never widened `string[]`.
type SnapshotKeyElem = (typeof PERFORMER_SNAPSHOT_KEYS)[number];
type ApiKeyElem = (typeof PERFORMER_API_KEYS)[number];
type _E24a = Expect<Equal<SnapshotKeyElem, SnapshotKeys>>;
type _E24b = Expect<Equal<ApiKeyElem, ApiKeys>>;
// Negative: the element type is NOT the widened `string`.
type _E24c = Expect<Equal<Equal<SnapshotKeyElem, string>, false>>;

// Keep the type aliases referenced so noUnusedLocals does not flag them.
export type _Assertions = [_E20, _E21, _E22, _E23a, _E23b, _E24a, _E24b, _E24c];

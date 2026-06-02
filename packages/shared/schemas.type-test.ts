/**
 * Compile-time type-parity assertions (payroll-314 §D). No runtime body — this
 * file is validated by `bun run type-check` (tsc --noEmit). A regression here is
 * a type error, not a failed test.
 */
import type { z } from 'zod';
// D30: barrel re-exports enums + primitives (runtime values importable).
import {
  money,
  type PaymentSelect,
  type PaymentSplitSelect,
  paymentSplitStatusEnum,
  type Role,
  roleEnum,
} from './index';
import type { paymentSplitSelectSchema } from './schemas';

// Reference the runtime imports so they are not "unused" in noUnused* modes.
void roleEnum;
void money;
void paymentSplitStatusEnum;

// D28: inferred select type is structurally the documented column set.
type PaymentSplitSelectInferred = z.infer<typeof paymentSplitSelectSchema>;
const _paymentSplitRow: PaymentSplitSelectInferred = {
  id: 'ps1',
  month: '2026-06-01',
  devId: 'dev1',
  contractorId: 'c1',
  performerId: 'p1',
  amount: '100.0000',
  currency: 'USD',
  payDate: null,
  status: 'paid',
  version: 1,
  createdAt: '2026-06-02T00:00:00.000Z',
  updatedAt: '2026-06-02T00:00:00.000Z',
  updatedBy: null,
};
void _paymentSplitRow;

// D28 negative: a deliberately wrong field type must be a type error.
// @ts-expect-error amount must be a string decimal, not a number (G-19).
const _badAmount: PaymentSplitSelectInferred = { ..._paymentSplitRow, amount: 100 };
void _badAmount;

// @ts-expect-error status must be a paymentsplit_status value, not `deferred` (INV-17).
const _badStatus: PaymentSplitSelectInferred = { ..._paymentSplitRow, status: 'deferred' };
void _badStatus;

// D29: named types import (PaymentSelect alias of the split select, plus Role).
const _role: Role = 'curator';
void _role;
// @ts-expect-error `admin` is not a Role.
const _badRole: Role = 'admin';
void _badRole;

// Exported aliases used to satisfy the cross-app import test (D29).
export type _PaymentSelect = PaymentSelect;
export type _PaymentSplitSelect = PaymentSplitSelect;

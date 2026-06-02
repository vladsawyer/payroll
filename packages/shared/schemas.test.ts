import { describe, expect, test } from 'bun:test';
import {
  accountSchema,
  monthlyEntrySelectSchema,
  paymentSplitInsertSchema,
  paymentSplitPatchSchema,
  paymentSplitSelectSchema,
  performerContractInsertSchema,
  performerContractSelectSchema,
  reimbursementInsertSchema,
  reimbursementSelectSchema,
  sessionSchema,
  userSchema,
  verificationSchema,
} from './index';

// ---- Fixtures (valid rows) -------------------------------------------------

const validPaymentSplitSelect = {
  id: 'ps1',
  month: '2026-06-01',
  devId: 'dev1',
  contractorId: 'c1',
  performerId: 'p1',
  amount: '1000.0000',
  currency: 'USD',
  payDate: '2026-06-10',
  status: 'not_ready',
  version: 1,
  createdAt: '2026-06-02T00:00:00.000Z',
  updatedAt: '2026-06-02T00:00:00.000Z',
  updatedBy: null,
};

const validMonthlyEntrySelect = {
  id: 'me1',
  month: '2026-06-01',
  curatorUserId: 'u1',
  assignmentId: 'a1',
  devId: 'dev1',
  worked: '20.00',
  paymentStatus: 'not_ready',
  deferredToMonth: null,
  adjustment: '0',
  comment: null,
  paymentDate: null,
  performerId: null,
  version: 1,
  createdAt: '2026-06-02T00:00:00.000Z',
  updatedAt: '2026-06-02T00:00:00.000Z',
  updatedBy: null,
};

const validReimbursementSelect = {
  id: 'r1',
  month: '2026-06-01',
  curatorUserId: 'u1',
  devId: null,
  projectId: null,
  performerId: null,
  category: 'flight',
  otherText: null,
  amount: '500.0000',
  currency: 'USD',
  description: null,
  status: 'pending',
  desiredPayDate: null,
  chargeTarget: null,
  returnComment: null,
  createdBy: 'u1',
  createdAt: '2026-06-02T00:00:00.000Z',
  approvedBy: null,
  approvedAt: null,
  version: 1,
  updatedAt: '2026-06-02T00:00:00.000Z',
  updatedBy: null,
};

const validPerformerContractSelect = {
  id: 'pc1',
  performerId: 'p1',
  jurisdiction: 'RU',
  contractorId: 'c1',
  contractExists: false,
  template: null,
  contractDate: '2026-06-01',
};

// ---- C19: Select parses a full valid row -----------------------------------

describe('C19: select schema parses a full valid row (happy path)', () => {
  test('paymentSplit', () => {
    expect(paymentSplitSelectSchema.parse(validPaymentSplitSelect)).toMatchObject({
      status: 'not_ready',
    });
  });
  test('monthlyEntry (money + date)', () => {
    expect(monthlyEntrySelectSchema.parse(validMonthlyEntrySelect)).toMatchObject({
      worked: '20.00',
    });
  });
  test('reimbursement (enum + money + date)', () => {
    expect(reimbursementSelectSchema.parse(validReimbursementSelect)).toMatchObject({
      category: 'flight',
    });
  });
  test('performerContract (date-bearing)', () => {
    expect(performerContractSelectSchema.parse(validPerformerContractSelect)).toMatchObject({
      jurisdiction: 'RU',
    });
  });
});

// ---- C20: Select rejects a row missing a required column --------------------

describe('C20: select rejects a row missing a required column', () => {
  test('missing id', () => {
    const { id: _omit, ...rest } = validPaymentSplitSelect;
    expect(paymentSplitSelectSchema.safeParse(rest).success).toBe(false);
  });
  test('missing NOT NULL amount', () => {
    const { amount: _omit, ...rest } = validPaymentSplitSelect;
    expect(paymentSplitSelectSchema.safeParse(rest).success).toBe(false);
  });
});

// ---- C21: Insert omits server-managed cols ---------------------------------

describe('C21: insert omits server-managed cols (id/audit/version)', () => {
  const validInsert = {
    month: '2026-06-01',
    devId: 'dev1',
    contractorId: 'c1',
    performerId: 'p1',
    amount: '1000.0000',
    currency: 'USD',
  };
  test('insert shape has no id/createdAt/updatedAt/version keys', () => {
    const keys = Object.keys(paymentSplitInsertSchema.shape);
    expect(keys).not.toContain('id');
    expect(keys).not.toContain('createdAt');
    expect(keys).not.toContain('updatedAt');
    expect(keys).not.toContain('version');
    expect(keys).not.toContain('updatedBy');
  });
  test('valid insert succeeds', () => {
    expect(paymentSplitInsertSchema.safeParse(validInsert).success).toBe(true);
  });
  test('payload including id is stripped (default strip behavior)', () => {
    const parsed = paymentSplitInsertSchema.parse({ ...validInsert, id: 'should-be-stripped' });
    expect('id' in parsed).toBe(false);
  });
});

// ---- C22: Insert enforces NOT NULL / applies DEFAULTs -----------------------

describe('C22: insert enforces NOT NULL, allows defaulted/optional missing', () => {
  const validInsert = {
    month: '2026-06-01',
    devId: 'dev1',
    contractorId: 'c1',
    performerId: 'p1',
    amount: '1000.0000',
    currency: 'USD',
  };
  test('required-without-default missing (amount) fails', () => {
    const { amount: _omit, ...rest } = validInsert;
    expect(paymentSplitInsertSchema.safeParse(rest).success).toBe(false);
  });
  test('defaulted status may be omitted', () => {
    expect(paymentSplitInsertSchema.safeParse(validInsert).success).toBe(true);
  });
  test('defaulted status may also be provided', () => {
    expect(paymentSplitInsertSchema.safeParse({ ...validInsert, status: 'ready' }).success).toBe(
      true
    );
  });
});

// ---- C23: Patch = insert.partial() -----------------------------------------

describe('C23: patch schema = insert.partial()', () => {
  test('empty patch succeeds', () => {
    expect(paymentSplitPatchSchema.safeParse({}).success).toBe(true);
  });
  test('single valid field patch succeeds', () => {
    expect(paymentSplitPatchSchema.safeParse({ status: 'paid' }).success).toBe(true);
  });
  test('single-field patch with BAD enum still fails (validity preserved)', () => {
    expect(paymentSplitPatchSchema.safeParse({ status: 'deferred' }).success).toBe(false);
  });
});

// ---- C24: Money columns reject JS numbers ----------------------------------

describe('C24: money columns reject JS numbers end-to-end', () => {
  test('paymentSplit insert with number amount fails', () => {
    const bad = {
      month: '2026-06-01',
      devId: 'dev1',
      contractorId: 'c1',
      performerId: 'p1',
      amount: 1000,
      currency: 'USD',
    };
    expect(paymentSplitInsertSchema.safeParse(bad).success).toBe(false);
  });
});

// ---- C25: Enum columns reject out-of-set (INV-17 surfaces) ------------------

describe('C25: enum columns reject out-of-set at the entity level', () => {
  test('paymentSplit insert with status deferred fails (INV-17)', () => {
    const bad = {
      month: '2026-06-01',
      devId: 'dev1',
      contractorId: 'c1',
      performerId: 'p1',
      amount: '1000.0000',
      currency: 'USD',
      status: 'deferred',
    };
    const res = paymentSplitInsertSchema.safeParse(bad);
    expect(res.success).toBe(false);
  });
});

// ---- C26: Date columns use the right codec ---------------------------------

describe('C26: date columns use the right codec', () => {
  test('contractDate (date) rejects a full timestamp', () => {
    expect(
      performerContractSelectSchema.safeParse({
        ...validPerformerContractSelect,
        contractDate: '2026-06-01T00:00:00.000Z',
      }).success
    ).toBe(false);
  });
  test('createdAt (timestamptz) rejects a bare date', () => {
    expect(
      paymentSplitSelectSchema.safeParse({ ...validPaymentSplitSelect, createdAt: '2026-06-02' })
        .success
    ).toBe(false);
  });
});

// ---- C27: Better-Auth schemas untouched (regression guard) -----------------

describe('C27: Better-Auth schemas still parse their existing shapes', () => {
  test('userSchema', () => {
    expect(
      userSchema.parse({
        id: 'u1',
        name: 'Ada',
        email: 'ada@example.com',
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      }).id
    ).toBe('u1');
  });
  test('sessionSchema (keeps z.date legacy)', () => {
    expect(
      sessionSchema.parse({
        id: 's1',
        expiresAt: new Date(),
        token: 't',
        createdAt: new Date(),
        updatedAt: new Date(),
        userId: 'u1',
      }).userId
    ).toBe('u1');
  });
  test('accountSchema', () => {
    expect(
      accountSchema.parse({
        id: 'a1',
        accountId: 'acc',
        providerId: 'prov',
        userId: 'u1',
        createdAt: new Date(),
        updatedAt: new Date(),
      }).id
    ).toBe('a1');
  });
  test('verificationSchema', () => {
    expect(
      verificationSchema.parse({
        id: 'v1',
        identifier: 'i',
        value: 'val',
        expiresAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      }).id
    ).toBe('v1');
  });
});

// ---- Drift guard: insert keys ⊇ patch keys; select ⊇ insert -----------------

describe('drift guard: select/insert/patch composed from one base', () => {
  test('insert keys == patch keys (patch = insert.partial)', () => {
    expect(Object.keys(paymentSplitInsertSchema.shape).sort()).toEqual(
      Object.keys(paymentSplitPatchSchema.shape).sort()
    );
  });
  test('select keys ⊇ insert keys', () => {
    const sel = new Set(Object.keys(paymentSplitSelectSchema.shape));
    for (const k of Object.keys(paymentSplitInsertSchema.shape)) {
      expect(sel.has(k)).toBe(true);
    }
  });
});

// ---- Reimbursement-specific bespoke audit (createdBy NOT NULL, no deletedAt)-

describe('reimbursement bespoke audit: createdBy server-managed, omitted from insert', () => {
  test('insert has no createdBy/createdAt/approvedBy/approvedAt/version keys', () => {
    const keys = Object.keys(reimbursementInsertSchema.shape);
    expect(keys).not.toContain('createdBy');
    expect(keys).not.toContain('createdAt');
    expect(keys).not.toContain('approvedBy');
    expect(keys).not.toContain('approvedAt');
    expect(keys).not.toContain('version');
  });
  test('valid reimbursement insert succeeds', () => {
    expect(
      reimbursementInsertSchema.safeParse({
        month: '2026-06-01',
        curatorUserId: 'u1',
        category: 'flight',
        amount: '500.0000',
        currency: 'USD',
      }).success
    ).toBe(true);
  });
});

// ---- performerContract insert: no audit cols on this table -----------------

describe('performerContract insert omits id, keeps domain fields', () => {
  test('insert has no id', () => {
    expect(Object.keys(performerContractInsertSchema.shape)).not.toContain('id');
  });
  test('valid insert succeeds (contractExists/contractDate optional)', () => {
    expect(
      performerContractInsertSchema.safeParse({
        performerId: 'p1',
        jurisdiction: 'RU',
        contractorId: 'c1',
      }).success
    ).toBe(true);
  });
});

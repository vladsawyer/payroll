import { describe, expect, test } from 'bun:test';
import {
  changeMemberRateInput,
  createMemberInput,
  offboardMemberInput,
  patchMemberInput,
} from '../index';

/** payroll-dfn TDD section A — member request contracts. curator_user_id is the
 * NOT-NULL routing key (INV-50, mandatory even though routes are unscoped). Dates
 * are YYYY-MM-DD; money is a string decimal. */

const baseMember = {
  project_id: 'p1',
  dev_id: 'd1',
  curator_user_id: 'cur1',
  start_date: '2026-01-01',
  rate: '1000',
  rate_type: 'monthly',
  rate_currency: 'USD',
} as const;

describe('createMemberInput (A1)', () => {
  test('requires the core fields incl. curator_user_id; performer_id/client_role_id optional', () => {
    const parsed = createMemberInput.parse(baseMember);
    expect(parsed.curator_user_id).toBe('cur1');
    const full = createMemberInput.parse({
      ...baseMember,
      performer_id: 'perf1',
      client_role_id: 'role1',
    });
    expect(full.performer_id).toBe('perf1');
  });

  test('rejects a body missing curator_user_id (INV-50)', () => {
    const { curator_user_id: _omit, ...without } = baseMember;
    // biome-ignore lint/suspicious/noExplicitAny: deliberately missing the routing key
    expect(() => createMemberInput.parse(without as any)).toThrow();
  });
});

describe('changeMemberRateInput (A2)', () => {
  test('= { rate, rate_type, rate_currency, effective_from } with valid date + money', () => {
    const parsed = changeMemberRateInput.parse({
      rate: '1500.50',
      rate_type: 'monthly',
      rate_currency: 'USD',
      effective_from: '2026-03-15',
    });
    expect(parsed.rate).toBe('1500.50');
    expect(() =>
      changeMemberRateInput.parse({
        rate: '1500',
        rate_type: 'monthly',
        rate_currency: 'USD',
        effective_from: 'not-a-date',
      })
    ).toThrow();
  });
});

describe('patchMemberInput (A3)', () => {
  test('carries non-rate mutable fields + version; rejects a rate field', () => {
    const parsed = patchMemberInput.parse({ version: 2, performer_id: 'perf2' });
    expect(parsed.version).toBe(2);
    expect(() =>
      // biome-ignore lint/suspicious/noExplicitAny: rate changes must use the rate endpoint
      patchMemberInput.parse({ version: 1, rate: '999' } as any)
    ).toThrow();
  });
});

describe('offboardMemberInput (A4)', () => {
  test('= { end_date } valid date', () => {
    expect(offboardMemberInput.parse({ end_date: '2026-06-30' }).end_date).toBe('2026-06-30');
    expect(() => offboardMemberInput.parse({ end_date: 'bad' })).toThrow();
  });
});

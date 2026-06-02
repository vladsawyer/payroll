import { describe, expect, test } from 'bun:test';
import { grantAccessInput, revokeAccessInput, systemAccessEnum } from '../index';

/** payroll-i9j TDD section A — system-access contracts. Fixed ENUM
 * Jira|Claude|Confluence|Zoom. Dates YYYY-MM-DD (default today when omitted). */

describe('systemAccessEnum (A1)', () => {
  test('accepts exactly the four systems; rejects others', () => {
    for (const s of ['Jira', 'Claude', 'Confluence', 'Zoom']) {
      expect(systemAccessEnum.parse(s)).toBe(s as never);
    }
    expect(() => systemAccessEnum.parse('Slack')).toThrow();
    expect(() => systemAccessEnum.parse('jira')).toThrow();
    expect(() => systemAccessEnum.parse('')).toThrow();
  });
});

describe('grantAccessInput / revokeAccessInput (A2)', () => {
  test('grant = { system, granted_date? }; rejects invalid system', () => {
    const parsed = grantAccessInput.parse({ system: 'Jira' });
    expect(parsed.system).toBe('Jira');
    expect(
      grantAccessInput.parse({ system: 'Zoom', granted_date: '2026-02-01' }).granted_date
    ).toBe('2026-02-01');
    expect(() => grantAccessInput.parse({ system: 'Slack' })).toThrow();
  });

  test('revoke = { revoked_date? } (optional)', () => {
    expect(revokeAccessInput.parse({})).toEqual({});
    expect(revokeAccessInput.parse({ revoked_date: '2026-03-10' }).revoked_date).toBe('2026-03-10');
    expect(() => revokeAccessInput.parse({ revoked_date: 'bad' })).toThrow();
  });
});

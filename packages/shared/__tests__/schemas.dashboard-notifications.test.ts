import { describe, expect, test } from 'bun:test';
import {
  dashboardQuerySchema,
  dashboardResponseSchema,
  notificationListResponseSchema,
  notificationSchema,
} from '../index';

/**
 * Wire-contract shape tests for the notifications feed (F-32 / payroll-qfe) and
 * the FD dashboard aggregates (F-31 / payroll-c85). These assert the slim
 * client-facing shapes — `forRole` reuses the shared roleEnum, money totals are
 * STRING decimals (CLAUDE.md / INV-30/31), dates serialize as strings.
 */

describe('notificationSchema (payroll-qfe TDD #1)', () => {
  const valid = {
    id: 'n1',
    type: 'edo_signed',
    message: 'Документ подписан в ЭДО',
    forRole: 'fd' as const,
    readAt: null,
    createdAt: '2026-06-02T10:00:00.000Z',
  };

  test('parses a well-formed notification with null readAt', () => {
    expect(notificationSchema.parse(valid)).toEqual(valid);
  });

  test('accepts a string readAt as well as null', () => {
    const read = { ...valid, readAt: '2026-06-02T11:00:00.000Z' };
    expect(notificationSchema.parse(read).readAt).toBe('2026-06-02T11:00:00.000Z');
  });

  test('rejects a non-enum forRole (reuses the shared roleEnum)', () => {
    expect(() => notificationSchema.parse({ ...valid, forRole: 'admin' })).toThrow();
  });

  test('notificationListResponse = items[] + numeric unreadCount', () => {
    const parsed = notificationListResponseSchema.parse({ items: [valid], unreadCount: 2 });
    expect(parsed.items).toHaveLength(1);
    expect(parsed.unreadCount).toBe(2);
  });
});

describe('dashboardQuerySchema (payroll-c85 TDD #1)', () => {
  test('valid YYYY-MM parses; absent month allowed (defaulted server-side)', () => {
    expect(dashboardQuerySchema.parse({ month: '2026-06' }).month).toBe('2026-06');
    expect(dashboardQuerySchema.parse({}).month).toBeUndefined();
  });

  test('malformed month shapes reject', () => {
    expect(() => dashboardQuerySchema.parse({ month: '2026-6' })).toThrow();
    expect(() => dashboardQuerySchema.parse({ month: '26-06' })).toThrow();
  });
});

describe('dashboardResponseSchema (payroll-c85 TDD #2)', () => {
  const valid = {
    month: '2026-06',
    byCurrency: [{ currency: 'RUB', total: '150.5000' }],
    byStatus: [{ status: 'ready' as const, count: 2, total: '0' }],
    edoPending: [
      {
        docTaskId: 'dt1',
        devId: 'dev1',
        devName: 'Иван',
        month: '2026-06-01',
        edoSignedAt: null,
      },
    ],
  };

  test('parses a well-formed response, total is a string', () => {
    const parsed = dashboardResponseSchema.parse(valid);
    expect(typeof parsed.byCurrency[0].total).toBe('string');
    expect(parsed.byCurrency[0].total).toBe('150.5000');
  });

  test('byStatus.status is constrained to the paymentStatus enum', () => {
    const bad = { ...valid, byStatus: [{ status: 'bogus', count: 1, total: '0' }] };
    expect(() => dashboardResponseSchema.parse(bad)).toThrow();
  });

  test('a total given as a JS number rejects (precision must be string)', () => {
    const bad = { ...valid, byCurrency: [{ currency: 'RUB', total: 150.5 }] };
    expect(() => dashboardResponseSchema.parse(bad)).toThrow();
  });
});

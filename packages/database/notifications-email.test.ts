import { describe, expect, test } from 'bun:test';
import { emailStatus, notifications } from './schema';
import { col, colNames, hasCol, indexByName } from './test-helpers';

describe('notifications email-queue extension (static, G-16 / C-1)', () => {
  // 1 — canonical 4-value enum
  test('email_status enum is 4-value canonical', () => {
    expect(emailStatus.enumValues).toEqual(['none', 'pending', 'sent', 'failed']);
    expect(emailStatus.enumValues).toContain('none');
    for (const bad of ['queued', 'bounced', 'delivered']) {
      expect(emailStatus.enumValues).not.toContain(bad);
    }
  });

  // 2 — email columns present
  test('notifications email columns present with defaults', () => {
    const es = col(notifications, 'email_status')!;
    expect(es.enumValues).toEqual(['none', 'pending', 'sent', 'failed']);
    expect(es.notNull).toBe(true);
    expect(es.default).toBe('none');
    const att = col(notifications, 'email_attempts')!;
    expect(att.getSQLType()).toBe('integer');
    expect(att.notNull).toBe(true);
    expect(att.default).toBe(0);
    expect(col(notifications, 'email_last_error')!.getSQLType()).toBe('text');
    expect(col(notifications, 'email_last_error')!.notNull).toBe(false);
    expect(col(notifications, 'email_next_attempt_at')!.notNull).toBe(false);
    expect(col(notifications, 'email_to')!.getSQLType()).toBe('text');
    expect(col(notifications, 'email_payload')!.getSQLType()).toBe('jsonb');
  });

  // 3 — base columns preserved
  test('base notifications columns preserved', () => {
    for (const c of ['id', 'type', 'message', 'for_role', 'read_at', 'created_by', 'created_at']) {
      expect(hasCol(notifications, c)).toBe(true);
    }
    const unread = indexByName(notifications, 'idx_notif_role_unread')!;
    expect(unread).toBeDefined();
    expect(unread.isPartial).toBe(true);
  });

  // 4 — partial email-queue index
  test('partial email-queue index idx_notif_email_pending', () => {
    const idx = indexByName(notifications, 'idx_notif_email_pending')!;
    expect(idx).toBeDefined();
    expect(idx.isPartial).toBe(true);
    expect(idx.unique).toBe(false);
  });

  // 6 (static half) — no duplicate columns
  test('single definition: no duplicate email columns', () => {
    const names = colNames(notifications);
    expect(new Set(names).size).toBe(names.length);
    const emailCols = names.filter((n) => n.startsWith('email_'));
    expect(emailCols.sort()).toEqual([
      'email_attempts',
      'email_last_error',
      'email_next_attempt_at',
      'email_payload',
      'email_status',
      'email_to',
    ]);
  });
});

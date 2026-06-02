import { describe, expect, test } from 'bun:test';
import { buildNotificationFor } from '../notifications';

/**
 * payroll-58y section D — the FD email handoff contract (notification → worker).
 * The worker (payroll-52k) owns the actual send; this story guarantees the
 * notification row's type/for_role + that `edo_signed` is an email-relevant
 * event (the canonical source is `buildNotificationFor`, which emits an `email`
 * field for events the worker should dispatch).
 */

describe('edo_signed email handoff (58y section D)', () => {
  test('D19: edo_signed is an email-relevant event (carries an email payload)', () => {
    const built = buildNotificationFor({ event: 'edo_signed' });
    expect(built.type).toBe('edo_signed');
    // An `email` field ⇒ the row is enqueued (email_status='pending') and the
    // F-37 worker will dispatch it (G-16). Its absence would mean in-app only.
    expect(built.email).toBeDefined();
    expect(built.email?.subject).toBeTruthy();
  });

  test('D20: edo_signed notification targets for_role=fd (INV-44)', () => {
    const built = buildNotificationFor({ event: 'edo_signed' });
    expect(built.forRole).toBe('fd');
  });

  test('D20b: message references the developer when provided', () => {
    const built = buildNotificationFor({ event: 'edo_signed', payload: { devName: 'Алиса' } });
    expect(built.message).toContain('Алиса');
  });
});

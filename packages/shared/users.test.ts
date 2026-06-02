import { describe, expect, test } from 'bun:test';
import {
  displayUserName,
  inviteAcceptSchema,
  inviteCreateSchema,
  invitePreviewResponseSchema,
  roleLabel,
  userBanUpdateSchema,
  userListItemSchema,
  userRoleUpdateSchema,
} from './users';

describe('displayUserName ([Отключён] suffix — single source of truth)', () => {
  test('soft-deleted → suffix', () => {
    expect(displayUserName({ name: 'Анна', deletedAt: new Date() })).toBe('Анна [Отключён]');
  });
  test('banned → suffix', () => {
    expect(displayUserName({ name: 'Анна', banned: true })).toBe('Анна [Отключён]');
  });
  test('active → no suffix', () => {
    expect(displayUserName({ name: 'Анна', banned: false, deletedAt: null })).toBe('Анна');
  });
  test('deletedAt as ISO string also triggers the suffix', () => {
    expect(displayUserName({ name: 'Б', deletedAt: '2026-01-01T00:00:00Z' })).toBe('Б [Отключён]');
  });
});

describe('roleLabel (ru-RU)', () => {
  test('maps the three roles', () => {
    expect(roleLabel('curator')).toBe('Куратор');
    expect(roleLabel('fd')).toBe('Финансовый директор');
    expect(roleLabel('docrole')).toBe('Документовед');
  });
  test('unknown → safe «—» fallback', () => {
    expect(roleLabel('alien' as never)).toBe('—');
  });
});

describe('invite schemas', () => {
  test('inviteCreateSchema accepts valid, rejects bad email + bad role', () => {
    expect(inviteCreateSchema.safeParse({ email: 'a@b.co', role: 'fd' }).success).toBe(true);
    expect(inviteCreateSchema.safeParse({ email: 'nope', role: 'fd' }).success).toBe(false);
    expect(inviteCreateSchema.safeParse({ email: 'a@b.co', role: 'admin' }).success).toBe(false);
    expect(inviteCreateSchema.safeParse({ email: 'a@b.co' }).success).toBe(false);
  });
  test('inviteAcceptSchema rejects empty token/name and short password', () => {
    expect(
      inviteAcceptSchema.safeParse({ token: 't', name: 'N', password: '12345678' }).success
    ).toBe(true);
    expect(
      inviteAcceptSchema.safeParse({ token: '', name: 'N', password: '12345678' }).success
    ).toBe(false);
    expect(
      inviteAcceptSchema.safeParse({ token: 't', name: '', password: '12345678' }).success
    ).toBe(false);
    expect(
      inviteAcceptSchema.safeParse({ token: 't', name: 'N', password: '1234567' }).success
    ).toBe(false);
  });
  test('invitePreviewResponseSchema shape', () => {
    expect(
      invitePreviewResponseSchema.safeParse({
        email: 'a@b.co',
        role: 'curator',
        expiresAt: '2026-01-01T00:00:00.000Z',
      }).success
    ).toBe(true);
  });
});

describe('user-admin schemas', () => {
  test('userRoleUpdateSchema validates role enum', () => {
    expect(userRoleUpdateSchema.safeParse({ role: 'curator' }).success).toBe(true);
    expect(userRoleUpdateSchema.safeParse({ role: 'nope' }).success).toBe(false);
  });
  test('userBanUpdateSchema requires boolean banned', () => {
    expect(userBanUpdateSchema.safeParse({ banned: true, banReason: 'x' }).success).toBe(true);
    expect(userBanUpdateSchema.safeParse({ banned: false }).success).toBe(true);
    expect(userBanUpdateSchema.safeParse({ banned: 'yes' }).success).toBe(false);
  });
  test('userListItemSchema accepts a full row', () => {
    expect(
      userListItemSchema.safeParse({
        id: 'u1',
        name: 'Анна',
        email: 'a@b.co',
        role: 'fd',
        banned: false,
        createdAt: '2026-01-01T00:00:00.000Z',
        deletedAt: null,
      }).success
    ).toBe(true);
  });
});

import { describe, expect, test } from 'bun:test';
import { generateInviteToken, hashInviteToken } from './invite-token';

describe('invite token (INV-46)', () => {
  test('generateInviteToken returns 64 lowercase hex chars', () => {
    const raw = generateInviteToken();
    expect(raw).toMatch(/^[0-9a-f]{64}$/);
  });

  test('no collisions across 100 generations', () => {
    const set = new Set<string>();
    for (let i = 0; i < 100; i++) set.add(generateInviteToken());
    expect(set.size).toBe(100);
  });

  test('hashInviteToken is deterministic, 64 hex chars, and differs from the raw', () => {
    const raw = generateInviteToken();
    const h1 = hashInviteToken(raw);
    const h2 = hashInviteToken(raw);
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).not.toBe(raw); // sha256 of raw, not the raw itself
  });

  test('different raws hash differently', () => {
    expect(hashInviteToken(generateInviteToken())).not.toBe(
      hashInviteToken(generateInviteToken())
    );
  });
});

import { createHash, randomBytes } from 'node:crypto';

/**
 * Invite-token helpers (F-02 / INV-46).
 *
 * The RAW token is 32 random bytes hex (64 chars). It appears ONLY in the email
 * link and is NEVER persisted nor returned in any HTTP response body. What is
 * stored in `user_invites.token_hash` is the sha256 of the raw, so a DB leak
 * cannot reconstruct usable tokens.
 */

/** A fresh 64-hex-char raw invite token (32 bytes of entropy). */
export function generateInviteToken(): string {
  return randomBytes(32).toString('hex');
}

/** sha256 (hex) of a raw token — what we persist and look up by. */
export function hashInviteToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

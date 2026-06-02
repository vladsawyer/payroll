import {
  clients,
  monthlyEntries,
  projects,
  projectTeamMembers,
  user,
} from '@payrollinc/database/schema';
import type { Role } from '@payrollinc/shared';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { ValidationError } from '../lib/errors';

/**
 * FD user administration (F-03). Role/ban go through the Better Auth admin
 * plugin (auth.api.setRole/banUser/unbanUser) at the route layer; the bespoke
 * logic here is the DELETE soft-delete with the four-table curator-reference
 * guard (G-04 / INV-36) — NEVER auth.api.removeUser (that hard-deletes and would
 * hit the RESTRICT FKs / lose history).
 */

const CURATOR_REF_MESSAGE = 'Нельзя удалить: пользователь является куратором в активных записях';

/**
 * True if `userId` is referenced as `curator_user_id` in ANY of the four guard
 * tables. A single `EXISTS ... OR ...` keeps it one cheap round-trip.
 */
export async function isReferencedAsCurator(userId: string): Promise<boolean> {
  const [{ referenced }] = await db.execute<{ referenced: boolean }>(sql`
    SELECT (
      EXISTS (SELECT 1 FROM ${monthlyEntries} WHERE ${monthlyEntries.curatorUserId} = ${userId})
      OR EXISTS (SELECT 1 FROM ${clients} WHERE ${clients.curatorUserId} = ${userId})
      OR EXISTS (SELECT 1 FROM ${projects} WHERE ${projects.curatorUserId} = ${userId})
      OR EXISTS (SELECT 1 FROM ${projectTeamMembers} WHERE ${projectTeamMembers.curatorUserId} = ${userId})
    ) AS referenced
  `);
  return referenced === true;
}

/**
 * Soft-delete a user (G-04). If the user is referenced as a curator anywhere,
 * throw a 422 ValidationError (NO CASCADE / RESTRICT, INV-35). Otherwise set
 * `deleted_at = now()` AND `banned = true` (so sessions are invalidated and they
 * can't sign in — disabled == soft-deleted, rbac §2.5). Returns the user id.
 */
export async function softDeleteUser(userId: string): Promise<{ id: string }> {
  if (await isReferencedAsCurator(userId)) {
    throw new ValidationError(CURATOR_REF_MESSAGE);
  }
  await db
    .update(user)
    .set({ deletedAt: new Date(), banned: true, updatedAt: new Date() })
    .where(eq(user.id, userId));
  return { id: userId };
}

export const curatorReferenceMessage = CURATOR_REF_MESSAGE;

export type { Role };

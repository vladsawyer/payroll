import type { Role } from '@payrollinc/shared';
import { account, session, user } from '@payrollinc/database/schema';
import { eq } from 'drizzle-orm';
import { auth } from '../lib/auth';
import { db } from '../db';

/**
 * Test fixtures: create a real Better Auth user with a given role and obtain a
 * valid session cookie for it (via sign-up + sign-in). Returns the cookie string
 * (for the `cookie` request header) plus the user id, and a cleanup fn.
 */
export interface SeededUser {
  id: string;
  email: string;
  cookie: string;
  cleanup: () => Promise<void>;
}

export async function seedUserWithSession(role: Role): Promise<SeededUser> {
  const email = `test-${role}-${crypto.randomUUID().slice(0, 8)}@example.test`;
  const password = 'password123';
  await auth.api.signUpEmail({ body: { email, password, name: `Test ${role}` } });
  const [u] = await db.select().from(user).where(eq(user.email, email));
  // Sign-up defaults role to docrole; force the requested role.
  if (u.role !== role) await db.update(user).set({ role }).where(eq(user.id, u.id));

  const res = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
  const setCookie = res.headers.get('set-cookie') ?? '';
  const cookie = setCookie.split(';')[0];

  return {
    id: u.id,
    email,
    cookie,
    cleanup: async () => {
      await db.delete(session).where(eq(session.userId, u.id));
      await db.delete(account).where(eq(account.userId, u.id));
      await db.delete(user).where(eq(user.id, u.id));
    },
  };
}

/** Hard-delete a user + its dependents (sessions/accounts) by id. */
export async function deleteUserCascade(id: string): Promise<void> {
  await db.delete(session).where(eq(session.userId, id));
  await db.delete(account).where(eq(account.userId, id));
  await db.delete(user).where(eq(user.id, id));
}

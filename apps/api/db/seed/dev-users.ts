import { user } from '@payrollinc/database/schema';
import type { Role } from '@payrollinc/shared';
import { eq } from 'drizzle-orm';
import { auth } from '../../lib/auth';
import { db } from '../../db';

/**
 * DEV-ONLY login seed. The app has no user bootstrap (sign-up always defaults to
 * `docrole`, and the first FD super-admin otherwise has to be promoted by hand),
 * so this creates three known logins — one per domain role — for local work.
 *
 * Idempotent: if the email already exists we skip sign-up and only re-assert the
 * role. Passwords are intentionally trivial and identical; NEVER run this against
 * a non-dev database.
 */

const DEV_PASSWORD = 'password123';

export const DEV_USERS: { email: string; name: string; role: Role }[] = [
  { email: 'curator@payroll.local', name: 'Куратор', role: 'curator' },
  { email: 'fd@payroll.local', name: 'Финансовый директор', role: 'fd' },
  { email: 'docrole@payroll.local', name: 'Документовед', role: 'docrole' },
];

export async function seedDevUsers(): Promise<void> {
  for (const u of DEV_USERS) {
    const [existing] = await db.select({ id: user.id }).from(user).where(eq(user.email, u.email));

    if (!existing) {
      // signUpEmail hashes the password and creates the linked `account` row.
      await auth.api.signUpEmail({
        body: { email: u.email, password: DEV_PASSWORD, name: u.name },
      });
    }

    // Sign-up forces `defaultValue: 'docrole'`, so always re-assert the target role.
    await db.update(user).set({ role: u.role }).where(eq(user.email, u.email));
    console.log(`  ✓ ${u.role.padEnd(8)} ${u.email} / ${DEV_PASSWORD}`);
  }
}

// `bun run --env-file=../../.env db/seed/dev-users.ts` (or the `seed:dev-users` script).
if (import.meta.main) {
  console.log('Seeding dev login users:');
  await seedDevUsers();
  console.log('done');
  process.exit(0);
}

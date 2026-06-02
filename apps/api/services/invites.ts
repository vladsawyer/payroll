import { randomUUID } from 'node:crypto';
import { env } from '@payrollinc/config';
import { user, userInvites } from '@payrollinc/database/schema';
import type { Role } from '@payrollinc/shared';
import { eq } from 'drizzle-orm';
import { db } from '../db';
import { auth } from '../lib/auth';
import { NotFoundError, ValidationError } from '../lib/errors';
import { generateInviteToken, hashInviteToken } from '../lib/invite-token';
import { generateEmailHTML } from '../utils/email-component';
import { createNotification, dispatchEmailNow } from './notifications';

/**
 * Invite service (F-02). The RAW token lives only in the email link; we persist
 * its sha256 (INV-46). Accept is transactional with `SELECT … FOR UPDATE` on the
 * invite row to defeat a double-accept race (INV-33).
 *
 * Status contract (story-level criterion wins over the plan's 404/410): a token
 * that is NOT FOUND → 404 (NotFoundError); a token that is EXPIRED or already
 * USED → 422 (ValidationError).
 */

const SEVEN_DAYS_MS = 7 * 86400_000;

function webOrigin(): string {
  // Build the accept link from the configured trusted web origin. BETTER_AUTH_URL
  // is the API origin; the SPA is served from the same origin in prod, and from
  // the vite dev origin in dev — prefer the first trusted origin when present.
  return auth.options.trustedOrigins?.[0] ?? env.BETTER_AUTH_URL;
}

export async function createInvite(input: {
  email: string;
  role: Role;
  invitedBy: string;
}): Promise<{ id: string; rawToken: string; expiresAt: Date }> {
  // UR-2: an email already attached to an account cannot be re-invited. Surface
  // the conflict up front (422) instead of issuing a token + sending a bogus
  // email and only failing later at accept time. A row in `user` — including a
  // soft-deleted one (deleted_at set) — means the account exists, so we block.
  const [existing] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, input.email));
  if (existing) {
    throw new ValidationError('Пользователь с таким email уже зарегистрирован');
  }

  const rawToken = generateInviteToken();
  const id = randomUUID();
  const expiresAt = new Date(Date.now() + SEVEN_DAYS_MS);
  await db.insert(userInvites).values({
    id,
    email: input.email,
    role: input.role,
    tokenHash: hashInviteToken(rawToken),
    invitedBy: input.invitedBy,
    expiresAt,
  });
  return { id, rawToken, expiresAt };
}

export async function previewInvite(rawToken: string): Promise<{
  email: string;
  role: Role;
  expiresAt: string;
}> {
  const [row] = await db
    .select()
    .from(userInvites)
    .where(eq(userInvites.tokenHash, hashInviteToken(rawToken)));
  if (!row) throw new NotFoundError('Приглашение не найдено');
  if (row.acceptedAt) throw new ValidationError('Приглашение уже использовано');
  if (row.expiresAt.getTime() < Date.now()) {
    throw new ValidationError('Срок действия приглашения истёк');
  }
  return { email: row.email, role: row.role, expiresAt: row.expiresAt.toISOString() };
}

export async function acceptInvite(input: {
  rawToken: string;
  name: string;
  password: string;
}): Promise<{ userId: string; role: Role; email: string }> {
  const tokenHash = hashInviteToken(input.rawToken);

  // Re-validate + claim the invite under a row lock so two concurrent accepts
  // cannot both pass the not-used check. We mark accepted_at inside the txn
  // BEFORE creating the user is not possible (no user id yet), so we instead
  // lock + null-check here, create the user, then set accepted_at/accepted_user_id.
  const invite = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(userInvites)
      .where(eq(userInvites.tokenHash, tokenHash))
      .for('update');
    if (!row) throw new NotFoundError('Приглашение не найдено');
    if (row.acceptedAt) throw new ValidationError('Приглашение уже использовано');
    if (row.expiresAt.getTime() < Date.now()) {
      throw new ValidationError('Срок действия приглашения истёк');
    }
    // Claim it immediately so a concurrent txn sees accepted_at set and bails.
    await tx
      .update(userInvites)
      .set({ acceptedAt: new Date() })
      .where(eq(userInvites.tokenHash, tokenHash));
    return row;
  });

  // Create the Better Auth user (active, with the invited role). Email is
  // server-bound from the invite — the client cannot change it.
  let created: { user: { id: string } };
  try {
    created = (await auth.api.createUser({
      body: {
        email: invite.email,
        password: input.password,
        name: input.name,
        role: invite.role,
      },
    })) as { user: { id: string } };
  } catch (err) {
    // Roll back our claim so the invite can be retried (e.g. weak password).
    await db
      .update(userInvites)
      .set({ acceptedAt: null })
      .where(eq(userInvites.tokenHash, tokenHash));
    const message = err instanceof Error ? err.message : 'Не удалось создать пользователя';
    throw new ValidationError(message);
  }

  const newUserId = created.user.id;
  await db
    .update(userInvites)
    .set({ acceptedUserId: newUserId })
    .where(eq(userInvites.tokenHash, tokenHash));

  // Best-effort welcome email + notification (F-37). Never blocks/aborts accept.
  try {
    const html = generateEmailHTML({
      link: webOrigin(),
      type: 'welcome',
      userName: input.name,
    });
    const { id } = await createNotification(db, {
      type: 'invite_accepted',
      message: `Пользователь ${invite.email} принял приглашение`,
      forRole: invite.role,
      createdBy: newUserId,
      email: {
        to: invite.email,
        subject: 'Добро пожаловать',
        html,
        text: `Здравствуйте, ${input.name}. Ваш аккаунт создан. Войдите по адресу ${webOrigin()}.`,
      },
    });
    void dispatchEmailNow(id).catch((e) =>
      console.error('[invite] welcome email dispatch error:', e)
    );
  } catch (e) {
    console.error('[invite] failed to enqueue welcome notification:', e);
  }

  return { userId: newUserId, role: invite.role, email: invite.email };
}

/**
 * FD-side: create the invite, then fire the invite notification + email
 * best-effort (F-37). Returns the public response (NEVER the raw token).
 */
export async function createInviteWithNotification(input: {
  email: string;
  role: Role;
  invitedBy: string;
}): Promise<{ id: string; email: string; role: Role; expiresAt: string }> {
  const { id, rawToken, expiresAt } = await createInvite(input);
  const acceptUrl = `${webOrigin()}/invite/accept?token=${rawToken}`;
  try {
    const html = generateEmailHTML({ link: acceptUrl, type: 'welcome', userName: input.email });
    const { id: notifId } = await createNotification(db, {
      type: 'invite',
      message: `Приглашение отправлено на ${input.email}`,
      forRole: input.role,
      createdBy: input.invitedBy,
      email: {
        to: input.email,
        subject: 'Приглашение в систему',
        html,
        text: `Вас пригласили присоединиться к системе. Перейдите по ссылке, чтобы создать аккаунт: ${acceptUrl}`,
      },
    });
    void dispatchEmailNow(notifId).catch((e) =>
      console.error('[invite] invite email dispatch error:', e)
    );
  } catch (e) {
    console.error('[invite] failed to enqueue invite notification:', e);
  }
  return { id, email: input.email, role: input.role, expiresAt: expiresAt.toISOString() };
}

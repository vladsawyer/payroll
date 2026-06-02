import { env } from '@payrollinc/config';
import { account, session, user, verification } from '@payrollinc/database/schema';
import type { Role } from '@payrollinc/shared';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { admin } from 'better-auth/plugins';
import { createAccessControl } from 'better-auth/plugins/access';
import { db } from '../db';
import { createNotification, dispatchEmailNow } from '../services/notifications';
import { generateEmailHTML } from '../utils/email-component';
import { resend } from './email';

/**
 * Access-control roles for the admin plugin. The plugin validates `adminRoles`
 * against these role keys, so the three domain roles (curator|fd|docrole) must
 * be declared here. FD is the super-admin (full admin statement set); curator
 * and docrole carry no admin statements — their *module* access is enforced by
 * `requireRole`, not the admin plugin's permission system. (Statements are
 * spread into mutable arrays so the produced AccessControl matches the plugin's
 * generic type.)
 */
// The full admin statement set (mirrors better-auth's default admin statements;
// spread as mutable arrays so the produced AccessControl matches the plugin's
// generic type — `as const` / readonly statements do not satisfy it).
const adminStatements = {
  user: [
    'create',
    'list',
    'set-role',
    'ban',
    'impersonate',
    'delete',
    'set-password',
    'get',
    'update',
  ],
  session: ['list', 'revoke', 'delete'],
} satisfies Record<string, string[]>;

const ac = createAccessControl(adminStatements);
const fdRole = ac.newRole(adminStatements);
// curator/docrole hold no admin statements (module access is via requireRole).
// Empty arrays (not `{}`) keep the inferred role typed/assignable to `Role`.
const curatorRole = ac.newRole({ user: [], session: [] });
const docroleRole = ac.newRole({ user: [], session: [] });

/**
 * Russian copy shown when a banned user's session is rejected at the auth layer
 * (admin plugin → getSession null). Exported as the single source of truth so
 * the contract is testable independent of the plugin's internal option shape.
 */
export const BANNED_USER_MESSAGE = 'Аккаунт отключён';

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: 'pg',
    schema: {
      user,
      session,
      account,
      verification,
    },
  }),
  baseURL: env.BETTER_AUTH_URL,
  // The Hono app mounts the auth handler under /api/v1/auth (app.ts basePath is
  // /api/v1). Better Auth defaults basePath to /api/auth, so it must be told the
  // versioned prefix or every handler-relative route (sign-in, get-session,
  // reset-password, admin/*) 404s. Keep in lockstep with the web auth-client
  // baseURL (apps/web/src/lib/auth-client.tsx → /api/v1/auth) — F-01/payroll-tnc.
  basePath: '/api/v1/auth',
  secret: env.BETTER_AUTH_SECRET,
  user: {
    additionalFields: {
      // Single domain role (user_role enum). Drives c.get('user').role typing
      // via auth.$Infer.Session.user → AuthType → ContextVariableMap.
      role: {
        type: ['curator', 'fd', 'docrole'],
        required: false,
        defaultValue: 'docrole',
        input: false,
      },
    },
  },
  plugins: [
    admin({
      // Custom domain roles; FD is super-admin (G-14).
      ac,
      roles: {
        curator: curatorRole,
        fd: fdRole,
        docrole: docroleRole,
      },
      adminRoles: ['fd'],
      defaultRole: 'docrole',
      // Banned session is rejected at the auth layer (getSession → null), so a
      // banned user is logged out everywhere; this is the surfaced copy.
      bannedUserMessage: BANNED_USER_MESSAGE,
    }),
  ],
  emailAndPassword: {
    enabled: true,
    // Set to true once RESEND_API_KEY is configured to enforce verified emails.
    requireEmailVerification: false,
    // Pin the reset-token TTL to ~30 min (INV-47) rather than relying on a
    // default that could drift. Single-use is built in (token consumed on
    // reset). Reset state lives in the `verification` table — no
    // `password_resets` table.
    resetPasswordTokenExpiresIn: 60 * 30,
    sendResetPassword: async ({ user, url }) => {
      // F-04/F-37: the password_reset NOTIFICATION row is the durable record;
      // the email is best-effort. A send failure must NOT throw out of the
      // better-auth reset flow (the verification token still persists and the
      // user-facing reset still "succeeds").
      const html = generateEmailHTML({ link: url, type: 'password-reset', userName: user.name });
      try {
        const { id } = await createNotification(db, {
          type: 'password_reset',
          message: `Запрос на сброс пароля для ${user.email}`,
          forRole: (user as { role?: Role }).role ?? 'docrole',
          createdBy: user.id,
          email: {
            to: user.email,
            subject: 'Сброс пароля',
            html,
            text: `Здравствуйте, ${user.name}. Мы получили запрос на сброс вашего пароля. Перейдите по ссылке, чтобы задать новый пароль: ${url}`,
          },
        });
        // Fire-and-forget the first attempt; the worker retries on failure.
        void dispatchEmailNow(id).catch((e) =>
          console.error('[auth] password reset email dispatch error:', e)
        );
      } catch (e) {
        // Even the notification insert failing must not break the reset flow.
        console.error('[auth] failed to enqueue password reset notification:', e);
      }
    },
  },
  trustedOrigins: ['http://localhost:5173'],
  session: {
    cookieCache: {
      enabled: true,
      maxAge: 5 * 60,
    },
  },
  emailVerification: {
    // Set to true once RESEND_API_KEY is configured to email a verification link on sign-up.
    sendOnSignUp: false,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      const html = generateEmailHTML({
        link: url,
        type: 'email-verification',
        userName: user.name,
      });

      // Best-effort: a send failure must not throw out of better-auth (G-16).
      try {
        await resend.emails.send({
          from: env.EMAIL_FROM,
          to: user.email,
          subject: 'Verify your email',
          html: html,
          text: `Hello ${user.name}, Please verify your email address by visiting this link: ${url}`,
        });
      } catch (e) {
        console.error('[auth] verification email send failed:', e);
      }
    },
  },
});

export type AuthType = {
  user: typeof auth.$Infer.Session.user | null;
  session: typeof auth.$Infer.Session.session | null;
};

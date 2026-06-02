# Code review — epic payroll-efy (auth, invites, users-admin, rate-limit, notifications seam, web auth)

Reviewer: code-reviewer (security focus). Baseline: `f34680d` (foundation checkpoint).
Verdict: **REJECT** — 1 medium finding must be addressed (spec-mandated UR-2 criterion not implemented).
Severity counts: **C0 / H0 / M1 / L1**.
Tests: `bun test apps/api` → **140 pass, 0 fail** (Postgres localhost:5432).

---

## MEDIUM

### M1 — Missing UR-2 "existing email → 422" pre-check at invite creation
- **Where:** `apps/api/services/invites.ts:32` (`createInvite`) / `:159` (`createInviteWithNotification`); route `apps/api/routes/auth/invites.ts:57` (`POST /invite`).
- **Spec:** BRD UR-2, acceptance criterion (inbox/BRD.md:91):
  «Когда email уже существует в `user` → 422 «Пользователь с таким email уже зарегистрирован».»
- **Why:** `createInvite` never checks whether the target email already belongs to a
  `user` row. An FD inviting an already-registered address gets a **201 success** and a
  bogus invite email is sent; the conflict only surfaces much later at accept-time, where
  `auth.api.createUser` fails on the `user.email` unique constraint, gets caught, rolls
  back `accepted_at`, and re-throws a **generic** 422 carrying the better-auth message —
  not the required «Пользователь с таким email уже зарегистрирован», and not at the
  required `POST /auth/invite` boundary. The spec-mandated 422 path is simply not
  implemented. Not a security hole (the DB unique constraint still prevents duplicate
  users), but a clear acceptance-criterion miss + misleading FD UX.
- **Suggested fix:** In `createInvite` (or `createInviteWithNotification`), before
  generating the token, look up `user` by email and throw
  `new ValidationError('Пользователь с таким email уже зарегистрирован')` (→ 422) when a
  row exists. Add a route test: `POST /api/v1/auth/invite` with an already-seeded email →
  422 with that message, and assert no `user_invites` row was written.

---

## LOW (non-blocking, noted)

### L1 — Accept claims the invite before user creation; a crash in the gap permanently consumes it
- **Where:** `apps/api/services/invites.ts:79-118` (`acceptInvite`).
- **Why:** The txn sets `accepted_at = now()` and commits, then `auth.api.createUser`
  runs outside the txn. A caught error rolls `accepted_at` back, but a process
  crash/timeout between commit and a successful createUser leaves the invite marked used
  with no user — the invitee can never retry (must be re-invited). Requires a crash in a
  narrow window; acceptable for MVP. Optionally note this in the function doc or guard
  with a re-issue path.

---

## Verified correct (no action)
- **Invite tokens:** sha256-only persistence (`lib/invite-token.ts`), raw token never
  stored/logged/returned (route test asserts `token`/`rawToken` absent from body); 7d TTL;
  single-use race-safe via `SELECT … FOR UPDATE` + immediate `accepted_at` claim with
  rollback on createUser failure; 404 not-found / 422 expired+used.
- **Rate limit (`lib/rate-limit.ts`):** 10/min/IP, 15-min lockout; key = first XFF hop →
  x-real-ip → fallback; mounted on sign-in path only (`routes/auth/index.ts`); window /
  reset / block-no-extend semantics test-verified; multi-replica caveat documented (G-13).
- **AuthZ:** `POST /invite` + all `/users` routes are `requireRole('fd')`; preview/accept
  public-by-token; accept binds role+email server-side (no self-role escalation);
  self-demote/self-ban/self-delete all 4xx and tested (`routes/users/index.test.ts`).
- **DELETE soft-delete guard (`services/users.ts`):** 422 when referenced as
  `curator_user_id` in monthly_entries/clients/projects/project_team_members (G-04);
  never hard-deletes; sets `banned=true` for session invalidation; all four tables tested.
- **Better Auth (`lib/auth.ts`):** `adminRoles:['fd']`; banned session → getSession null
  (401, `BANNED_USER_MESSAGE`); `basePath:/api/v1/auth` aligned with web auth-client;
  `resetPasswordTokenExpiresIn=1800` (~30 min); best-effort email; no secret/token leakage.
- **EMAIL_FROM:** centralized in `packages/config/env.ts` with default; no hardcoded
  from-address remains (grep clean); all email sends best-effort (failure logged, never
  throws out of the request).

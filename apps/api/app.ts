import { Hono } from 'hono';
import { serveStatic } from 'hono/bun';
import { logger } from 'hono/logger';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { auth } from './lib/auth';
import { ServiceError } from './lib/errors';
import { requireRole } from './lib/rbac';
import { assignmentRoutes } from './routes/assignments';
import { authRoutes } from './routes/auth';
import { clientRoutes } from './routes/clients';
import { contractorRoutes } from './routes/contractors';
import { dashboardRoutes } from './routes/dashboard';
import { developerRoutes } from './routes/developers';
import { docTaskRoutes } from './routes/doc-tasks';
import { healthRoutes } from './routes/health';
import { notificationRoutes } from './routes/notifications';
import { paymentsRoutes } from './routes/payments';
import { performerRoutes } from './routes/performers';
import { projectRoutes } from './routes/projects';
import { cbrCurrencyRoutes, ratesRoutes } from './routes/rates';
import { reimbursementProjectRoutes, reimbursementRoutes } from './routes/reimbursements';
import { timesheetRoutes } from './routes/timesheet';
import { userRoutes } from './routes/users';

const app = new Hono();

// Map typed service errors (INV-14) to their HTTP status + JSON body. A
// `throw new ConflictError(state)` becomes a 409 `{ current_state }`; other
// service errors (404/422/428) serialise via their own `toResponse()`.
app.onError((err, c) => {
  if (err instanceof ServiceError) {
    return c.json(err.toResponse(), err.status as ContentfulStatusCode);
  }
  console.error(err);
  return c.json({ error: 'Internal Server Error' }, 500);
});

app.use('*', logger());
app.use('*', async (c, next) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) {
    c.set('user', null);
    c.set('session', null);
    return next();
  }
  c.set('user', session.user);
  c.set('session', session.session);
  return next();
});

// Everything under /auth (Better Auth handler + invite endpoints + the sign-in
// rate-limit) is owned by ONE catch-all route (routes/auth/index.ts). Hono's
// default RegExpRouter shadows a `/**` wildcard for sibling specific paths, so
// the invite endpoints cannot be a separate `.route('/auth', inviteRoutes)`
// mount next to the auth `/**` — they are dispatched from inside authRoutes.
// `/users` is a distinct prefix and mounts normally.
const apiRoutes = app
  .basePath('/api/v1')
  .route('/health', healthRoutes)
  // FD user administration (F-03): GET/PATCH/DELETE /users*.
  .route('/users', userRoutes)
  // Directories — Developers (F-13). Curator/FD/DocRole per UR-12.
  .route('/developers', developerRoutes)
  // Directories — Contractors (F-12). DocRole-only.
  .route('/contractors', contractorRoutes)
  // Directories — Performers (F-10) + nested contracts (F-11). DocRole-only.
  .route('/performers', performerRoutes)
  // Clients + per-client role tariffs (F-05). Shared module, all curators (G-01).
  .route('/clients', clientRoutes)
  // Projects + subprojects + nested team routes (F-06..F-09). Shared (G-01).
  .route('/projects', projectRoutes)
  // Better Auth + invite + login rate-limit (F-01/F-02), one /auth/** owner.
  // MUST be mounted before sibling param routes (e.g. /rates/:month): in Hono's
  // RegExpRouter a later param mount can shadow this `/auth/**` wildcard and
  // 404 the auth endpoints — so register the wildcard owner first.
  .route('/auth', authRoutes)
  // Per-month calc params + active currencies + manual CBR trigger (F-29). FD
  // R/W, curator R (NOT curator-scoped). Mounted AFTER /auth so its `:month`
  // param route does not shadow the /auth/** wildcard.
  .route('/rates', ratesRoutes)
  // The cbr_currencies dictionary for the FD picker (separate static-only mount;
  // see the comment in routes/rates/index.ts on the RegExpRouter conflict).
  .route('/cbr-currencies', cbrCurrencyRoutes)
  // Append-only notifications feed (F-32). Any authenticated role — the session
  // role IS the filter (G-06). `/:id/read` uses the `:id` position-1 param name
  // so RegExpRouter does not throw UnsupportedPathError (which would shadow the
  // /auth/** wildcard). Mounted AFTER /auth like the other param routes.
  .route('/notifications', notificationRoutes)
  // FD dashboard month aggregates (F-31). FD-only read; static `/` + `?month`
  // query, no param segment, so no RegExpRouter conflict.
  .route('/dashboard', dashboardRoutes)
  // Smoke route proving the requireRole guard is wired end-to-end (200/401/403).
  // Downstream epics attach real role lists per the §2.1 matrix.
  .get('/_smoke', requireRole('fd'), (c) => c.json({ ok: true }));

// Assignments (dev↔project↔role) + inline rate edit (F-14). Shared module
// (G-01), visible to all curators; INV-1 dup → 422; auto-created during sync
// (G-12). Mounted as a standalone statement (not folded into the typed
// `apiRoutes` chain above) so the accumulated Hono RPC type stays within the
// TS serializer limit (TS7056) — the route is registered at runtime all the
// same. The web app calls it via the typed `apiFetch` client, not `hc<ApiRoutes>`.
apiRoutes.route('/assignments', assignmentRoutes);

// Payments — monthly entries, status workflow, defer/reserve, guards (epic
// payroll-b7w / F-16..F-18, F-21). Curator-scoped (G-01). Mounted standalone
// (like /assignments) to keep the accumulated Hono RPC type within the TS
// serializer limit; the web app calls it via the typed `apiFetch` client.
apiRoutes.route('/payments', paymentsRoutes);

// Timesheet grid (F-22) + syncToPayments (F-23) — epic payroll-9f5. Rooted on
// the client (/clients/:id/timesheet). Shared module (G-01): curator+fd read,
// no per-curator scoping. Mounted standalone (like /assignments and /payments)
// to keep the accumulated Hono RPC type within the TS serializer limit. The
// `:id` position-1 param name matches the `/clients` mount so RegExpRouter does
// not throw UnsupportedPathError (which would shadow the /auth/** wildcard).
apiRoutes.route('/clients/:id/timesheet', timesheetRoutes);

// Reimbursements — curator CRUD + state machine (F-24), FD approve/reject/
// return/pay + charge_target (F-25), project-tab read model (F-26). Epic
// payroll-9kq. Curator-scoped reads (G-01); the project tab is UNSCOPED
// (shared module). Mounted standalone (like /assignments, /payments,
// /clients/:id/timesheet) to keep the accumulated Hono RPC type within the TS
// serializer limit (TS7056); the web app calls it via the typed `apiFetch`
// client. The `:id` position-1 param name matches the other param mounts so
// RegExpRouter does not throw UnsupportedPathError (which would shadow
// /auth/**). Mounted AFTER /auth like the other param routes.
apiRoutes.route('/reimbursements', reimbursementRoutes);
// Project-tab read model (F-26). Mounted at a DISTINCT top-level prefix rather
// than nested under /reimbursements: a `/reimbursements/project/:projectId`
// path sits a literal `project` segment next to /reimbursements/:id (param vs
// static at the same depth), which makes Hono's RegExpRouter fall back to the
// linear router and silently shadow the /auth/** wildcard (auth → 404). Same
// separate-mount workaround as /cbr-currencies vs /rates/:month. Final path:
// /api/v1/reimbursement-projects/:projectId.
apiRoutes.route('/reimbursement-projects', reimbursementProjectRoutes);

// Closing-docs + declarative EDO — doc_tasks list/curator-write/form-docs
// (F-27 payroll-icw) + sign-edo (F-28 payroll-58y). Curator own-scoped reads/
// writes (G-01); DocRole/FD audit-read all; form-docs/sign-edo are DocRole-only.
// Mounted standalone (like /assignments, /payments, /reimbursements) to keep the
// accumulated Hono RPC type within the TS serializer limit (TS7056); the web app
// calls it via the typed `apiFetch` client. The `:id` position-1 param name
// matches the other param mounts so RegExpRouter does not throw
// UnsupportedPathError (which would shadow /auth/**). Mounted AFTER /auth.
apiRoutes.route('/doc-tasks', docTaskRoutes);

app.use('/assets/*', serveStatic({ root: '/app/_static' }));
app.get('/', serveStatic({ path: '/app/_static/index.html' }));
app.get('*', async (c) => c.html(await Bun.file('/app/_static/index.html').text()));

export default app;
export type ApiRoutes = typeof apiRoutes;

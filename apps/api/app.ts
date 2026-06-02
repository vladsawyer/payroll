import { Hono } from 'hono';
import { serveStatic } from 'hono/bun';
import { logger } from 'hono/logger';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { auth } from './lib/auth';
import { ServiceError } from './lib/errors';
import { requireRole } from './lib/rbac';
import { authRoutes } from './routes/auth';
import { healthRoutes } from './routes/health';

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

const apiRoutes = app
  .basePath('/api/v1')
  .route('/health', healthRoutes)
  .route('/auth', authRoutes)
  // Smoke route proving the requireRole guard is wired end-to-end (200/401/403).
  // Downstream epics attach real role lists per the §2.1 matrix.
  .get('/_smoke', requireRole('fd'), (c) => c.json({ ok: true }));

app.use('/assets/*', serveStatic({ root: '/app/_static' }));
app.get('/', serveStatic({ path: '/app/_static/index.html' }));
app.get('*', async (c) => c.html(await Bun.file('/app/_static/index.html').text()));

export default app;
export type ApiRoutes = typeof apiRoutes;

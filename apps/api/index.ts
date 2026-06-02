import app from './app';
import type { AuthType } from './lib/auth';
import { logError } from './lib/log-error';
import { startWorker } from './worker';

declare module 'hono' {
  interface ContextVariableMap {
    user?: AuthType['user'];
    session?: AuthType['session'];
  }
}

const port = Number(process.env.PORT ?? 3000);

const server = Bun.serve({
  fetch: app.fetch,
  port: port,
  hostname: '0.0.0.0',
});

console.log(`Server running at http://${server.hostname}:${server.port}/`);

// Start the in-process background worker AFTER the HTTP server boots (payroll-e9r).
// Behind WORKER_ENABLED (default true; false in tests/CI). A worker boot crash
// must NOT take down the HTTP server, so wrap it. Under `--hot` dev reload, clear
// the prior run's timers via the HMR dispose hook to avoid duplicate timers.
let workerHandles: { stop: () => void } | undefined;
try {
  workerHandles = startWorker();
} catch (err) {
  logError(err, { boot: 'startWorker' });
}

// biome-ignore lint/suspicious/noExplicitAny: import.meta.hot is a dev-only HMR API not in the bun types.
const hot = (import.meta as any).hot;
if (hot) {
  hot.dispose(() => workerHandles?.stop());
}

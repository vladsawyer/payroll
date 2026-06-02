import { env } from '@payrollinc/config';
import { logError } from '../lib/log-error';
import { sweepIdempotencyKeys as defaultSweepIdempotency } from './jobs/cleanup-idempotency';
import { runEmailWorker as defaultRunEmailWorker } from './jobs/email-worker';
import { runFetchCbrJob as defaultRunFetchCbrJob } from './jobs/fetch-cbr';
import { computeNextFire } from './scheduler';

/**
 * In-process background worker (payroll-e9r).
 *
 * PROCESS MODEL: runs in the SAME Bun process as the API, started from
 * `apps/api/index.ts` after `Bun.serve` boots. Rationale: single-process Bun, no
 * orchestrator (no Redis/Celery), lowest blast radius. This module is
 * side-effect-free on import except for `startWorker()`, so it could be hoisted
 * into a standalone `bun worker.ts` later without changes.
 *
 * Scheduling is dependency-free: ONE `setTimeout` for the 06:00-MSK daily CBR
 * job (re-armed after each fire via `computeNextFire`, DST-safe) plus two
 * `setInterval`s — an hourly idempotency sweep (G-15) and the email poll (G-16).
 * Guarded by `WORKER_ENABLED` (default true) so tests/CI disable all timers.
 *
 * Every job runs inside try/catch (per-job isolation) so a job crash NEVER takes
 * down the HTTP server or stops the other timers. Timers + jobs + clock are
 * injectable for deterministic tests.
 */

const HOURLY_MS = 3600 * 1000;
const EMAIL_POLL_MS = 60 * 1000; // poll the email queue once a minute

type TimerApi = {
  setTimeout: typeof setTimeout;
  setInterval: typeof setInterval;
  clearTimeout: typeof clearTimeout;
  clearInterval: typeof clearInterval;
};

type JobApi = {
  runFetchCbrJob: (opts?: { now?: Date }) => Promise<void>;
  sweepIdempotencyKeys: (now?: Date) => Promise<number>;
  runEmailWorker: (now?: Date) => Promise<void>;
};

export type StartWorkerOptions = {
  /** Defaults to env.WORKER_ENABLED. */
  enabled?: boolean;
  /** Injectable timers (defaults to global). */
  timers?: TimerApi;
  /** Injectable jobs (defaults to the real jobs). */
  jobs?: JobApi;
  /** Injectable clock (defaults to wall now); drives the next-fire computation. */
  now?: Date;
};

const defaultTimers: TimerApi = { setTimeout, setInterval, clearTimeout, clearInterval };
const defaultJobs: JobApi = {
  runFetchCbrJob: defaultRunFetchCbrJob,
  sweepIdempotencyKeys: defaultSweepIdempotency,
  runEmailWorker: defaultRunEmailWorker,
};

/** Run a job with per-job isolation — a throw is logged, never propagated. */
async function safe(name: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    logError(err, { worker: name });
  }
}

/** Handles to clear on shutdown / hot-reload dispose. */
export type WorkerHandles = {
  stop: () => void;
};

export function startWorker(opts: StartWorkerOptions = {}): WorkerHandles {
  const enabled = opts.enabled ?? env.WORKER_ENABLED;
  const timers = opts.timers ?? defaultTimers;
  const jobs = opts.jobs ?? defaultJobs;

  if (!enabled) {
    return { stop: () => {} };
  }

  let cbrTimer: ReturnType<typeof setTimeout> | undefined;
  let sweepTimer: ReturnType<typeof setInterval> | undefined;
  let emailTimer: ReturnType<typeof setInterval> | undefined;

  // 06:00-MSK daily CBR job: arm, run on fire, then re-arm for the next day.
  const armCbr = (from: Date) => {
    const ms = Math.max(0, computeNextFire(from).getTime() - from.getTime());
    cbrTimer = timers.setTimeout(() => {
      void (async () => {
        await safe('fetch-cbr', () => jobs.runFetchCbrJob());
        armCbr(new Date()); // re-arm for the next 06:00 MSK.
      })();
    }, ms);
  };
  armCbr(opts.now ?? new Date());

  // Hourly idempotency sweep (G-15).
  sweepTimer = timers.setInterval(() => {
    void safe('cleanup-idempotency', () => jobs.sweepIdempotencyKeys());
  }, HOURLY_MS);

  // Email/notification poll (G-16) — drains pending/failed + purges old.
  emailTimer = timers.setInterval(() => {
    void safe('email-worker', () => jobs.runEmailWorker());
  }, EMAIL_POLL_MS);

  return {
    stop: () => {
      if (cbrTimer) timers.clearTimeout(cbrTimer);
      if (sweepTimer) timers.clearInterval(sweepTimer);
      if (emailTimer) timers.clearInterval(emailTimer);
    },
  };
}

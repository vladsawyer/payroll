import { describe, expect, test } from 'bun:test';
import { startWorker } from './index';

/**
 * Worker entrypoint wiring (payroll-e9r Test list H). Timers are injected so
 * arming/re-arming is observable WITHOUT real delays, and `enabled` is injected
 * so the test never depends on the env flag. A job crash is isolated per-job and
 * never propagates out of startWorker (the HTTP server stays up).
 */

type TimerCall = { ms: number; cb: () => void };

function harness() {
  const timeouts: TimerCall[] = [];
  const intervals: TimerCall[] = [];
  return {
    timeouts,
    intervals,
    setTimeout: ((cb: () => void, ms: number) => {
      timeouts.push({ ms, cb });
      return timeouts.length as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout,
    setInterval: ((cb: () => void, ms: number) => {
      intervals.push({ ms, cb });
      return intervals.length as unknown as ReturnType<typeof setInterval>;
    }) as typeof setInterval,
    clearTimeout: (() => {}) as typeof clearTimeout,
    clearInterval: (() => {}) as typeof clearInterval,
  };
}

const noopJobs = {
  runFetchCbrJob: async () => {},
  sweepIdempotencyKeys: async () => 0,
  runEmailWorker: async () => {},
};

describe('startWorker (H)', () => {
  test('H39: disabled → arms NO timers', () => {
    const h = harness();
    startWorker({ enabled: false, timers: h, jobs: noopJobs, now: new Date() });
    expect(h.timeouts.length).toBe(0);
    expect(h.intervals.length).toBe(0);
  });

  test('H40: enabled → one setTimeout (CBR) + two setIntervals (sweep, email)', () => {
    const h = harness();
    startWorker({
      enabled: true,
      timers: h,
      jobs: noopJobs,
      now: new Date('2026-06-02T02:00:00Z'),
    });
    expect(h.timeouts.length).toBe(1);
    expect(h.intervals.length).toBe(2);
    // CBR fires later today (positive ms, < 24h).
    expect(h.timeouts[0].ms).toBeGreaterThan(0);
    expect(h.timeouts[0].ms).toBeLessThan(24 * 3600 * 1000);
    // Hourly sweep + email poll intervals.
    const intervalMs = h.intervals.map((i) => i.ms).sort((a, b) => a - b);
    expect(intervalMs[1]).toBe(3600 * 1000); // hourly sweep
  });

  test('H41: CBR timer re-arms after firing', async () => {
    const h = harness();
    startWorker({
      enabled: true,
      timers: h,
      jobs: noopJobs,
      now: new Date('2026-06-02T02:00:00Z'),
    });
    expect(h.timeouts.length).toBe(1);
    // Fire the CBR timer; it should run the job then arm the NEXT day's timer.
    await h.timeouts[0].cb();
    // allow the re-arm microtask to settle
    await new Promise((r) => setTimeout(r, 0));
    expect(h.timeouts.length).toBe(2);
  });

  test('H42: a crashing job is isolated; startWorker does not throw', async () => {
    const h = harness();
    const crashing = {
      runFetchCbrJob: async () => {
        throw new Error('cbr boom');
      },
      sweepIdempotencyKeys: async () => {
        throw new Error('sweep boom');
      },
      runEmailWorker: async () => {
        throw new Error('email boom');
      },
    };
    // startWorker itself must not throw.
    startWorker({
      enabled: true,
      timers: h,
      jobs: crashing,
      now: new Date('2026-06-02T02:00:00Z'),
    });
    // Firing each armed callback must also not throw out.
    await h.timeouts[0].cb();
    await h.intervals[0].cb();
    await h.intervals[1].cb();
    expect(true).toBe(true);
  });
});

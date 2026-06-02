/**
 * Dependency-free scheduler for the worker (payroll-e9r). The only cron is
 * "06:00 Europe/Moscow daily", computed DST-safely via `Intl.DateTimeFormat`
 * (NOT a hardcoded server-local offset) so the worker fires at the correct
 * instant regardless of the host TZ. Moscow is permanent UTC+3 today, but the
 * tz math is offset-derived so a future DST change would be honoured.
 *
 * `computeNextFire(now)` returns the next STRICTLY-FUTURE 06:00 Moscow instant.
 */

const TZ = 'Europe/Moscow';
const FIRE_HOUR = 6;

/** Moscow's UTC offset (minutes) at a given instant, via Intl (DST-aware). */
function tzOffsetMinutes(at: Date): number {
  // Format the instant in the target TZ and in UTC, then diff the wall clocks.
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(dtf.formatToParts(at).map((p) => [p.type, p.value]));
  // Wall-clock in Moscow as if it were UTC, minus the real UTC instant → offset.
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour === '24' ? '0' : parts.hour),
    Number(parts.minute),
    Number(parts.second)
  );
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** The UTC instant of 06:00 Moscow on the Moscow calendar day of `dayAnchor`. */
function fireInstantForMoscowDay(dayAnchor: Date): Date {
  const offset = tzOffsetMinutes(dayAnchor);
  // Moscow calendar Y/M/D for the anchor.
  const dtf = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = Object.fromEntries(dtf.formatToParts(dayAnchor).map((p) => [p.type, p.value]));
  // 06:00 Moscow wall-clock as a UTC instant = wall-clock minus offset.
  const wallAsUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    FIRE_HOUR,
    0,
    0
  );
  return new Date(wallAsUtc - offset * 60000);
}

/** Next strictly-future 06:00 Europe/Moscow instant after `now`. */
export function computeNextFire(now: Date): Date {
  const today = fireInstantForMoscowDay(now);
  if (today.getTime() > now.getTime()) {
    return today;
  }
  // Roll to the next Moscow day: anchor 24h ahead, recompute (handles month/year wrap).
  const tomorrowAnchor = new Date(now.getTime() + 24 * 3600 * 1000);
  return fireInstantForMoscowDay(tomorrowAnchor);
}

/** Milliseconds until the next 06:00 MSK fire (always > 0). */
export function msUntilNextFire(now: Date): number {
  return computeNextFire(now).getTime() - now.getTime();
}

import { SQL } from 'bun';

/** A live Postgres handle, or null when DATABASE_URL is unset (integration tests skip). */
export const DB_URL = process.env.DATABASE_URL;
export const hasDb = !!DB_URL;

export function makeDb(): SQL {
  if (!DB_URL) throw new Error('DATABASE_URL not set');
  return new SQL(DB_URL);
}

export const uid = () => crypto.randomUUID();

/**
 * A unique `YYYY-MM-01` month-key, distinct per call and across test re-runs
 * against a persisted DB. Used where a UNIQUE(month) / natural PK on month
 * would otherwise collide with rows left by a previous run.
 */
let monthCounter = 0;
export function uniqueMonth(): string {
  // Spread across a wide future range so concurrent files don't collide.
  const base = 2100 + Math.floor(Math.random() * 800);
  const year = base + monthCounter;
  monthCounter += 1;
  const mm = String(1 + (monthCounter % 12)).padStart(2, '0');
  return `${year}-${mm}-01`;
}

/**
 * Returns the Postgres SQLSTATE (e.g. '23505') of a thrown error.
 * Bun's `SQL` puts the generic 'ERR_POSTGRES_SERVER_ERROR' on `.code` and the
 * real 5-char SQLSTATE on `.errno`; node-pg puts it on `.code`. Prefer the
 * 5-char SQLSTATE form.
 */
// biome-ignore lint/suspicious/noExplicitAny: error shape varies by driver
export function pgCode(err: any): string | undefined {
  const isSqlState = (v: unknown) => typeof v === 'string' && /^[0-9A-Z]{5}$/.test(v);
  for (const v of [err?.errno, err?.code, err?.cause?.code]) {
    if (isSqlState(v)) return v;
  }
  return err?.code ?? err?.errno ?? err?.cause?.code;
}

/** Run `fn`, return the SQLSTATE of the error it throws (or '' if it did not throw). */
export async function sqlStateOf(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return '';
  } catch (e) {
    return pgCode(e) ?? `unknown:${String(e)}`;
  }
}

/** Insert a minimal user row; returns its id. */
export async function seedUser(db: SQL, role = 'curator'): Promise<string> {
  const id = uid();
  await db`INSERT INTO "user" (id, name, email, email_verified, role, created_at, updated_at)
           VALUES (${id}, 'Test', ${`${id}@ex.com`}, false, ${role}, now(), now())`;
  return id;
}

export async function seedClient(db: SQL, curatorId: string): Promise<string> {
  const id = uid();
  await db`INSERT INTO clients (id, name, curator_user_id, created_at, updated_at)
           VALUES (${id}, 'Client', ${curatorId}, now(), now())`;
  return id;
}

export async function seedProject(db: SQL, clientId: string, curatorId: string): Promise<string> {
  const id = uid();
  await db`INSERT INTO projects (id, client_id, curator_user_id, name, created_at, updated_at)
           VALUES (${id}, ${clientId}, ${curatorId}, 'Proj', now(), now())`;
  return id;
}

export async function seedDeveloper(db: SQL, name = 'Dev Person'): Promise<string> {
  const id = uid();
  await db`INSERT INTO developers (id, name, created_at, updated_at)
           VALUES (${id}, ${name}, now(), now())`;
  return id;
}

export async function seedPerformer(db: SQL): Promise<string> {
  const id = uid();
  await db`INSERT INTO performers (id, edo_enabled, version, created_at, updated_at)
           VALUES (${id}, false, 1, now(), now())`;
  return id;
}

export async function seedContractor(db: SQL, jurisdiction = 'RU'): Promise<string> {
  const id = uid();
  if (jurisdiction === 'RU') {
    await db`INSERT INTO contractors (id, jurisdiction, company_name, created_at, updated_at)
             VALUES (${id}, 'RU', 'OOO Co', now(), now())`;
  } else {
    await db`INSERT INTO contractors (id, jurisdiction, us_company_name, created_at, updated_at)
             VALUES (${id}, 'US', 'US Co', now(), now())`;
  }
  return id;
}

export async function seedAssignment(
  db: SQL,
  projectId: string,
  devId: string,
  role = 'Dev'
): Promise<string> {
  const id = uid();
  await db`INSERT INTO assignments
             (id, project_id, dev_id, role, rate_type, rate, rate_currency, payout_currency, created_at, updated_at)
           VALUES (${id}, ${projectId}, ${devId}, ${role}, 'monthly', '100.0000', 'RUB', 'RUB', now(), now())`;
  return id;
}

export async function seedTeamMember(
  db: SQL,
  projectId: string,
  devId: string,
  curatorId: string
): Promise<string> {
  const id = uid();
  await db`INSERT INTO project_team_members
             (id, project_id, dev_id, curator_user_id, start_date, active, rate, rate_type, rate_currency, rate_effective_from, version, created_at, updated_at)
           VALUES (${id}, ${projectId}, ${devId}, ${curatorId}, '2026-06-01', true, '100.0000', 'monthly', 'RUB', '2026-06-01', 1, now(), now())`;
  return id;
}

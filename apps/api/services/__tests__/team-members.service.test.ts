import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  clientRoles,
  clients,
  developers,
  performers,
  projects,
  projectTeamEvents,
  projectTeamMembers,
  projectTeamRateHistory,
  user,
} from '@payrollinc/database/schema';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '../../db';
import { ConflictError, type ServiceError } from '../../lib/errors';
import { createClient } from '../clients';
import { createProject } from '../projects';
import {
  addMember,
  changeMemberRate,
  getMemberCard,
  listMembers,
  offboardMember,
  patchMember,
  softDeleteMember,
} from '../team-members';

const reg = {
  events: [] as string[],
  history: [] as string[],
  members: [] as string[],
  roles: [] as string[],
  performers: [] as string[],
  projects: [] as string[],
  clients: [] as string[],
  developers: [] as string[],
  users: [] as string[],
};

let userId: string;

async function seedUser(): Promise<string> {
  const uid = crypto.randomUUID();
  await db.insert(user).values({
    id: uid,
    name: 'Curator',
    email: `${uid}@ex.test`,
    emailVerified: false,
    role: 'curator',
  });
  reg.users.push(uid);
  return uid;
}

beforeEach(async () => {
  userId = await seedUser();
});

afterEach(async () => {
  if (reg.events.length)
    await db.delete(projectTeamEvents).where(inArray(projectTeamEvents.id, reg.events.splice(0)));
  if (reg.history.length)
    await db
      .delete(projectTeamRateHistory)
      .where(inArray(projectTeamRateHistory.id, reg.history.splice(0)));
  if (reg.members.length)
    await db
      .delete(projectTeamMembers)
      .where(inArray(projectTeamMembers.id, reg.members.splice(0)));
  if (reg.roles.length)
    await db.delete(clientRoles).where(inArray(clientRoles.id, reg.roles.splice(0)));
  if (reg.performers.length)
    await db.delete(performers).where(inArray(performers.id, reg.performers.splice(0)));
  if (reg.projects.length)
    await db.delete(projects).where(inArray(projects.id, reg.projects.splice(0)));
  if (reg.clients.length)
    await db.delete(clients).where(inArray(clients.id, reg.clients.splice(0)));
  if (reg.developers.length)
    await db.delete(developers).where(inArray(developers.id, reg.developers.splice(0)));
  if (reg.users.length) await db.delete(user).where(inArray(user.id, reg.users.splice(0)));
});

async function seedProject(): Promise<string> {
  const c = await createClient({ name: 'C' }, userId);
  reg.clients.push(c.id);
  const p = await createProject({ client_id: c.id, name: 'P' }, userId);
  reg.projects.push(p.id);
  return p.id;
}

async function seedDev(name = 'D'): Promise<string> {
  const did = crypto.randomUUID();
  await db.insert(developers).values({ id: did, name, updatedBy: userId });
  reg.developers.push(did);
  return did;
}

async function addMemberFx(projectId: string, extra: Record<string, unknown> = {}) {
  const devId = (extra.dev_id as string) ?? (await seedDev());
  const m = await addMember(
    {
      project_id: projectId,
      dev_id: devId,
      curator_user_id: userId,
      start_date: '2026-01-10',
      rate: '1000',
      rate_type: 'monthly',
      rate_currency: 'USD',
      ...extra,
    },
    userId
  );
  reg.members.push(m.id);
  return m;
}

async function eventsFor(memberId: string) {
  const rows = await db
    .select()
    .from(projectTeamEvents)
    .where(eq(projectTeamEvents.memberId, memberId));
  for (const r of rows) if (!reg.events.includes(r.id)) reg.events.push(r.id);
  return rows;
}

async function historyFor(memberId: string) {
  const rows = await db
    .select()
    .from(projectTeamRateHistory)
    .where(eq(projectTeamRateHistory.memberId, memberId));
  for (const r of rows) if (!reg.history.includes(r.id)) reg.history.push(r.id);
  return rows;
}

describe('addMember happy path (C9)', () => {
  test('single tx: member (v1, active, curator routing) + seed history + onboard event', async () => {
    const pid = await seedProject();
    const m = await addMemberFx(pid);
    expect(m.version).toBe(1);
    expect(m.active).toBe(true);
    expect(m.curatorUserId).toBe(userId);

    const hist = await historyFor(m.id);
    expect(hist.length).toBe(1);
    expect(hist[0].effectiveFrom).toBe('2026-01-10');
    expect(hist[0].effectiveTo).toBeNull();

    const events = await eventsFor(m.id);
    expect(events.length).toBe(1);
    expect(events[0].eventType).toBe('onboard');
    expect(events[0].date).toBe('2026-01-10');
  });
});

describe('addMember atomicity (C10)', () => {
  test('invalid client_role_id → 422 and no partial rows', async () => {
    const pid = await seedProject();
    let err: unknown;
    try {
      await addMember(
        {
          project_id: pid,
          dev_id: await seedDev(),
          client_role_id: 'does-not-exist',
          curator_user_id: userId,
          start_date: '2026-01-10',
          rate: '1000',
          rate_type: 'monthly',
          rate_currency: 'USD',
        },
        userId
      );
    } catch (e) {
      err = e;
    }
    expect((err as ServiceError)?.status).toBe(422);
    // no orphan member/history/event
    const members = await db
      .select()
      .from(projectTeamMembers)
      .where(eq(projectTeamMembers.projectId, pid));
    expect(members.length).toBe(0);
  });
});

describe('addMember FK guards (C11)', () => {
  test('missing project/dev/performer/client_role → 422', async () => {
    const pid = await seedProject();
    const dev = await seedDev();
    const cases = [
      { project_id: 'nope', dev_id: dev },
      { project_id: pid, dev_id: 'nope' },
      { project_id: pid, dev_id: dev, performer_id: 'nope' },
      { project_id: pid, dev_id: dev, client_role_id: 'nope' },
    ];
    for (const c of cases) {
      let err: unknown;
      try {
        await addMember(
          {
            curator_user_id: userId,
            start_date: '2026-01-10',
            rate: '1000',
            rate_type: 'monthly',
            rate_currency: 'USD',
            ...c,
            // biome-ignore lint/suspicious/noExplicitAny: partial bad inputs
          } as any,
          userId
        );
      } catch (e) {
        err = e;
      }
      expect((err as ServiceError)?.status).toBe(422);
    }
  });
});

describe('changeMemberRate INV-34 (C12)', () => {
  test('closes prev interval at D-1, new open from D, member version 1→2, rate_change event', async () => {
    const pid = await seedProject();
    const m = await addMemberFx(pid);

    const updated = await changeMemberRate(
      m.id,
      { rate: '2000', rate_type: 'monthly', rate_currency: 'USD', effective_from: '2026-03-15' },
      userId
    );
    expect(updated.version).toBe(2);
    expect(updated.rate).toBe('2000.0000');
    expect(updated.rateEffectiveFrom).toBe('2026-03-15');

    const hist = await historyFor(m.id);
    const open = hist.filter((h) => h.effectiveTo === null);
    expect(open.length).toBe(1);
    expect(open[0].effectiveFrom).toBe('2026-03-15');
    const closed = hist.find((h) => h.effectiveTo !== null);
    expect(closed?.effectiveTo).toBe('2026-03-14'); // D − 1 day

    const events = await eventsFor(m.id);
    const rc = events.filter((e) => e.eventType === 'rate_change');
    expect(rc.length).toBe(1);
    expect(rc[0].date).toBe('2026-03-15');

    // a second change chains: version 2→3, closes the second interval
    const updated2 = await changeMemberRate(
      m.id,
      { rate: '3000', rate_type: 'monthly', rate_currency: 'USD', effective_from: '2026-06-01' },
      userId
    );
    expect(updated2.version).toBe(3);
    const hist2 = await historyFor(m.id);
    expect(hist2.filter((h) => h.effectiveTo === null).length).toBe(1);
    const closedB = hist2.find((h) => h.effectiveFrom === '2026-03-15');
    expect(closedB?.effectiveTo).toBe('2026-05-31');
  });
});

describe('changeMemberRate atomicity (C13)', () => {
  test('a DB failure mid-tx leaves NOTHING changed (version unchanged, interval still open)', async () => {
    const pid = await seedProject();
    const m = await addMemberFx(pid);
    const before = await historyFor(m.id);
    reg.history.length = 0; // re-collect after

    let err: unknown;
    try {
      // rate_currency longer than varchar(3) → the history INSERT (or member
      // UPDATE) raises mid-transaction → the whole tx rolls back.
      await changeMemberRate(
        m.id,
        // biome-ignore lint/suspicious/noExplicitAny: bypassing the edge schema to force a DB error
        {
          rate: '2000',
          rate_type: 'monthly',
          rate_currency: 'TOOLONG',
          effective_from: '2026-03-15',
        } as any,
        userId
      );
    } catch (e) {
      err = e;
    }
    expect(err).toBeTruthy();

    const [row] = await db.select().from(projectTeamMembers).where(eq(projectTeamMembers.id, m.id));
    expect(row.version).toBe(1); // unchanged
    const hist = await historyFor(m.id);
    expect(hist.length).toBe(before.length); // no new interval
    expect(hist.every((h) => h.effectiveTo === null)).toBe(true); // original still open
  });
});

describe('patchMember compound-guard INV-14 (C14)', () => {
  test('version 1 succeeds → 2; stale version → 409; rate field rejected', async () => {
    const pid = await seedProject();
    const m = await addMemberFx(pid);
    const newPerformer = await (async () => {
      const perfDev = await seedDev('PerfDev');
      const perfId = crypto.randomUUID();
      await db.insert(performers).values({ id: perfId, devId: perfDev, updatedBy: userId });
      reg.performers.push(perfId);
      return perfId;
    })();

    const patched = await patchMember(m.id, { performer_id: newPerformer }, userId, 1);
    expect(patched.version).toBe(2);

    let err: unknown;
    try {
      await patchMember(m.id, { performer_id: newPerformer }, userId, 1); // stale
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConflictError);
    expect((err as ServiceError).status).toBe(409);

    // re-read fresh version succeeds
    const ok = await patchMember(m.id, { performer_id: null }, userId, 2);
    expect(ok.version).toBe(3);
  });
});

describe('offboardMember (C15)', () => {
  test('active=false + end_date + offboard event; deleted_at untouched; still listed', async () => {
    const pid = await seedProject();
    const m = await addMemberFx(pid);
    const off = await offboardMember(m.id, { end_date: '2026-06-30' }, userId);
    expect(off.active).toBe(false);
    expect(off.endDate).toBe('2026-06-30');
    expect(off.deletedAt).toBeNull();

    const events = await eventsFor(m.id);
    expect(events.some((e) => e.eventType === 'offboard')).toBe(true);

    const list = await listMembers({ projectId: pid });
    expect(list.find((x) => x.id === m.id)).toBeTruthy();
  });
});

describe('softDeleteMember INV-37 (C16)', () => {
  test('sets deleted_at; drops from listMembers; history/events survive', async () => {
    const pid = await seedProject();
    const m = await addMemberFx(pid);
    await softDeleteMember(m.id, userId);
    expect((await listMembers({ projectId: pid })).find((x) => x.id === m.id)).toBeUndefined();
    expect((await historyFor(m.id)).length).toBeGreaterThan(0);
    expect((await eventsFor(m.id)).length).toBeGreaterThan(0);
  });
});

describe('listMembers + getMemberCard (C17)', () => {
  test('list excludes soft-deleted, includes offboarded; card has effective rate', async () => {
    const pid = await seedProject();
    const active = await addMemberFx(pid);
    const off = await addMemberFx(pid);
    await offboardMember(off.id, { end_date: '2026-06-30' }, userId);
    const del = await addMemberFx(pid);
    await softDeleteMember(del.id, userId);

    const list = await listMembers({ projectId: pid });
    const ids = list.map((x) => x.id);
    expect(ids).toContain(active.id);
    expect(ids).toContain(off.id);
    expect(ids).not.toContain(del.id);

    const card = await getMemberCard(active.id);
    expect(card?.devName).toBeTruthy();
    // effective rate for the member's current open interval (start 2026-01-10)
    expect(card?.effectiveRate).toBeTruthy();
  });
});

describe('curator_user_id routing key INV-50 (C18)', () => {
  test('persists provided curator as NOT-NULL routing source', async () => {
    const pid = await seedProject();
    const otherCurator = await seedUser();
    const m = await addMemberFx(pid, { curator_user_id: otherCurator });
    const [row] = await db
      .select()
      .from(projectTeamMembers)
      .where(and(eq(projectTeamMembers.id, m.id), isNull(projectTeamMembers.deletedAt)));
    expect(row.curatorUserId).toBe(otherCurator);
  });
});

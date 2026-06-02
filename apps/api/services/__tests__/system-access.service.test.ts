import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  clients,
  developers,
  projects,
  projectTeamEvents,
  projectTeamMembers,
  projectTeamRateHistory,
  projectTeamSystemAccess,
  user,
} from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { ServiceError } from '../../lib/errors';
import { createClient } from '../clients';
import { createProject } from '../projects';
import { duplicateAccessMessage, grantAccess, listAccess, revokeAccess } from '../system-access';
import { addMember } from '../team-members';

const reg = {
  access: [] as string[],
  events: [] as string[],
  history: [] as string[],
  members: [] as string[],
  projects: [] as string[],
  clients: [] as string[],
  developers: [] as string[],
  users: [] as string[],
};

let userId: string;
let memberId: string;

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
  const c = await createClient({ name: 'C' }, userId);
  reg.clients.push(c.id);
  const p = await createProject({ client_id: c.id, name: 'P' }, userId);
  reg.projects.push(p.id);
  const did = crypto.randomUUID();
  await db.insert(developers).values({ id: did, name: 'D', updatedBy: userId });
  reg.developers.push(did);
  const m = await addMember(
    {
      project_id: p.id,
      dev_id: did,
      curator_user_id: userId,
      start_date: '2026-01-10',
      rate: '1000',
      rate_type: 'monthly',
      rate_currency: 'USD',
    },
    userId
  );
  memberId = m.id;
  reg.members.push(m.id);
});

afterEach(async () => {
  if (reg.access.length)
    await db
      .delete(projectTeamSystemAccess)
      .where(inArray(projectTeamSystemAccess.id, reg.access.splice(0)));
  await db
    .delete(projectTeamSystemAccess)
    .where(inArray(projectTeamSystemAccess.memberId, reg.members));
  await db.delete(projectTeamEvents).where(inArray(projectTeamEvents.memberId, reg.members));
  await db
    .delete(projectTeamRateHistory)
    .where(inArray(projectTeamRateHistory.memberId, reg.members));
  if (reg.members.length)
    await db
      .delete(projectTeamMembers)
      .where(inArray(projectTeamMembers.id, reg.members.splice(0)));
  if (reg.projects.length)
    await db.delete(projects).where(inArray(projects.id, reg.projects.splice(0)));
  if (reg.clients.length)
    await db.delete(clients).where(inArray(clients.id, reg.clients.splice(0)));
  if (reg.developers.length)
    await db.delete(developers).where(inArray(developers.id, reg.developers.splice(0)));
  if (reg.users.length) await db.delete(user).where(inArray(user.id, reg.users.splice(0)));
});

async function eventsFor(mid: string) {
  return db.select().from(projectTeamEvents).where(eq(projectTeamEvents.memberId, mid));
}

describe('grantAccess (C6)', () => {
  test('inserts an access row + an access event', async () => {
    const row = await grantAccess(memberId, { system: 'Jira', granted_date: '2026-02-01' }, userId);
    expect(row.system).toBe('Jira');
    expect(row.grantedDate).toBe('2026-02-01');
    expect(row.revokedDate).toBeNull();
    const events = (await eventsFor(memberId)).filter((e) => e.eventType === 'access');
    expect(events.length).toBe(1);
  });
});

describe('INV-8 duplicate active grant → 422 (C7)', () => {
  test('second active Jira → 422; only one active row; no second event', async () => {
    await grantAccess(memberId, { system: 'Jira' }, userId);
    let err: unknown;
    try {
      await grantAccess(memberId, { system: 'Jira' }, userId);
    } catch (e) {
      err = e;
    }
    expect((err as ServiceError)?.status).toBe(422);
    expect((err as Error).message).toBe(duplicateAccessMessage);

    const active = (await listAccess(memberId)).filter(
      (a) => a.system === 'Jira' && a.revokedDate === null
    );
    expect(active.length).toBe(1);
    const accessEvents = (await eventsFor(memberId)).filter((e) => e.eventType === 'access');
    expect(accessEvents.length).toBe(1); // dup did NOT write a second event
  });
});

describe('different systems coexist (C8)', () => {
  test('Jira + Claude both succeed', async () => {
    await grantAccess(memberId, { system: 'Jira' }, userId);
    const claude = await grantAccess(memberId, { system: 'Claude' }, userId);
    expect(claude.system).toBe('Claude');
    expect((await listAccess(memberId)).length).toBe(2);
  });
});

describe('revokeAccess + re-grant (C9/C10)', () => {
  test('revoke sets revoked_date + event; frees the slot; re-grant succeeds', async () => {
    const granted = await grantAccess(memberId, { system: 'Jira' }, userId);
    const revoked = await revokeAccess(memberId, 'Jira', { revoked_date: '2026-03-10' }, userId);
    expect(revoked.id).toBe(granted.id);
    expect(revoked.revokedDate).toBe('2026-03-10');

    const reGrant = await grantAccess(memberId, { system: 'Jira' }, userId);
    expect(reGrant.revokedDate).toBeNull();

    const all = await listAccess(memberId);
    const jira = all.filter((a) => a.system === 'Jira');
    expect(jira.length).toBe(2); // one revoked, one active
    expect(jira.filter((a) => a.revokedDate === null).length).toBe(1);

    const accessEvents = (await eventsFor(memberId)).filter((e) => e.eventType === 'access');
    expect(accessEvents.length).toBe(3); // grant + revoke + re-grant
  });
});

describe('revoke with no open grant (C11)', () => {
  test('clean domain error, no event written', async () => {
    let err: unknown;
    try {
      await revokeAccess(memberId, 'Zoom', {}, userId);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ServiceError);
    expect([404, 422]).toContain((err as ServiceError).status);
    const accessEvents = (await eventsFor(memberId)).filter((e) => e.eventType === 'access');
    expect(accessEvents.length).toBe(0);
  });
});

describe('listAccess ordering (C12)', () => {
  test('returns all rows active-first across a grant→revoke→re-grant cycle', async () => {
    await grantAccess(memberId, { system: 'Jira', granted_date: '2026-01-01' }, userId);
    await revokeAccess(memberId, 'Jira', { revoked_date: '2026-02-01' }, userId);
    await grantAccess(memberId, { system: 'Jira', granted_date: '2026-02-02' }, userId);
    const rows = await listAccess(memberId);
    expect(rows.length).toBe(2);
    // active first
    expect(rows[0].revokedDate).toBeNull();
  });
});

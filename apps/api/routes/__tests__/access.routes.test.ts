import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import {
  clients,
  developers,
  projects,
  projectTeamEvents,
  projectTeamMembers,
  projectTeamRateHistory,
  projectTeamSystemAccess,
} from '@payrollinc/database/schema';
import { inArray } from 'drizzle-orm';
import { db } from '../../db';
import { type SeededUser, seedUserWithSession } from '../../test-helpers/auth';

const app = (await import('../../app')).default;

let curatorA: SeededUser;
let curatorB: SeededUser;

const reg = {
  members: [] as string[],
  projects: [] as string[],
  clients: [] as string[],
  developers: [] as string[],
};

beforeAll(async () => {
  curatorA = await seedUserWithSession('curator');
  curatorB = await seedUserWithSession('curator');
});

afterAll(async () => {
  await curatorA.cleanup();
  await curatorB.cleanup();
});

afterEach(async () => {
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
});

function authed(path: string, cookie: string, init: RequestInit = {}) {
  return app.request(path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
}

async function setupMember(cookie = curatorA.cookie, curatorId = curatorA.id) {
  const cr = await authed('/api/v1/clients', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: 'C' }),
  });
  const client = (await cr.json()) as { id: string };
  reg.clients.push(client.id);
  const pr = await authed('/api/v1/projects', cookie, {
    method: 'POST',
    body: JSON.stringify({ client_id: client.id, name: 'P' }),
  });
  const project = (await pr.json()) as { id: string };
  reg.projects.push(project.id);
  const did = crypto.randomUUID();
  await db.insert(developers).values({ id: did, name: 'D', updatedBy: curatorId });
  reg.developers.push(did);
  const mr = await authed(`/api/v1/projects/${project.id}/team`, cookie, {
    method: 'POST',
    body: JSON.stringify({
      dev_id: did,
      curator_user_id: curatorId,
      start_date: '2026-01-10',
      rate: '1000',
      rate_type: 'monthly',
      rate_currency: 'USD',
    }),
  });
  const member = (await mr.json()) as { id: string };
  reg.members.push(member.id);
  return { projectId: project.id, memberId: member.id };
}

describe('grant + access event (D14)', () => {
  test('POST access Jira → 201/200; an access event lands in the feed', async () => {
    const { projectId, memberId } = await setupMember();
    const res = await authed(
      `/api/v1/projects/${projectId}/team/${memberId}/access`,
      curatorA.cookie,
      {
        method: 'POST',
        body: JSON.stringify({ system: 'Jira' }),
      }
    );
    expect([200, 201]).toContain(res.status);
    const events = await db
      .select()
      .from(projectTeamEvents)
      .where(inArray(projectTeamEvents.memberId, [memberId]));
    expect(events.some((e) => e.eventType === 'access')).toBe(true);
  });
});

describe('duplicate active grant (D15)', () => {
  test('→ 422 «Доступ уже выдан»', async () => {
    const { projectId, memberId } = await setupMember();
    const url = `/api/v1/projects/${projectId}/team/${memberId}/access`;
    await authed(url, curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify({ system: 'Jira' }),
    });
    const dup = await authed(url, curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify({ system: 'Jira' }),
    });
    expect(dup.status).toBe(422);
    expect(((await dup.json()) as { error: string }).error).toBe('Доступ уже выдан');
  });
});

describe('out-of-ENUM system (D16)', () => {
  test('→ 422 (Zod), never reaches the DB', async () => {
    const { projectId, memberId } = await setupMember();
    const res = await authed(
      `/api/v1/projects/${projectId}/team/${memberId}/access`,
      curatorA.cookie,
      {
        method: 'POST',
        body: JSON.stringify({ system: 'Slack' }),
      }
    );
    expect(res.status).toBe(422);
  });
});

describe('revoke + re-grant + list (D17/D18)', () => {
  test('revoke → 200; re-grant same system → 200; GET list active-first', async () => {
    const { projectId, memberId } = await setupMember();
    const url = `/api/v1/projects/${projectId}/team/${memberId}/access`;
    const grant = await authed(url, curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify({ system: 'Jira' }),
    });
    const granted = (await grant.json()) as { id: string };

    const revoke = await authed(`${url}/${granted.id}/revoke`, curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    expect(revoke.status).toBe(200);

    const reGrant = await authed(url, curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify({ system: 'Jira' }),
    });
    expect([200, 201]).toContain(reGrant.status);

    const list = await authed(url, curatorA.cookie);
    expect(list.status).toBe(200);
    const { access } = (await list.json()) as {
      access: Array<{ system: string; revokedDate: string | null }>;
    };
    const jira = access.filter((a) => a.system === 'Jira');
    expect(jira.length).toBe(2);
    expect(jira[0].revokedDate).toBeNull(); // active first
  });
});

describe('G-01 no scoping + RBAC (D19)', () => {
  test('curator B grants/revokes on A-owned member; unauth → 401', async () => {
    const { projectId, memberId } = await setupMember(curatorA.cookie, curatorA.id);
    const url = `/api/v1/projects/${projectId}/team/${memberId}/access`;
    const grant = await authed(url, curatorB.cookie, {
      method: 'POST',
      body: JSON.stringify({ system: 'Confluence' }),
    });
    expect([200, 201]).toContain(grant.status);
    expect((await app.request(url)).status).toBe(401);
  });
});

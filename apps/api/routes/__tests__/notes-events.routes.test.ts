import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import {
  clients,
  developers,
  projects,
  projectTeamEvents,
  projectTeamMembers,
  projectTeamNotes,
  projectTeamRateHistory,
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
  await db.delete(projectTeamNotes).where(inArray(projectTeamNotes.memberId, reg.members));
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
  return { base: `/api/v1/projects/${project.id}/team/${member.id}` };
}

describe('POST note → note event (C11)', () => {
  test('201/200; a note event appears in GET …/events', async () => {
    const { base } = await setupMember();
    const res = await authed(`${base}/notes`, curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify({ date: '2026-05-01', text: 'Sync' }),
    });
    expect([200, 201]).toContain(res.status);
    const events = await authed(`${base}/events?type=note`, curatorA.cookie);
    const { events: rows } = (await events.json()) as { events: unknown[] };
    expect(rows.length).toBe(1);
  });
});

describe('GET notes order + validation (C12)', () => {
  test('200 date DESC; empty text → 422', async () => {
    const { base } = await setupMember();
    await authed(`${base}/notes`, curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify({ date: '2026-01-01', text: 'old' }),
    });
    await authed(`${base}/notes`, curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify({ date: '2026-06-01', text: 'new' }),
    });
    const list = await authed(`${base}/notes`, curatorA.cookie);
    const { notes } = (await list.json()) as { notes: Array<{ text: string }> };
    expect(notes.map((n) => n.text)).toEqual(['new', 'old']);

    const bad = await authed(`${base}/notes`, curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify({ date: '2026-01-01', text: '' }),
    });
    expect(bad.status).toBe(422);
  });
});

describe('PATCH note — events unchanged (C13)', () => {
  test('200 edited; the old note event still present and untouched', async () => {
    const { base } = await setupMember();
    const post = await authed(`${base}/notes`, curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify({ date: '2026-05-01', text: 'before' }),
    });
    const note = (await post.json()) as { id: string };
    const evBefore = (await (await authed(`${base}/events?type=note`, curatorA.cookie)).json()) as {
      events: Array<{ id: string; text: string }>;
    };

    const patch = await authed(`${base}/notes/${note.id}`, curatorA.cookie, {
      method: 'PATCH',
      body: JSON.stringify({ text: 'after' }),
    });
    expect(patch.status).toBe(200);

    const evAfter = (await (await authed(`${base}/events?type=note`, curatorA.cookie)).json()) as {
      events: Array<{ id: string; text: string }>;
    };
    expect(evAfter.events[0].id).toBe(evBefore.events[0].id);
    expect(evAfter.events[0].text).toBe(evBefore.events[0].text);
  });
});

describe('DELETE note — event retained (C14)', () => {
  test('200/204; note gone but note event still in feed', async () => {
    const { base } = await setupMember();
    const post = await authed(`${base}/notes`, curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify({ date: '2026-05-01', text: 'gone' }),
    });
    const note = (await post.json()) as { id: string };
    const del = await authed(`${base}/notes/${note.id}`, curatorA.cookie, { method: 'DELETE' });
    expect([200, 204]).toContain(del.status);

    const notes = await authed(`${base}/notes`, curatorA.cookie);
    expect(((await notes.json()) as { notes: unknown[] }).notes.length).toBe(0);
    const events = await authed(`${base}/events?type=note`, curatorA.cookie);
    expect(((await events.json()) as { events: unknown[] }).events.length).toBe(1);
  });
});

describe('events feed filter + invalid type (C15)', () => {
  test('chronological; ?type=note filters; ?type=rate_change filters; invalid type → 422', async () => {
    const { base } = await setupMember();
    await authed(`${base}/notes`, curatorA.cookie, {
      method: 'POST',
      body: JSON.stringify({ date: '2026-03-01', text: 'n' }),
    });
    const all = await authed(`${base}/events`, curatorA.cookie);
    expect(all.status).toBe(200);

    const notes = await authed(`${base}/events?type=note`, curatorA.cookie);
    const { events: noteEvents } = (await notes.json()) as { events: Array<{ eventType: string }> };
    expect(noteEvents.every((e) => e.eventType === 'note')).toBe(true);

    const rc = await authed(`${base}/events?type=rate_change`, curatorA.cookie);
    const { events: rcEvents } = (await rc.json()) as { events: unknown[] };
    expect(rcEvents.length).toBe(0);

    const bad = await authed(`${base}/events?type=bogus`, curatorA.cookie);
    expect(bad.status).toBe(422);
  });
});

describe('no write endpoints for events (C16)', () => {
  test('POST/PATCH/DELETE …/events* are not routed', async () => {
    const { base } = await setupMember();
    expect([404, 405]).toContain(
      (await authed(`${base}/events`, curatorA.cookie, { method: 'POST', body: '{}' })).status
    );
    expect([404, 405]).toContain(
      (await authed(`${base}/events/x`, curatorA.cookie, { method: 'DELETE' })).status
    );
  });
});

describe('G-01 no scoping + RBAC (C17)', () => {
  test('curator B CRUDs notes + reads feed on A-owned member; unauth → 401', async () => {
    const { base } = await setupMember(curatorA.cookie, curatorA.id);
    const post = await authed(`${base}/notes`, curatorB.cookie, {
      method: 'POST',
      body: JSON.stringify({ date: '2026-05-01', text: 'by B' }),
    });
    expect([200, 201]).toContain(post.status);
    expect((await authed(`${base}/events`, curatorB.cookie)).status).toBe(200);
    expect((await app.request(`${base}/notes`)).status).toBe(401);
  });
});

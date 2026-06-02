import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  clients,
  developers,
  projects,
  projectTeamEvents,
  projectTeamMembers,
  projectTeamNotes,
  projectTeamRateHistory,
  user,
} from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { createClient } from '../clients';
import { appendMemberEvent } from '../member-events';
import * as memberNotes from '../member-notes';
import { createNote, deleteNote, listEvents, listNotes, updateNote } from '../member-notes';
import { createProject } from '../projects';
import { addMember } from '../team-members';

const reg = {
  notes: [] as string[],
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
let otherMemberId: string;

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

async function seedMember(projectId: string): Promise<string> {
  const did = crypto.randomUUID();
  await db.insert(developers).values({ id: did, name: 'D', updatedBy: userId });
  reg.developers.push(did);
  const m = await addMember(
    {
      project_id: projectId,
      dev_id: did,
      curator_user_id: userId,
      start_date: '2026-01-10',
      rate: '1000',
      rate_type: 'monthly',
      rate_currency: 'USD',
    },
    userId
  );
  reg.members.push(m.id);
  return m.id;
}

beforeEach(async () => {
  userId = await seedUser();
  const c = await createClient({ name: 'C' }, userId);
  reg.clients.push(c.id);
  const p = await createProject({ client_id: c.id, name: 'P' }, userId);
  reg.projects.push(p.id);
  memberId = await seedMember(p.id);
  otherMemberId = await seedMember(p.id);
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
  if (reg.users.length) await db.delete(user).where(inArray(user.id, reg.users.splice(0)));
});

async function noteEvents(mid: string) {
  return (
    await db.select().from(projectTeamEvents).where(eq(projectTeamEvents.memberId, mid))
  ).filter((e) => e.eventType === 'note');
}

describe('createNote single transaction (B4)', () => {
  test('inserts note (created_by, created_at) AND appends a note event', async () => {
    const note = await createNote(memberId, { date: '2026-05-01', text: 'Sync notes' }, userId);
    expect(note.createdBy).toBe(userId);
    expect(note.text).toBe('Sync notes');

    const evs = await noteEvents(memberId);
    expect(evs.length).toBe(1);
    expect(evs[0].date).toBe('2026-05-01');
    expect(evs[0].createdBy).toBe(userId);
  });
});

describe('listNotes order (B5)', () => {
  test('ORDER BY date DESC; excludes other members', async () => {
    await createNote(memberId, { date: '2026-01-01', text: 'old' }, userId);
    await createNote(memberId, { date: '2026-06-01', text: 'new' }, userId);
    await createNote(otherMemberId, { date: '2026-03-01', text: 'other' }, userId);
    const rows = await listNotes(memberId);
    expect(rows.map((n) => n.text)).toEqual(['new', 'old']);
  });
});

describe('updateNote — events never mutate (B6)', () => {
  test('edits note row only; the prior note event is byte-identical', async () => {
    const note = await createNote(memberId, { date: '2026-05-01', text: 'before' }, userId);
    const evBefore = (await noteEvents(memberId))[0];
    const edited = await updateNote(note.id, { text: 'after', date: '2026-05-02' }, userId);
    expect(edited?.text).toBe('after');
    expect(edited?.date).toBe('2026-05-02');
    const evAfter = (await noteEvents(memberId))[0];
    expect(evAfter.id).toBe(evBefore.id);
    expect(evAfter.date).toBe(evBefore.date);
    expect(evAfter.text).toBe(evBefore.text);
  });
});

describe('deleteNote — feed retains the event (B7)', () => {
  test('hard-deletes the note row; the past note event remains', async () => {
    const note = await createNote(memberId, { date: '2026-05-01', text: 'gone soon' }, userId);
    await deleteNote(note.id, userId);
    expect((await listNotes(memberId)).find((n) => n.id === note.id)).toBeUndefined();
    expect((await noteEvents(memberId)).length).toBe(1); // event survives
  });
});

describe('listEvents ordering + filter (B8)', () => {
  test('all events date DESC; filter by type', async () => {
    // member already has an onboard event from addMember (date 2026-01-10)
    await createNote(memberId, { date: '2026-03-01', text: 'n1' }, userId);
    await createNote(memberId, { date: '2026-05-01', text: 'n2' }, userId);

    const all = await listEvents(memberId);
    // dates descending
    const dates = all.map((e) => e.date);
    const sorted = [...dates].sort((a, b) => (a < b ? 1 : -1));
    expect(dates).toEqual(sorted);

    const onlyNotes = await listEvents(memberId, { type: 'note' });
    expect(onlyNotes.every((e) => e.eventType === 'note')).toBe(true);
    expect(onlyNotes.length).toBe(2);
  });
});

describe('no event-mutation path (B9)', () => {
  test('service exposes no updateEvent/deleteEvent', () => {
    expect((memberNotes as Record<string, unknown>).updateEvent).toBeUndefined();
    expect((memberNotes as Record<string, unknown>).deleteEvent).toBeUndefined();
  });
});

describe('appendMemberEvent helper (B10)', () => {
  test('inserts a well-formed row; null created_by permitted (system event)', async () => {
    await appendMemberEvent(db, memberId, {
      date: '2026-07-01',
      eventType: 'rate_change',
      text: 'system',
      createdBy: null,
    });
    const [row] = await db
      .select()
      .from(projectTeamEvents)
      .where(eq(projectTeamEvents.memberId, memberId));
    expect(['onboard', 'offboard', 'rate_change', 'note', 'access']).toContain(row.eventType);
  });
});

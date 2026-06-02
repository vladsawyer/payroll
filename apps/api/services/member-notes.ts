import { projectTeamEvents, projectTeamNotes } from '@payrollinc/database/schema';
import type { CreateNoteInput, EventType, UpdateNoteInput } from '@payrollinc/shared';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db';
import { NotFoundError } from '../lib/errors';
import { appendMemberEvent } from './member-events';

/**
 * Member 1:1 notes (CRUD) + append-only events feed (read-only) (F-09 / payroll-w55).
 *
 * Notes are Tier-3 (created_at/created_by only, no updated_*) but the row itself
 * supports hard update/delete per the CRUD requirement. The
 * `project_team_events` feed is APPEND-ONLY — events are never updated or
 * deleted, even when their source note is edited/deleted. createNote writes the
 * note + a `note` event in ONE transaction via the shared `appendMemberEvent`.
 *
 * There is intentionally NO `updateEvent`/`deleteEvent` export — the feed has no
 * mutation surface.
 */

export type NoteRow = typeof projectTeamNotes.$inferSelect;
export type EventRow = typeof projectTeamEvents.$inferSelect;

/** A short excerpt of the note text for the feed event (single line, ~120 chars). */
function excerpt(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > 120 ? `${oneLine.slice(0, 117)}…` : oneLine;
}

/**
 * Create a 1:1 note + append a `note` event (single transaction). created_by is
 * NOT NULL/RESTRICT. If the event insert fails, the note is not persisted.
 */
export async function createNote(
  memberId: string,
  data: CreateNoteInput,
  userId: string
): Promise<NoteRow> {
  return db.transaction(async (tx) => {
    const [note] = await tx
      .insert(projectTeamNotes)
      .values({
        id: crypto.randomUUID(),
        memberId,
        date: data.date,
        text: data.text,
        createdBy: userId,
      })
      .returning();
    await appendMemberEvent(tx, memberId, {
      date: data.date,
      eventType: 'note',
      text: excerpt(data.text),
      createdBy: userId,
    });
    return note;
  });
}

/** Edit a note row (Tier-3, no updated_*). Past feed events are NOT touched. */
export async function updateNote(
  noteId: string,
  patch: UpdateNoteInput,
  _userId: string
): Promise<NoteRow | undefined> {
  const set: Record<string, unknown> = {};
  if (patch.date !== undefined) set.date = patch.date;
  if (patch.text !== undefined) set.text = patch.text;
  if (Object.keys(set).length === 0) {
    const [row] = await db
      .select()
      .from(projectTeamNotes)
      .where(eq(projectTeamNotes.id, noteId))
      .limit(1);
    return row;
  }
  const [row] = await db
    .update(projectTeamNotes)
    .set(set)
    .where(eq(projectTeamNotes.id, noteId))
    .returning();
  return row;
}

/** Hard-delete a note row. The corresponding past `note` event remains (append-only). */
export async function deleteNote(noteId: string, _userId: string): Promise<{ id: string }> {
  const deleted = await db
    .delete(projectTeamNotes)
    .where(eq(projectTeamNotes.id, noteId))
    .returning();
  if (deleted.length === 0) throw new NotFoundError('Заметка не найдена');
  return { id: noteId };
}

/** A single note by id (route guard). */
export async function getNote(noteId: string): Promise<NoteRow | undefined> {
  const [row] = await db
    .select()
    .from(projectTeamNotes)
    .where(eq(projectTeamNotes.id, noteId))
    .limit(1);
  return row;
}

/** Notes for a member, newest first (idx_ptn_member_date). */
export async function listNotes(memberId: string): Promise<NoteRow[]> {
  return db
    .select()
    .from(projectTeamNotes)
    .where(eq(projectTeamNotes.memberId, memberId))
    .orderBy(desc(projectTeamNotes.date));
}

export type ListEventsArgs = { type?: EventType };

/**
 * The append-only events feed for a member, newest first, optionally filtered by
 * `event_type`. Read-only (no write path).
 */
export async function listEvents(memberId: string, args: ListEventsArgs = {}): Promise<EventRow[]> {
  const conditions = [eq(projectTeamEvents.memberId, memberId)];
  if (args.type) conditions.push(eq(projectTeamEvents.eventType, args.type));
  return db
    .select()
    .from(projectTeamEvents)
    .where(and(...conditions))
    .orderBy(desc(projectTeamEvents.date), desc(projectTeamEvents.createdAt));
}

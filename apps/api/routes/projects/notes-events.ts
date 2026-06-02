import { Hono } from 'hono';
import { z } from 'zod';
import { NotFoundError } from '../../lib/errors';
import { zValidator } from '../../lib/validator';
import {
  createNote,
  deleteNote,
  getNote,
  listEvents,
  listNotes,
  updateNote,
} from '../../services/member-notes';

/**
 * Member 1:1 notes (CRUD) + append-only events feed (read-only) routes
 * (F-09 / payroll-w55), mounted on the team router at
 * /api/v1/projects/:projectId/team/:memberId/{notes,events}. The parent team
 * router applies `requireRole(['curator','fd','docrole'])` (G-01).
 *
 * The events feed is read-only: there are NO POST/PATCH/DELETE …/events routes
 * (append-only — events are only written via producers' `appendMemberEvent`).
 * Schemas use this app's zod (v4) mirroring @payrollinc/shared.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD');
const eventTypeEnum = z.enum(['onboard', 'offboard', 'rate_change', 'note', 'access']);

const createNoteSchema = z
  .object({ date: isoDate, text: z.string().trim().min(1, 'Текст обязателен') })
  .strict();
const updateNoteSchema = z
  .object({ date: isoDate.optional(), text: z.string().trim().min(1).optional() })
  .strict();
const eventsQuerySchema = z.object({ type: eventTypeEnum.optional() });

export const notesEventsRoutes = new Hono()
  // ---- 1:1 notes (CRUD) --------------------------------------------------
  .get('/notes', async (c) => {
    const rows = await listNotes(c.req.param('memberId')!);
    return c.json({ notes: rows });
  })
  .post('/notes', zValidator('json', createNoteSchema), async (c) => {
    const userId = c.get('user')!.id;
    const row = await createNote(c.req.param('memberId')!, c.req.valid('json'), userId);
    return c.json(row, 201);
  })
  .patch('/notes/:noteId', zValidator('json', updateNoteSchema), async (c) => {
    const userId = c.get('user')!.id;
    const existing = await getNote(c.req.param('noteId'));
    if (!existing) throw new NotFoundError('Заметка не найдена');
    const row = await updateNote(c.req.param('noteId'), c.req.valid('json'), userId);
    return c.json(row);
  })
  .delete('/notes/:noteId', async (c) => {
    const userId = c.get('user')!.id;
    const result = await deleteNote(c.req.param('noteId'), userId);
    return c.json(result);
  })
  // ---- Append-only events feed (read-only) ------------------------------
  .get('/events', zValidator('query', eventsQuerySchema), async (c) => {
    const { type } = c.req.valid('query');
    const rows = await listEvents(c.req.param('memberId')!, { type });
    return c.json({ events: rows });
  });

import { Hono } from 'hono';
import { z } from 'zod';
import { NotFoundError } from '../../lib/errors';
import { requireRole } from '../../lib/rbac';
import { zValidator } from '../../lib/validator';
import {
  createProject,
  getProject,
  getProjectCard,
  listProjects,
  softDeleteProject,
  updateProject,
} from '../../services/projects';
import { teamRoutes } from './team';

/**
 * Projects (Проект) routes (F-06 / payroll-ymx), mounted at /api/v1/projects.
 * Shared module (G-01): `['curator','fd','docrole']`, NO curator scoping.
 *
 * Nested team-member routes (payroll-dfn + i9j + w55) live under
 * /:projectId/team and are mounted on this router via `teamRoutes`.
 *
 * Request schemas use this app's zod (v4); they mirror the @payrollinc/shared
 * contracts. `curator_user_id` is server-set (rejected from the body, strict).
 */

const nonEmpty = z.string().trim().min(1, 'Название обязательно');
const subprojects = z.array(z.string().trim().min(1, 'Подпроект не может быть пустым'));

const createProjectSchema = z
  .object({
    client_id: z.string().min(1),
    name: nonEmpty,
    description: z.string().optional(),
    subprojects: subprojects.optional(),
  })
  .strict();

const updateProjectSchema = z
  .object({
    name: nonEmpty.optional(),
    description: z.string().optional(),
    subprojects: subprojects.optional(),
  })
  .strict();

const listQuerySchema = z.object({ clientId: z.string().optional() });

export const projectRoutes = new Hono()
  .use('*', requireRole('curator', 'fd', 'docrole'))
  .get('/', zValidator('query', listQuerySchema), async (c) => {
    const { clientId } = c.req.valid('query');
    const rows = await listProjects({ clientId });
    return c.json({ projects: rows });
  })
  .post('/', zValidator('json', createProjectSchema), async (c) => {
    const userId = c.get('user')!.id;
    const row = await createProject(c.req.valid('json'), userId);
    return c.json(row, 201);
  })
  .get('/:id', async (c) => {
    const card = await getProjectCard(c.req.param('id'));
    if (!card) throw new NotFoundError('Проект не найден');
    return c.json(card);
  })
  .patch('/:id', zValidator('json', updateProjectSchema), async (c) => {
    const userId = c.get('user')!.id;
    const row = await updateProject(c.req.param('id'), c.req.valid('json'), userId);
    if (!row) throw new NotFoundError('Проект не найден');
    return c.json(row);
  })
  .delete('/:id', async (c) => {
    const userId = c.get('user')!.id;
    const existing = await getProject(c.req.param('id'));
    if (!existing) throw new NotFoundError('Проект не найден');
    const result = await softDeleteProject(c.req.param('id'), userId);
    return c.json(result);
  })
  // Nested team-member routes (dfn/i9j/w55): /:projectId/team/*
  .route('/:projectId/team', teamRoutes);

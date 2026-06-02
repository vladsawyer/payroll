import { Hono } from 'hono';
import { z } from 'zod';
import { NotFoundError } from '../../lib/errors';
import { requireRole } from '../../lib/rbac';
import { zValidator } from '../../lib/validator';
import {
  createClient,
  createClientRole,
  deleteClientRole,
  getClient,
  getClientRole,
  listClientRoles,
  listClients,
  softDeleteClient,
  updateClient,
  updateClientRole,
} from '../../services/clients';

/**
 * Clients (Заказчик) + per-client role tariffs (F-05 / payroll-7lo), mounted at
 * /api/v1/clients. Shared module (G-01): all curators read & write — guard is the
 * broad `['curator','fd','docrole']` set with NO curator scoping.
 *
 * Request schemas use this app's zod (v4) to match @hono/zod-validator; they
 * mirror the canonical @payrollinc/shared contracts (zod v3). `curator_user_id`
 * is server-set and rejected from the body (strict). Money is a string decimal.
 */

const moneyStr = z.string().regex(/^\d+(\.\d{1,4})?$/, 'must be a string decimal up to 4 dp');
const currencyCode = z.string().regex(/^[A-Za-z]{3}$/, 'must be a 3-letter currency code');
const rateTypeEnum = z.enum(['daily', 'hourly', 'monthly']);

const createClientSchema = z
  .object({
    name: z.string().trim().min(1, 'Название обязательно'),
    default_currency: currencyCode.optional(),
    description: z.string().optional(),
  })
  .strict();
const updateClientSchema = createClientSchema.partial().strict();

const createRoleSchema = z
  .object({
    role_name: z.string().trim().min(1, 'Название роли обязательно'),
    rate_type: rateTypeEnum,
    rate: moneyStr,
    currency: currencyCode,
  })
  .strict();
const updateRoleSchema = createRoleSchema.partial().strict();

export const clientRoutes = new Hono()
  .use('*', requireRole('curator', 'fd', 'docrole'))
  // ---- Clients -----------------------------------------------------------
  .get('/', async (c) => {
    const rows = await listClients();
    return c.json({ clients: rows });
  })
  .post('/', zValidator('json', createClientSchema), async (c) => {
    const userId = c.get('user')!.id;
    const row = await createClient(c.req.valid('json'), userId);
    return c.json(row, 201);
  })
  .get('/:id', async (c) => {
    const row = await getClient(c.req.param('id'));
    if (!row) throw new NotFoundError('Заказчик не найден');
    return c.json(row);
  })
  .patch('/:id', zValidator('json', updateClientSchema), async (c) => {
    const userId = c.get('user')!.id;
    const row = await updateClient(c.req.param('id'), c.req.valid('json'), userId);
    if (!row) throw new NotFoundError('Заказчик не найден');
    return c.json(row);
  })
  .delete('/:id', async (c) => {
    const userId = c.get('user')!.id;
    const existing = await getClient(c.req.param('id'));
    if (!existing) throw new NotFoundError('Заказчик не найден');
    const result = await softDeleteClient(c.req.param('id'), userId);
    return c.json(result);
  })
  // ---- Client roles (tariffs) -------------------------------------------
  .get('/:id/roles', async (c) => {
    const client = await getClient(c.req.param('id'));
    if (!client) throw new NotFoundError('Заказчик не найден');
    const rows = await listClientRoles(c.req.param('id'));
    return c.json({ roles: rows });
  })
  .post('/:id/roles', zValidator('json', createRoleSchema), async (c) => {
    const userId = c.get('user')!.id;
    const client = await getClient(c.req.param('id'));
    if (!client) throw new NotFoundError('Заказчик не найден');
    const row = await createClientRole(c.req.param('id'), c.req.valid('json'), userId);
    return c.json(row, 201);
  })
  .patch('/:id/roles/:roleId', zValidator('json', updateRoleSchema), async (c) => {
    const userId = c.get('user')!.id;
    const existing = await getClientRole(c.req.param('roleId'));
    if (!existing) throw new NotFoundError('Роль не найдена');
    const row = await updateClientRole(c.req.param('roleId'), c.req.valid('json'), userId);
    return c.json(row);
  })
  .delete('/:id/roles/:roleId', async (c) => {
    const userId = c.get('user')!.id;
    const existing = await getClientRole(c.req.param('roleId'));
    if (!existing) throw new NotFoundError('Роль не найдена');
    const result = await deleteClientRole(c.req.param('roleId'), userId);
    return c.json(result);
  });

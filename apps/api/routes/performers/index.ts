import type { PerformerCreate, PerformerUpdate } from '@payrollinc/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { NotFoundError, ValidationError } from '../../lib/errors';
import { requireRole } from '../../lib/rbac';
import { zValidator } from '../../lib/validator';
import { diffPerformerHistory, listPerformerHistory } from '../../services/performer-history';
import {
  createPerformer,
  getPerformer,
  listPerformers,
  softDeletePerformer,
  updatePerformer,
} from '../../services/performers';
import { performerContractRoutes } from './contracts';

/**
 * Performers registry routes (F-10 / payroll-05e) at /api/v1/performers.
 * DocRole-only. Drizzle rows are camelCase so the JSON boundary is camelCase
 * with no snake_case leak; `regDate` stays ISO yyyy-MM-dd.
 *
 * Request schemas use this app's zod (v4) to match @hono/zod-validator; they
 * mirror @payrollinc/shared (zod v3). The org-form enums are the v4 mirror of
 * the shared enum codecs.
 */

const orgFormRu = z.enum(['Самозанятый', 'ИП', 'ООО', 'ФЛ']);
const orgFormUs = z.enum(['LLC', 'Sole Proprietorship', 'INC', 'Other']);
const nstr = z.string().nullish();

// All 31 PII fields + operational columns; every field optional/nullable (FACT-013).
const performerBody = {
  devId: nstr,
  workEmail: nstr,
  edoEnabled: z.boolean().optional(),
  // RU block (18)
  orgForm: orgFormRu.nullish(),
  fullName: nstr,
  phone: nstr,
  email: nstr,
  region: nstr,
  district: nstr,
  city: nstr,
  street: nstr,
  inn: nstr,
  kpp: nstr,
  ogrnip: nstr,
  rs: nstr,
  bankName: nstr,
  bik: nstr,
  ks: nstr,
  emergencyName: nstr,
  emergencyRelation: nstr,
  emergencyPhone: nstr,
  // US block (13)
  usOrgForm: orgFormUs.nullish(),
  orgName: nstr,
  usFullName: nstr,
  regAddress: nstr,
  regBody: nstr,
  regDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullish(),
  regNumber: nstr,
  beneficiary: nstr,
  usBankName: nstr,
  swift: nstr,
  iban: nstr,
  usPhone: nstr,
  usEmail: nstr,
} as const;

const createSchema = z.object(performerBody);
const updateSchema = z.object({
  ...performerBody,
  version: z.coerce.number().int().nonnegative(),
});
const listQuerySchema = z.object({
  q: z.string().optional(),
  includeDeleted: z.coerce.boolean().optional(),
});

export const performerRoutes = new Hono()
  .use('*', requireRole('docrole'))
  .get('/', zValidator('query', listQuerySchema), async (c) => {
    const { q, includeDeleted } = c.req.valid('query');
    const rows = await listPerformers({ q, includeDeleted });
    return c.json({ performers: rows });
  })
  .get('/:id', async (c) => {
    const row = await getPerformer(c.req.param('id'));
    if (!row) throw new NotFoundError('Исполнитель не найден');
    return c.json(row);
  })
  .post('/', zValidator('json', createSchema), async (c) => {
    const userId = c.get('user')!.id;
    const row = await createPerformer(c.req.valid('json') as PerformerCreate, userId);
    return c.json(row, 201);
  })
  .patch('/:id', zValidator('json', updateSchema), async (c) => {
    const userId = c.get('user')!.id;
    const { version, ...rest } = c.req.valid('json');
    const row = await updatePerformer(
      c.req.param('id'),
      rest as Partial<PerformerUpdate>,
      version,
      userId
    );
    return c.json(row);
  })
  .delete('/:id', async (c) => {
    const userId = c.get('user')!.id;
    const existing = await getPerformer(c.req.param('id'));
    if (!existing) throw new NotFoundError('Исполнитель не найден');
    const result = await softDeletePerformer(c.req.param('id'), userId);
    return c.json(result);
  })
  // History list + structured diff (newest-first; snake→camel server-side).
  .get('/:id/history', async (c) => {
    const history = await listPerformerHistory(c.req.param('id'));
    return c.json({ history });
  })
  .get('/:id/history/diff', async (c) => {
    const from = c.req.query('from');
    const to = c.req.query('to');
    if (!from || !to) {
      throw new ValidationError('Параметры from и to обязательны');
    }
    const diff = await diffPerformerHistory(c.req.param('id'), from, to);
    return c.json({ diff });
  })
  // Performer contracts sub-form (payroll-1ho).
  .route('/:performerId/contracts', performerContractRoutes);

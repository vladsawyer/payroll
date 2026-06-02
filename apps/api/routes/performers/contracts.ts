import type { PerformerContractCreate, PerformerContractUpdate } from '@payrollinc/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireRole } from '../../lib/rbac';
import { zValidator } from '../../lib/validator';
import {
  createContract,
  deleteContract,
  getContract,
  listContractsForPerformer,
  updateContract,
} from '../../services/performer-contracts';

/**
 * Performer-contracts sub-router (F-11 / payroll-1ho), nested under
 * /api/v1/performers/:performerId/contracts. DocRole-only. Hard CRUD (no
 * soft-delete on this Tier-N table). `performerId` always comes from the path.
 *
 * Request schemas use this app's zod (v4) to match @hono/zod-validator; they
 * mirror @payrollinc/shared (zod v3).
 */

const jurisdiction = z.enum(['RU', 'US']);

const createSchema = z.object({
  contractorId: z.string().min(1),
  jurisdiction,
  contractExists: z.boolean().optional().default(false),
  template: z.string().nullish(),
  contractDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullish(),
});

const updateSchema = z.object({
  contractorId: z.string().min(1).optional(),
  jurisdiction: jurisdiction.optional(),
  contractExists: z.boolean().optional(),
  template: z.string().nullish(),
  contractDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullish(),
});

export const performerContractRoutes = new Hono()
  .use('*', requireRole('docrole'))
  .get('/', async (c) => {
    const performerId = c.req.param('performerId') as string;
    const contracts = await listContractsForPerformer(performerId);
    return c.json({ contracts });
  })
  .post('/', zValidator('json', createSchema), async (c) => {
    const performerId = c.req.param('performerId') as string;
    const userId = c.get('user')!.id;
    const row = await createContract(
      performerId,
      c.req.valid('json') as PerformerContractCreate,
      userId
    );
    return c.json(row, 201);
  })
  .patch('/:contractId', zValidator('json', updateSchema), async (c) => {
    const userId = c.get('user')!.id;
    const row = await updateContract(
      c.req.param('contractId'),
      c.req.valid('json') as PerformerContractUpdate,
      userId
    );
    return c.json(row);
  })
  .delete('/:contractId', async (c) => {
    const id = c.req.param('contractId');
    const existing = await getContract(id);
    if (!existing) {
      // Idempotent hard delete: a missing row is already gone.
      return c.json({ id });
    }
    const result = await deleteContract(id);
    return c.json(result);
  });

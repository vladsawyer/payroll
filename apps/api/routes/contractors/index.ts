import type { ContractorCreate, ContractorUpdate } from '@payrollinc/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { NotFoundError } from '../../lib/errors';
import { requireRole } from '../../lib/rbac';
import { zValidator } from '../../lib/validator';
import {
  createContractor,
  getContractor,
  listContractors,
  softDeleteContractor,
  updateContractor,
} from '../../services/contractors';

/**
 * Contractors registry routes (F-12 / payroll-34e) at /api/v1/contractors.
 * Reads (GET list + by-id) are open to `docrole` and `fd` — FD needs the
 * registry for the split-dialog payer picker and the «Свод выплат» «Плательщик»
 * filter (payroll-bul). Writes (POST/PATCH/DELETE) stay docrole-only via a
 * stacked per-route guard. Every response carries `displayName` via
 * `displayContractor`.
 *
 * Request schemas use this app's zod (v4) to match @hono/zod-validator; they
 * mirror the canonical @payrollinc/shared discriminated union (zod v3, INV-13).
 */

const ruBlock = {
  jurisdiction: z.literal('RU'),
  orgForm: z.enum(['ИП', 'ООО']),
  companyName: z.string().min(1),
  ruPhone: z.string().nullish(),
  ruEmail: z.string().nullish(),
  ruBankAccount: z.string().nullish(),
  ruBankBik: z.string().nullish(),
  ruBankCorrAccount: z.string().nullish(),
  ruBankName: z.string().nullish(),
  ruAddress: z.string().nullish(),
};
const usBlock = {
  jurisdiction: z.literal('US'),
  usOrgForm: z.enum(['LLC', 'INC', 'Other']),
  usCompanyName: z.string().min(1),
  usRegAuthority: z.string().nullish(),
  usBank: z.string().nullish(),
  usBeneficiary: z.string().nullish(),
  usSwift: z.string().nullish(),
  usIban: z.string().nullish(),
  usFullName: z.string().nullish(),
};

const createSchema = z.discriminatedUnion('jurisdiction', [
  z.strictObject(ruBlock),
  z.strictObject(usBlock),
]);

const updateSchema = z.discriminatedUnion('jurisdiction', [
  z.strictObject({
    jurisdiction: z.literal('RU'),
    orgForm: ruBlock.orgForm.optional(),
    companyName: z.string().min(1).optional(),
    ruPhone: z.string().nullish(),
    ruEmail: z.string().nullish(),
    ruBankAccount: z.string().nullish(),
    ruBankBik: z.string().nullish(),
    ruBankCorrAccount: z.string().nullish(),
    ruBankName: z.string().nullish(),
    ruAddress: z.string().nullish(),
  }),
  z.strictObject({
    jurisdiction: z.literal('US'),
    usOrgForm: usBlock.usOrgForm.optional(),
    usCompanyName: z.string().min(1).optional(),
    usRegAuthority: z.string().nullish(),
    usBank: z.string().nullish(),
    usBeneficiary: z.string().nullish(),
    usSwift: z.string().nullish(),
    usIban: z.string().nullish(),
    usFullName: z.string().nullish(),
  }),
]);

const listQuerySchema = z.object({
  q: z.string().optional(),
  jurisdiction: z.enum(['RU', 'US']).optional(),
  includeDeleted: z.coerce.boolean().optional(),
});

export const contractorRoutes = new Hono()
  // Reads: docrole + fd. Writes stack a tighter docrole-only guard below.
  .use('*', requireRole('docrole', 'fd'))
  .get('/', zValidator('query', listQuerySchema), async (c) => {
    const { q, jurisdiction, includeDeleted } = c.req.valid('query');
    const rows = await listContractors({ q, jurisdiction, includeDeleted });
    return c.json({ contractors: rows });
  })
  .get('/:id', async (c) => {
    const row = await getContractor(c.req.param('id'));
    if (!row) throw new NotFoundError('Плательщик не найден');
    return c.json(row);
  })
  .post('/', requireRole('docrole'), zValidator('json', createSchema), async (c) => {
    const userId = c.get('user')!.id;
    const row = await createContractor(c.req.valid('json') as ContractorCreate, userId);
    return c.json(row, 201);
  })
  .patch('/:id', requireRole('docrole'), zValidator('json', updateSchema), async (c) => {
    const userId = c.get('user')!.id;
    const existing = await getContractor(c.req.param('id'));
    if (!existing) throw new NotFoundError('Плательщик не найден');
    const row = await updateContractor(
      c.req.param('id'),
      c.req.valid('json') as ContractorUpdate,
      userId
    );
    return c.json(row);
  })
  .delete('/:id', requireRole('docrole'), async (c) => {
    const userId = c.get('user')!.id;
    const existing = await getContractor(c.req.param('id'));
    if (!existing) throw new NotFoundError('Плательщик не найден');
    const result = await softDeleteContractor(c.req.param('id'), userId);
    return c.json(result);
  });

import { Hono } from 'hono';
import { z } from 'zod';
import { CbrFetchError } from '../../lib/cbr/client';
import { ValidationError } from '../../lib/errors';
import { parseIfMatch } from '../../lib/guards';
import { requireRole } from '../../lib/rbac';
import { zValidator } from '../../lib/validator';
import {
  activateCurrency,
  deactivateCurrency,
  fetchCbrForMonth,
  getOrCreateRates,
  listActiveCurrencies,
  listCbrCurrencies,
  type RatesView,
  updateCurrency,
  updateRates,
} from '../../services/rates';

/**
 * Rates / «Параметры расчёта» (F-29 / payroll-4r8), mounted at /api/v1/rates.
 *
 * RBAC: GET = FD R/W + curator R (rates are NOT curator-scoped — all curators
 * see all months read-only); PATCH / currency activate-update-delete / fetch-cbr
 * = FD only. The `:month` param is a calendar-valid 'YYYY-MM' (ED-008).
 *
 * Optimistic concurrency: GET returns `version` = `rates.updated_at` epoch ms;
 * PATCH requires the `If-Match` header carrying that token (428 if absent, 409
 * on mismatch via the service's ConflictError).
 *
 * Request schemas use this app's zod (v4) to match @hono/zod-validator; they
 * mirror the canonical @payrollinc/shared rates contracts.
 */

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const activateSchema = z
  .object({
    currency_code: z.string().regex(/^[A-Z]{3}$/, 'must be a 3-letter uppercase currency code'),
  })
  .strict();

const spreadPercent = z
  .string()
  .regex(/^\d+(\.\d{1,4})?$/, 'спред 0–100')
  .refine((s) => Number(s) >= 0 && Number(s) <= 100, 'спред 0–100');
const fxStr = z.string().regex(/^\d+(\.\d{1,6})?$/, 'must be a string decimal up to 6 dp');

const updateCurrencySchema = z
  .object({
    rate: fxStr,
    nominal: z.number().int().positive(),
    buy: spreadPercent,
    sell: spreadPercent,
  })
  .partial()
  .strict();

const patchRatesSchema = z.object({ work_days: z.number().int().min(0).max(31) }).strict();

/** Serialize a RatesView with its optimistic-lock `version` token. */
function withVersion(view: RatesView) {
  return { ...view, version: view.rates.updatedAt.getTime() };
}

/** Reject a `:month` param that is not a calendar-valid YYYY-MM (422). */
function requireMonth(month: string): string {
  if (!MONTH_RE.test(month)) {
    throw new ValidationError('месяц должен быть в формате YYYY-MM');
  }
  return month;
}

export const ratesRoutes = new Hono()
  // GET is shared FD + curator (read). All other verbs are FD-only and add a
  // second `requireRole('fd')` guard per route below.
  .use('*', requireRole('fd', 'curator'))
  // GET /:month — lazy get-or-create + currencies + suggestion + readiness.
  .get('/:month', async (c) => {
    const month = requireMonth(c.req.param('month'));
    const view = await getOrCreateRates(month);
    return c.json(withVersion(view));
  })
  // GET /:month/currencies — the active-currency code set (splits contract).
  .get('/:month/currencies', async (c) => {
    const month = requireMonth(c.req.param('month'));
    const currencies = await listActiveCurrencies(month);
    return c.json({ currencies });
  })
  // PATCH /:month — FD edits work_days under If-Match optimistic lock.
  .patch('/:month', requireRole('fd'), zValidator('json', patchRatesSchema), async (c) => {
    const month = requireMonth(c.req.param('month'));
    const expected = parseIfMatch(c);
    const userId = c.get('user')!.id;
    const view = await updateRates(month, c.req.valid('json'), expected, userId);
    return c.json(withVersion(view));
  })
  // POST /:month/currencies — FD activates a currency (buy/sell default 0).
  .post('/:month/currencies', requireRole('fd'), zValidator('json', activateSchema), async (c) => {
    const month = requireMonth(c.req.param('month'));
    const row = await activateCurrency(month, c.req.valid('json').currency_code);
    return c.json(row, 201);
  })
  // PATCH /:month/currencies/:code — FD edits rate/nominal/buy/sell.
  .patch(
    '/:month/currencies/:code',
    requireRole('fd'),
    zValidator('json', updateCurrencySchema),
    async (c) => {
      const month = requireMonth(c.req.param('month'));
      const row = await updateCurrency(month, c.req.param('code'), c.req.valid('json'));
      return c.json(row);
    }
  )
  // DELETE /:month/currencies/:code — FD deactivates a currency.
  .delete('/:month/currencies/:code', requireRole('fd'), async (c) => {
    const month = requireMonth(c.req.param('month'));
    await deactivateCurrency(month, c.req.param('code'));
    return c.json({ ok: true });
  })
  // POST /:month/fetch-cbr — FD manual CBR trigger. A feed failure is
  // NON-DESTRUCTIVE: 502, existing rows untouched (durable retry is the cron's).
  .post('/:month/fetch-cbr', requireRole('fd'), async (c) => {
    const month = requireMonth(c.req.param('month'));
    try {
      await fetchCbrForMonth(month);
    } catch (err) {
      if (err instanceof CbrFetchError || err instanceof Error) {
        return c.json({ error: 'Не удалось получить курсы ЦБ. Попробуйте позже.' }, 502);
      }
      throw err;
    }
    const view = await getOrCreateRates(month);
    return c.json(withVersion(view));
  });

/**
 * The cbr_currencies dictionary for the FD currency picker, mounted at a
 * SEPARATE prefix `/api/v1/cbr-currencies` (not under /rates). A static route
 * (`/dictionary`) and the `/:month` param route cannot live in the same Hono
 * sub-app — RegExpRouter then shadows the sibling `/auth/**` wildcard. Keeping
 * the dictionary in its own static-only sub-app avoids that conflict.
 */
export const cbrCurrencyRoutes = new Hono()
  .use('*', requireRole('fd', 'curator'))
  .get('/', async (c) => {
    const currencies = await listCbrCurrencies();
    return c.json({ currencies });
  });

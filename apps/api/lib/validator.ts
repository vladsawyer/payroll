import { zValidator as honoZValidator } from '@hono/zod-validator';
import type { ValidationTargets } from 'hono';
import type { ZodSchema } from 'zod';

/**
 * `zValidator` that returns **422** (not @hono/zod-validator's default 400) on a
 * schema failure, matching the project's domain-validation contract (INV-14 /
 * ValidationError maps to 422). Use everywhere a request body/query is validated
 * so the validation status is consistent across the API.
 */
export function zValidator<T extends ZodSchema, Target extends keyof ValidationTargets>(
  target: Target,
  schema: T
) {
  return honoZValidator(target, schema, (result, c) => {
    if (!result.success) {
      return c.json({ error: 'Validation failed', details: result.error.issues }, 422);
    }
  });
}

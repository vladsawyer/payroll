import { describe, expect, test } from 'bun:test';
import {
  createClientInput,
  createClientRoleInput,
  updateClientInput,
  updateClientRoleInput,
} from '../index';

/**
 * payroll-7lo TDD section A — clients/roles request contracts.
 * Money is a string-decimal everywhere (G-19); `curator_user_id` is server-set
 * (never accepted from the client); currency is a 3-letter code.
 */

describe('createClientInput (A1/A2)', () => {
  test('accepts { name, default_currency?, description? }', () => {
    const parsed = createClientInput.parse({ name: 'Acme' });
    expect(parsed.name).toBe('Acme');
    const full = createClientInput.parse({
      name: 'Acme',
      default_currency: 'USD',
      description: 'desc',
    });
    expect(full.default_currency).toBe('USD');
  });

  test('rejects a curator_user_id injected in the body (server-set only)', () => {
    // .strict() rejects the unrecognized server-set key; it never reaches output.
    expect(() =>
      createClientInput.parse({
        name: 'Acme',
        // biome-ignore lint/suspicious/noExplicitAny: deliberately injecting a server-set field
        curator_user_id: 'someone-else',
      } as any)
    ).toThrow();
  });

  test('rejects empty name', () => {
    expect(() => createClientInput.parse({ name: '' })).toThrow();
    expect(() => createClientInput.parse({ name: '   ' })).toThrow();
  });

  test('rejects a 4-letter currency', () => {
    expect(() => createClientInput.parse({ name: 'Acme', default_currency: 'USDD' })).toThrow();
  });
});

describe('createClientRoleInput (A3/A4)', () => {
  test('accepts { role_name, rate_type, rate, currency }', () => {
    const parsed = createClientRoleInput.parse({
      role_name: 'Dev',
      rate_type: 'daily',
      rate: '1200',
      currency: 'USD',
    });
    expect(parsed.role_name).toBe('Dev');
    expect(parsed.rate).toBe('1200');
  });

  test('rate_type constrained to daily|hourly|monthly (rejects weekly)', () => {
    expect(() =>
      createClientRoleInput.parse({
        role_name: 'Dev',
        rate_type: 'weekly',
        rate: '1200',
        currency: 'USD',
      })
    ).toThrow();
  });

  test('rate money-string codec: accepts valid decimals, rejects >4dp / non-numeric / number', () => {
    const base = { role_name: 'Dev', rate_type: 'daily', currency: 'USD' } as const;
    expect(createClientRoleInput.parse({ ...base, rate: '1200' }).rate).toBe('1200');
    expect(createClientRoleInput.parse({ ...base, rate: '1200.5' }).rate).toBe('1200.5');
    expect(createClientRoleInput.parse({ ...base, rate: '1200.0000' }).rate).toBe('1200.0000');
    expect(() => createClientRoleInput.parse({ ...base, rate: '1200.55555' })).toThrow();
    expect(() => createClientRoleInput.parse({ ...base, rate: 'abc' })).toThrow();
    // biome-ignore lint/suspicious/noExplicitAny: asserting a JS number is rejected (must be a string)
    expect(() => createClientRoleInput.parse({ ...base, rate: 1200 } as any)).toThrow();
  });
});

describe('updateClientInput / updateClientRoleInput partial (A5)', () => {
  test('updateClientInput: {} parses; unknown keys rejected', () => {
    expect(updateClientInput.parse({})).toEqual({});
    // biome-ignore lint/suspicious/noExplicitAny: asserting strict rejection of unknown keys
    expect(() => updateClientInput.parse({ bogus: 1 } as any)).toThrow();
  });

  test('updateClientRoleInput: {} parses; partial rate edit accepted', () => {
    expect(updateClientRoleInput.parse({})).toEqual({});
    expect(updateClientRoleInput.parse({ rate: '999' }).rate).toBe('999');
    // biome-ignore lint/suspicious/noExplicitAny: asserting strict rejection of unknown keys
    expect(() => updateClientRoleInput.parse({ bogus: 1 } as any)).toThrow();
  });
});

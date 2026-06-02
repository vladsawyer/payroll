import { describe, expect, test } from 'bun:test';
import { createProjectInput, updateProjectInput } from '../index';

/** payroll-ymx TDD section A — project request contracts. subprojects is a whole
 * jsonb string[] column; curator_user_id is server-set. */

describe('createProjectInput (A1/A2)', () => {
  test('accepts { client_id, name, description?, subprojects? }', () => {
    const parsed = createProjectInput.parse({ client_id: 'c1', name: 'P' });
    expect(parsed.client_id).toBe('c1');
    const full = createProjectInput.parse({
      client_id: 'c1',
      name: 'P',
      description: 'd',
      subprojects: ['Backend', 'Frontend'],
    });
    expect(full.subprojects).toEqual(['Backend', 'Frontend']);
  });

  test('subprojects rejects empty string and non-string entries', () => {
    expect(() =>
      createProjectInput.parse({ client_id: 'c1', name: 'P', subprojects: [''] })
    ).toThrow();
    // biome-ignore lint/suspicious/noExplicitAny: deliberately invalid entry type
    expect(() =>
      createProjectInput.parse({ client_id: 'c1', name: 'P', subprojects: [123] } as any)
    ).toThrow();
  });

  test('rejects missing client_id and empty name', () => {
    // biome-ignore lint/suspicious/noExplicitAny: missing required field
    expect(() => createProjectInput.parse({ name: 'P' } as any)).toThrow();
    expect(() => createProjectInput.parse({ client_id: 'c1', name: '' })).toThrow();
  });

  test('rejects an injected curator_user_id (server-set)', () => {
    expect(() =>
      // biome-ignore lint/suspicious/noExplicitAny: deliberately injecting a server-set field
      createProjectInput.parse({ client_id: 'c1', name: 'P', curator_user_id: 'x' } as any)
    ).toThrow();
  });
});

describe('updateProjectInput (A3)', () => {
  test('partial; may carry replacement subprojects incl. [] (clear all)', () => {
    expect(updateProjectInput.parse({})).toEqual({});
    expect(updateProjectInput.parse({ subprojects: [] }).subprojects).toEqual([]);
    expect(updateProjectInput.parse({ name: 'N2' }).name).toBe('N2');
    // biome-ignore lint/suspicious/noExplicitAny: unknown key rejected by strict
    expect(() => updateProjectInput.parse({ bogus: 1 } as any)).toThrow();
  });
});

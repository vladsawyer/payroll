import { describe, expect, test } from 'bun:test';
import { developerCreateSchema, developerUpdateSchema } from '../index';

describe('developerCreateSchema (F-13 / payroll-tpp B4)', () => {
  test('accepts a non-empty name', () => {
    const parsed = developerCreateSchema.parse({ name: 'Иван Петров' });
    expect(parsed.name).toBe('Иван Петров');
  });

  test('trims surrounding whitespace', () => {
    expect(developerCreateSchema.parse({ name: '  X  ' }).name).toBe('X');
  });

  test('rejects an empty name', () => {
    expect(() => developerCreateSchema.parse({ name: '' })).toThrow();
  });

  test('rejects a whitespace-only name', () => {
    expect(() => developerCreateSchema.parse({ name: '   ' })).toThrow();
  });
});

describe('developerUpdateSchema', () => {
  test('accepts a partial { name }', () => {
    expect(developerUpdateSchema.parse({ name: 'Новое Имя' }).name).toBe('Новое Имя');
  });

  test('accepts an empty object (no change)', () => {
    expect(developerUpdateSchema.parse({})).toEqual({});
  });

  test('rejects a whitespace-only name', () => {
    expect(() => developerUpdateSchema.parse({ name: '  ' })).toThrow();
  });
});

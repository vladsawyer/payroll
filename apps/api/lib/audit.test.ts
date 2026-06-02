import { describe, expect, it } from 'bun:test';
import { clients } from '@payrollinc/database/schema';
import * as auditModule from './audit';
import {
  activeOnly,
  labelForHistory,
  softDelete,
  stampCreate,
  touchUpdated,
  withDisabledSuffix,
} from './audit';

describe('F. Audit setters (G-11)', () => {
  it('25. stampCreate(userId) → createdAt/updatedAt/updatedBy, no createdBy by default', () => {
    const s = stampCreate('u1');
    expect(s.createdAt).toBeInstanceOf(Date);
    expect(s.updatedAt).toBeInstanceOf(Date);
    expect(s.updatedBy).toBe('u1');
    expect('createdBy' in s).toBe(false);
  });

  it('26. stampCreate(userId, {withCreatedBy:true}) → also includes createdBy', () => {
    const s = stampCreate('u1', { withCreatedBy: true });
    expect(s.createdBy).toBe('u1');
    expect(s.createdAt).toBeInstanceOf(Date);
  });

  it('27. touchUpdated(userId) → only updatedAt/updatedBy (shape is load-bearing for compound-guard)', () => {
    const s = touchUpdated('u2');
    expect(s.updatedAt).toBeInstanceOf(Date);
    expect(s.updatedBy).toBe('u2');
    expect('createdAt' in s).toBe(false);
    expect('createdBy' in s).toBe(false);
  });

  it('28. softDelete() → only deletedAt', () => {
    const s = softDelete();
    expect(s.deletedAt).toBeInstanceOf(Date);
    expect(Object.keys(s)).toEqual(['deletedAt']);
  });

  it('29. Tier-3/4 immutability: module exports no history/seed update helper', () => {
    const names = Object.keys(auditModule);
    // No helper targeting append-only/seed tiers (banner-comment documents the contract).
    expect(names).not.toContain('touchHistory');
    expect(names).not.toContain('stampHistoryUpdate');
    expect(names).not.toContain('updateSeed');
  });
});

describe('G. activeOnly + [Отключён] surfacing', () => {
  it('30. activeOnly(table) returns the isNull(deleted_at) predicate', () => {
    const pred = activeOnly(clients);
    // queryChunks holds a Column (deleted_at) plus StringChunks (" is null").
    // Avoid JSON.stringify (cyclic) — flatten chunk text/column names.
    const text = pred.queryChunks
      .map((c: unknown) => {
        if (typeof c === 'object' && c !== null) {
          const rec = c as { name?: string; value?: unknown };
          if (typeof rec.name === 'string') return rec.name;
          if (Array.isArray(rec.value)) return rec.value.join('');
        }
        return '';
      })
      .join(' ')
      .toLowerCase();
    expect(text).toContain('deleted_at');
    expect(text).toContain('is null');
  });

  it('31. withDisabledSuffix(label, null) → label unchanged', () => {
    expect(withDisabledSuffix('ООО Ромашка', null)).toBe('ООО Ромашка');
  });

  it('32. withDisabledSuffix(label, Date) → label + " [Отключён]"', () => {
    expect(withDisabledSuffix('ООО Ромашка', new Date())).toBe('ООО Ромашка [Отключён]');
  });

  it('33. labelForHistory suffixes deleted rows, leaves active rows plain', () => {
    expect(labelForHistory({ name: 'ООО Ромашка', deletedAt: new Date() }, 'name')).toBe(
      'ООО Ромашка [Отключён]'
    );
    expect(labelForHistory({ name: 'ООО Ромашка', deletedAt: null }, 'name')).toBe('ООО Ромашка');
  });
});

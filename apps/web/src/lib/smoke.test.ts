/**
 * Harness smoke test (payroll-2s0). Proves the apps/web vitest runner boots,
 * resolves TS/ESM, provides the jsdom DOM globals, resolves the `@/` alias, and
 * ships full-ICU so ru-RU Intl formatting (payroll-7mk) is deterministic.
 *
 * Kept until real specs exist so the harness is never left with zero specs.
 */
import { describe, expect, it } from 'vitest';
import { cn } from '@/lib/utils';

describe('vitest harness', () => {
  it('runs', () => {
    expect(1 + 1).toBe(2);
  });

  it('provides jsdom DOM globals', () => {
    expect(typeof document).toBe('object');
    expect(typeof window).toBe('object');
  });

  it('resolves the @/ path alias', () => {
    expect(typeof cn).toBe('function');
  });

  it('ships full ICU for deterministic ru-RU Intl', () => {
    const out = new Intl.NumberFormat('ru-RU', {
      style: 'currency',
      currency: 'RUB',
    })
      .format(1234.5)
      .normalize('NFKC');
    expect(out).toMatch(/1\s?234,50\s?₽/u);
  });
});

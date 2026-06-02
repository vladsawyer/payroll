/**
 * Per-role nav model (payroll-cjl). Pure, exhaustive — no DOM. The `to` paths are
 * the REAL routes registered in routeTree.gen.ts (e.g. /payments/summary,
 * /admin/users) so the sidebar links resolve; `/timesheet` is the one nav target
 * whose route is a later epic, kept as a string `to` via the NavLink wrapper.
 *
 * Counts are pinned exactly (curator 6, fd 5, docrole 3) so adding/removing an
 * item is a conscious test edit.
 */
import { describe, expect, it } from 'vitest';
import { defaultLandingForRole, navForRole } from './nav';

describe('navForRole', () => {
  it('curator → exactly the 6 curator items, in order', () => {
    const items = navForRole('curator');
    expect(items.map((i) => i.to)).toEqual([
      '/payments',
      '/projects',
      '/assignments',
      '/doc-tasks',
      '/reimbursements',
      '/timesheet',
    ]);
    expect(items.map((i) => i.label)).toEqual([
      'Выплаты',
      'Проекты',
      'Настройка',
      'Документы',
      'Возмещения',
      'Таймшит',
    ]);
  });

  it('fd → exactly the 5 fd items', () => {
    const items = navForRole('fd');
    expect(items.map((i) => i.to)).toEqual([
      '/dashboard',
      '/payments/summary',
      '/reimbursements',
      '/rates',
      '/admin/users',
    ]);
    expect(items.map((i) => i.label)).toEqual([
      'Дашборд',
      'Свод выплат',
      'Возмещения',
      'Параметры',
      'Пользователи',
    ]);
  });

  it('docrole → exactly the 3 docrole items', () => {
    const items = navForRole('docrole');
    expect(items.map((i) => i.to)).toEqual(['/doc-tasks', '/performers', '/contractors']);
    expect(items.map((i) => i.label)).toEqual(['Закрывающие', 'Исполнители', 'Плательщики']);
  });

  it('role isolation — no cross-leak', () => {
    const fd = navForRole('fd').map((i) => i.to);
    const doc = navForRole('docrole').map((i) => i.to);
    for (const curatorOnly of ['/payments', '/projects', '/timesheet', '/assignments']) {
      expect(fd).not.toContain(curatorOnly);
      expect(doc).not.toContain(curatorOnly);
    }
    expect(navForRole('curator').map((i) => i.to)).not.toContain('/admin/users');
    expect(doc).not.toContain('/dashboard');
    // every returned item's roles array includes the queried role
    for (const role of ['curator', 'fd', 'docrole'] as const) {
      expect(navForRole(role).every((i) => i.roles.includes(role))).toBe(true);
    }
  });

  it('shared items appear for the right roles (membership, not first-match)', () => {
    const has = (role: 'curator' | 'fd' | 'docrole', to: string) =>
      navForRole(role).some((i) => i.to === to);
    expect(has('curator', '/reimbursements')).toBe(true);
    expect(has('fd', '/reimbursements')).toBe(true);
    expect(has('curator', '/doc-tasks')).toBe(true);
    expect(has('docrole', '/doc-tasks')).toBe(true);
  });

  it('every item has a renderable icon', () => {
    for (const role of ['curator', 'fd', 'docrole'] as const) {
      for (const item of navForRole(role)) {
        expect(item.icon).toBeDefined();
      }
    }
  });
});

describe('defaultLandingForRole', () => {
  it('per-role home', () => {
    expect(defaultLandingForRole('curator')).toBe('/payments');
    expect(defaultLandingForRole('fd')).toBe('/dashboard');
    expect(defaultLandingForRole('docrole')).toBe('/doc-tasks');
  });

  it('unknown / nullish → docrole home', () => {
    expect(defaultLandingForRole(null)).toBe('/doc-tasks');
    expect(defaultLandingForRole(undefined)).toBe('/doc-tasks');
    expect(defaultLandingForRole('admin')).toBe('/doc-tasks');
  });

  it('default landing is always within that role nav', () => {
    for (const role of ['curator', 'fd', 'docrole'] as const) {
      expect(navForRole(role).some((i) => i.to === defaultLandingForRole(role))).toBe(true);
    }
  });
});

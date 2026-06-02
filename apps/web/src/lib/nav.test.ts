/**
 * Per-role nav model (payroll-cjl). Pure, exhaustive — no DOM. The `to` paths are
 * the REAL routes registered in routeTree.gen.ts (e.g. /payments/summary,
 * /admin/users, /clients, /developers) so every sidebar link resolves to a
 * non-404 page. There is no standalone «Таймшит» item — the timesheet grid is
 * client-scoped and reached from a client card.
 *
 * Counts are pinned exactly (curator 6, fd 5, docrole 4) so adding/removing an
 * item is a conscious test edit.
 */
import { describe, expect, it } from 'vitest';
import { defaultLandingForRole, navForRole } from './nav';

/**
 * Every `to` a nav item points at, as it appears in routeTree.gen.ts fullPaths.
 * Kept in sync by `nav resolves only to real routes` below so a dead href like
 * the old `/timesheet` can never ship again.
 */
const REAL_ROUTES = new Set([
  '/payments',
  '/payments/summary',
  '/clients',
  '/projects',
  '/assignments',
  '/doc-tasks',
  '/reimbursements',
  '/dashboard',
  '/rates',
  '/admin/users',
  '/performers',
  '/developers',
  '/contractors',
]);

describe('navForRole', () => {
  it('curator → exactly the 6 curator items, in order', () => {
    const items = navForRole('curator');
    expect(items.map((i) => i.to)).toEqual([
      '/payments',
      '/clients',
      '/projects',
      '/assignments',
      '/doc-tasks',
      '/reimbursements',
    ]);
    expect(items.map((i) => i.label)).toEqual([
      'Выплаты',
      'Заказчики',
      'Проекты',
      'Настройка',
      'Документы',
      'Возмещения',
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

  it('docrole → exactly the 4 docrole items', () => {
    const items = navForRole('docrole');
    expect(items.map((i) => i.to)).toEqual([
      '/doc-tasks',
      '/performers',
      '/developers',
      '/contractors',
    ]);
    expect(items.map((i) => i.label)).toEqual([
      'Закрывающие',
      'Исполнители',
      'Разработчики',
      'Плательщики',
    ]);
  });

  it('role isolation — no cross-leak', () => {
    const fd = navForRole('fd').map((i) => i.to);
    const doc = navForRole('docrole').map((i) => i.to);
    for (const curatorOnly of ['/payments', '/projects', '/clients', '/assignments']) {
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

  it('every nav href resolves to a real route — no dead links (payroll-aaw)', () => {
    for (const role of ['curator', 'fd', 'docrole'] as const) {
      for (const item of navForRole(role)) {
        expect(REAL_ROUTES.has(item.to), `${item.to} (${item.label}) is not a real route`).toBe(
          true
        );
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

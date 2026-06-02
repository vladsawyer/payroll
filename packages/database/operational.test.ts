import { describe, expect, test } from 'bun:test';
import {
  assignmentRateHistory,
  assignments,
  docTasks,
  monthlyEntries,
  notifications,
  paymentSplits,
  reimbursements,
  timesheetEntries,
} from './schema';
import {
  checks,
  col,
  fkFor,
  hasCol,
  indexByName,
  indexes,
  tableName,
  uniqueIndexes,
} from './test-helpers';

describe('operational tables (static)', () => {
  // 1
  test('8 tables exported with spec table-names', () => {
    expect(tableName(assignments)).toBe('assignments');
    expect(tableName(assignmentRateHistory)).toBe('assignment_rate_history');
    expect(tableName(monthlyEntries)).toBe('monthly_entries');
    expect(tableName(timesheetEntries)).toBe('timesheet_entries');
    expect(tableName(docTasks)).toBe('doc_tasks');
    expect(tableName(paymentSplits)).toBe('payment_splits');
    expect(tableName(reimbursements)).toBe('reimbursements');
    expect(tableName(notifications)).toBe('notifications');
  });

  // 2 — G-10 denormalized dev_id
  test('monthly_entries denormalized dev_id (G-10) + core cols', () => {
    expect(hasCol(monthlyEntries, 'dev_id')).toBe(true);
    expect(col(monthlyEntries, 'dev_id')!.notNull).toBe(true);
    const fk = fkFor(monthlyEntries, 'dev_id')!;
    expect(fk.foreignTable).toBe('developers');
    expect(fk.onDelete).toBe('restrict');

    expect(col(monthlyEntries, 'month')!.notNull).toBe(true);
    expect(col(monthlyEntries, 'curator_user_id')!.notNull).toBe(true);
    expect(fkFor(monthlyEntries, 'curator_user_id')!.onDelete).toBe('restrict');
    expect(col(monthlyEntries, 'assignment_id')!.notNull).toBe(true);
    expect(fkFor(monthlyEntries, 'assignment_id')!.onDelete).toBe('restrict');
    expect(col(monthlyEntries, 'worked')!.getSQLType()).toBe('numeric(10, 2)');
    expect(col(monthlyEntries, 'adjustment')!.getSQLType()).toBe('numeric(20, 4)');
    expect(col(monthlyEntries, 'performer_id')!.notNull).toBe(false);
    expect(fkFor(monthlyEntries, 'performer_id')!.onDelete).toBe('restrict');
    expect(col(monthlyEntries, 'version')!.notNull).toBe(true);
    expect(col(monthlyEntries, 'version')!.default).toBe(1);
  });

  // 3
  test('monthly_entries.payment_status binds 5-val enum, explicit not_ready default', () => {
    const ps = col(monthlyEntries, 'payment_status')!;
    expect(ps.enumValues).toEqual(['not_ready', 'ready', 'deferred', 'payment_ready', 'paid']);
    expect(ps.default).toBe('not_ready');
    expect(ps.notNull).toBe(true);
  });

  // 4 — G-09 + INV-17
  test('payment_splits status 4-val; contractor/performer NOT NULL (G-09)', () => {
    const st = col(paymentSplits, 'status')!;
    expect(st.enumValues).toEqual(['not_ready', 'ready', 'payment_ready', 'paid']);
    expect(st.enumValues).not.toContain('deferred');
    for (const c of ['dev_id', 'contractor_id', 'performer_id']) {
      expect(col(paymentSplits, c)!.notNull).toBe(true);
      expect(fkFor(paymentSplits, c)!.onDelete).toBe('restrict');
    }
    expect(col(paymentSplits, 'version')!.default).toBe(1);
  });

  // 5 — INV-21 + bespoke audit
  test('reimbursements status has no ready; bespoke audit shape', () => {
    const st = col(reimbursements, 'status')!;
    expect(st.enumValues).toEqual(['pending', 'sent', 'approved', 'rejected', 'returned', 'paid']);
    expect(st.enumValues).not.toContain('ready');
    expect(st.default).toBe('pending');
    expect(col(reimbursements, 'created_by')!.notNull).toBe(true);
    expect(fkFor(reimbursements, 'created_by')!.onDelete).toBe('restrict');
    expect(fkFor(reimbursements, 'approved_by')!.onDelete).toBe('set null');
    expect(hasCol(reimbursements, 'approved_at')).toBe(true);
    expect(hasCol(reimbursements, 'updated_at')).toBe(true);
    expect(hasCol(reimbursements, 'updated_by')).toBe(true);
    expect(col(reimbursements, 'version')!.default).toBe(1);
    expect(col(reimbursements, 'charge_target')!.notNull).toBe(false);
    expect(col(reimbursements, 'category')!.notNull).toBe(true);
    expect(col(reimbursements, 'other_text')!.notNull).toBe(false);
    expect(hasCol(reimbursements, 'deleted_at')).toBe(false);
    expect(checks(reimbursements)).toContain('reimb_amount_positive');
  });

  // 6 — Tier-2 version, no deleted_at
  test('Tier-2 transactional: version, no deleted_at', () => {
    for (const t of [monthlyEntries, timesheetEntries, docTasks, paymentSplits]) {
      for (const c of ['created_at', 'updated_at', 'updated_by']) expect(hasCol(t, c)).toBe(true);
      expect(col(t, 'version')!.notNull).toBe(true);
      expect(col(t, 'version')!.default).toBe(1);
      expect(hasCol(t, 'deleted_at')).toBe(false);
    }
  });

  // 7
  test('timesheet_entries.days jsonb default {}', () => {
    const days = col(timesheetEntries, 'days')!;
    expect(days.getSQLType()).toBe('jsonb');
    expect(days.notNull).toBe(true);
    expect(days.default).toEqual({});
    expect(fkFor(timesheetEntries, 'project_id')!.onDelete).toBe('restrict');
    expect(fkFor(timesheetEntries, 'team_member_id')!.onDelete).toBe('restrict');
    expect(fkFor(timesheetEntries, 'team_member_id')!.foreignTable).toBe('project_team_members');
  });

  // 8
  test('doc_tasks columns', () => {
    expect(col(docTasks, 'doc_ready')!.enumValues).toEqual(['not_ready', 'ready']);
    expect(col(docTasks, 'doc_ready')!.default).toBe('not_ready');
    expect(col(docTasks, 'status')!.enumValues).toEqual(['pending', 'done']);
    expect(col(docTasks, 'status')!.default).toBe('pending');
    expect(col(docTasks, 'edo_signed')!.notNull).toBe(true);
    expect(col(docTasks, 'edo_signed')!.default).toBe(false);
    expect(col(docTasks, 'edo_signed_at')!.getSQLType()).toBe('date');
    expect(fkFor(docTasks, 'dev_id')!.onDelete).toBe('restrict');
    expect(fkFor(docTasks, 'curator_user_id')!.onDelete).toBe('restrict');
  });

  // 9
  test('assignments + rate_history', () => {
    const uq = uniqueIndexes(assignments).find(
      (i) => i.columns.join(',') === 'dev_id,project_id,role'
    )!;
    expect(uq).toBeDefined();
    expect(uq.isPartial).toBe(true);
    for (const c of ['project_id', 'dev_id', 'contractor_id', 'performer_id']) {
      expect(fkFor(assignments, c)!.onDelete).toBe('restrict');
    }
    expect(hasCol(assignments, 'deleted_at')).toBe(true);
    expect(fkFor(assignmentRateHistory, 'assignment_id')!.onDelete).toBe('cascade');
    expect(col(assignmentRateHistory, 'effective_from')!.getSQLType()).toBe('date');
    expect(hasCol(assignmentRateHistory, 'changed_at')).toBe(true);
    expect(hasCol(assignmentRateHistory, 'changed_by')).toBe(true);
    expect(indexByName(assignmentRateHistory, 'idx_arh_assignment_effective')).toBeDefined();
  });

  // 10 — notifications base table
  test('notifications base shape owned here', () => {
    expect(col(notifications, 'for_role')!.enumValues).toEqual(['curator', 'fd', 'docrole']);
    expect(col(notifications, 'for_role')!.notNull).toBe(true);
    expect(col(notifications, 'read_at')!.notNull).toBe(false);
    const unread = indexByName(notifications, 'idx_notif_role_unread')!;
    expect(unread).toBeDefined();
    expect(unread.isPartial).toBe(true);
  });
});

describe('UNIQUE index shapes (static)', () => {
  // 11 — INV-1
  test('INV-1 assignments unique partial', () => {
    const uq = uniqueIndexes(assignments).find(
      (i) => i.columns.join(',') === 'dev_id,project_id,role'
    )!;
    expect(uq.isPartial).toBe(true);
  });
  // 12 — INV-2
  test('INV-2 monthly_entries unique', () => {
    expect(
      uniqueIndexes(monthlyEntries).some(
        (i) => i.columns.join(',') === 'month,curator_user_id,assignment_id'
      )
    ).toBe(true);
  });
  // 13 — INV-3
  test('INV-3 timesheet_entries unique', () => {
    expect(
      uniqueIndexes(timesheetEntries).some(
        (i) => i.columns.join(',') === 'month,project_id,team_member_id'
      )
    ).toBe(true);
  });
  // 14 — INV-4
  test('INV-4 doc_tasks unique', () => {
    expect(
      uniqueIndexes(docTasks).some((i) => i.columns.join(',') === 'month,curator_user_id,dev_id')
    ).toBe(true);
  });
  // 15 — G-10 idx_me_dev_month + symmetric ps index
  test('idx_me_dev_month present (G-10); deferred partial; ps symmetric', () => {
    const dev = indexByName(monthlyEntries, 'idx_me_dev_month')!;
    expect(dev).toBeDefined();
    expect(dev.unique).toBe(false);
    expect(dev.columns.join(',')).toBe('dev_id,month');
    expect(indexByName(monthlyEntries, 'idx_me_deferred_to_month')!.isPartial).toBe(true);
    const ps = indexByName(paymentSplits, 'idx_ps_month_dev')!;
    expect(ps.columns.join(',')).toBe('month,dev_id');
    expect(indexes(paymentSplits).some((i) => i.name === 'idx_ps_status')).toBe(true);
  });
});

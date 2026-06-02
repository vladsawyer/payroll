import { describe, expect, test } from 'bun:test';
import {
  assignmentRateType,
  chargeTarget,
  docTaskReady,
  docTaskStatus,
  eventType,
  idempotencyStatus,
  jurisdiction,
  orgFormRuContractor,
  orgFormRuPerformer,
  orgFormUsContractor,
  orgFormUsPerformer,
  paymentSplitStatus,
  paymentStatus,
  rateType,
  reimbCategory,
  reimbursementStatus,
  systemAccess,
  userRole,
} from './schema';

const allEnums = {
  userRole,
  paymentStatus,
  paymentSplitStatus,
  reimbursementStatus,
  docTaskStatus,
  docTaskReady,
  jurisdiction,
  orgFormRuPerformer,
  orgFormUsPerformer,
  orgFormRuContractor,
  orgFormUsContractor,
  rateType,
  assignmentRateType,
  eventType,
  systemAccess,
  reimbCategory,
  chargeTarget,
  idempotencyStatus,
};

const expectedNames: Record<string, string> = {
  userRole: 'user_role',
  paymentStatus: 'payment_status',
  paymentSplitStatus: 'paymentsplit_status',
  reimbursementStatus: 'reimbursement_status',
  docTaskStatus: 'doc_task_status',
  docTaskReady: 'doc_task_ready',
  jurisdiction: 'jurisdiction',
  orgFormRuPerformer: 'org_form_ru_performer',
  orgFormUsPerformer: 'org_form_us_performer',
  orgFormRuContractor: 'org_form_ru_contractor',
  orgFormUsContractor: 'org_form_us_contractor',
  rateType: 'rate_type',
  assignmentRateType: 'assignment_rate_type',
  eventType: 'event_type',
  systemAccess: 'system_access',
  reimbCategory: 'reimb_category',
  chargeTarget: 'charge_target',
  idempotencyStatus: 'idempotency_status',
};

describe('pgEnum shapes (static)', () => {
  // 1
  test('all 18 enums exist & are pgEnums', () => {
    const entries = Object.entries(allEnums);
    expect(entries.length).toBe(18);
    for (const [, e] of entries) {
      expect(e).toBeDefined();
      expect(typeof e.enumName).toBe('string');
      expect(Array.isArray(e.enumValues)).toBe(true);
    }
  });

  // 2
  test('PG type names are snake_case & exact', () => {
    for (const [k, e] of Object.entries(allEnums)) {
      expect(e.enumName).toBe(expectedNames[k]);
    }
  });

  // 3
  test('payment_status = exactly 5 values incl deferred', () => {
    expect(paymentStatus.enumValues).toEqual([
      'not_ready',
      'ready',
      'deferred',
      'payment_ready',
      'paid',
    ]);
  });

  // 4 — flagship INV-17 / FINDING-011
  test('paymentsplit_status = exactly 4 values, deferred ABSENT', () => {
    expect(paymentSplitStatus.enumValues).toEqual(['not_ready', 'ready', 'payment_ready', 'paid']);
    expect(paymentSplitStatus.enumValues).not.toContain('deferred');
  });

  // 5
  test('reimbursement_status has NO ready (INV-21)', () => {
    expect(reimbursementStatus.enumValues).toEqual([
      'pending',
      'sent',
      'approved',
      'rejected',
      'returned',
      'paid',
    ]);
    expect(reimbursementStatus.enumValues).not.toContain('ready');
  });

  // 6
  test('role enum exactly {curator,fd,docrole}', () => {
    expect(userRole.enumValues).toEqual(['curator', 'fd', 'docrole']);
  });

  // 7
  test('jurisdiction exactly [RU, US]', () => {
    expect(jurisdiction.enumValues).toEqual(['RU', 'US']);
  });

  // 8 — org-form enums incl Cyrillic & spaces; contractor strict subsets
  test('org-form enum value sets (Cyrillic & spaces verbatim)', () => {
    expect(orgFormRuPerformer.enumValues).toEqual(['Самозанятый', 'ИП', 'ООО', 'ФЛ']);
    expect(orgFormUsPerformer.enumValues).toEqual(['LLC', 'Sole Proprietorship', 'INC', 'Other']);
    expect(orgFormRuContractor.enumValues).toEqual(['ИП', 'ООО']);
    expect(orgFormRuContractor.enumValues).not.toContain('Самозанятый');
    expect(orgFormRuContractor.enumValues).not.toContain('ФЛ');
    expect(orgFormUsContractor.enumValues).toEqual(['LLC', 'INC', 'Other']);
    expect(orgFormUsContractor.enumValues).not.toContain('Sole Proprietorship');
  });

  // 9
  test('remaining enums', () => {
    expect(docTaskStatus.enumValues).toEqual(['pending', 'done']);
    expect(docTaskReady.enumValues).toEqual(['not_ready', 'ready']);
    expect(rateType.enumValues).toEqual(['daily', 'hourly', 'monthly']);
    expect(assignmentRateType.enumValues).toEqual(['monthly', 'hourly']);
    expect(assignmentRateType.enumValues).not.toContain('daily');
    expect(eventType.enumValues).toEqual(['onboard', 'offboard', 'rate_change', 'note', 'access']);
    expect(systemAccess.enumValues).toEqual(['Jira', 'Claude', 'Confluence', 'Zoom']);
    expect(reimbCategory.enumValues).toEqual([
      'flight',
      'hotel',
      'food',
      'fuel',
      'equipment',
      'representation',
      'other',
    ]);
    expect(chargeTarget.enumValues).toEqual(['project', 'company']);
    expect(idempotencyStatus.enumValues).toEqual(['in_progress', 'completed']);
  });

  // 10
  test('no duplicate PG type names', () => {
    const names = Object.values(allEnums).map((e) => e.enumName);
    expect(new Set(names).size).toBe(18);
  });
});

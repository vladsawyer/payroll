import { describe, expect, test } from 'bun:test';
import {
  assignmentRateTypeEnum,
  chargeTargetEnum,
  docTaskReadyEnum,
  docTaskStatusEnum,
  emailStatusEnum,
  eventTypeEnum,
  idempotencyStatusEnum,
  jurisdictionEnum,
  orgFormRuContractorEnum,
  orgFormRuPerformerEnum,
  orgFormUsContractorEnum,
  orgFormUsPerformerEnum,
  paymentSplitStatusEnum,
  paymentStatusEnum,
  rateTypeEnum,
  reimbCategoryEnum,
  reimbursementStatusEnum,
  roleEnum,
  systemAccessEnum,
} from './enums';

type AnyEnum = {
  options: readonly string[];
  parse: (x: unknown) => unknown;
  safeParse: (x: unknown) => { success: boolean };
};

// Verbatim ordered value sets mirroring packages/database/schema.ts pgEnums (lockstep contract).
const EXPECTED: Record<string, { enum: AnyEnum; values: string[] }> = {
  user_role: { enum: roleEnum, values: ['curator', 'fd', 'docrole'] },
  payment_status: {
    enum: paymentStatusEnum,
    values: ['not_ready', 'ready', 'deferred', 'payment_ready', 'paid'],
  },
  paymentsplit_status: {
    enum: paymentSplitStatusEnum,
    values: ['not_ready', 'ready', 'payment_ready', 'paid'],
  },
  reimbursement_status: {
    enum: reimbursementStatusEnum,
    values: ['pending', 'sent', 'approved', 'rejected', 'returned', 'paid'],
  },
  doc_task_status: { enum: docTaskStatusEnum, values: ['pending', 'done'] },
  doc_task_ready: { enum: docTaskReadyEnum, values: ['not_ready', 'ready'] },
  jurisdiction: { enum: jurisdictionEnum, values: ['RU', 'US'] },
  org_form_ru_performer: {
    enum: orgFormRuPerformerEnum,
    values: ['Самозанятый', 'ИП', 'ООО', 'ФЛ'],
  },
  org_form_us_performer: {
    enum: orgFormUsPerformerEnum,
    values: ['LLC', 'Sole Proprietorship', 'INC', 'Other'],
  },
  org_form_ru_contractor: { enum: orgFormRuContractorEnum, values: ['ИП', 'ООО'] },
  org_form_us_contractor: { enum: orgFormUsContractorEnum, values: ['LLC', 'INC', 'Other'] },
  rate_type: { enum: rateTypeEnum, values: ['daily', 'hourly', 'monthly'] },
  assignment_rate_type: { enum: assignmentRateTypeEnum, values: ['monthly', 'hourly'] },
  event_type: {
    enum: eventTypeEnum,
    values: ['onboard', 'offboard', 'rate_change', 'note', 'access'],
  },
  system_access: { enum: systemAccessEnum, values: ['Jira', 'Claude', 'Confluence', 'Zoom'] },
  reimb_category: {
    enum: reimbCategoryEnum,
    values: ['flight', 'hotel', 'food', 'fuel', 'equipment', 'representation', 'other'],
  },
  charge_target: { enum: chargeTargetEnum, values: ['project', 'company'] },
  idempotency_status: { enum: idempotencyStatusEnum, values: ['in_progress', 'completed'] },
  email_status: { enum: emailStatusEnum, values: ['none', 'pending', 'sent', 'failed'] },
};

describe('A1: every enum accepts each documented value', () => {
  for (const [name, { enum: e, values }] of Object.entries(EXPECTED)) {
    test(name, () => {
      for (const v of values) {
        expect(e.parse(v)).toBe(v);
      }
    });
  }
});

describe('A2: every enum rejects an out-of-set value', () => {
  for (const [name, { enum: e }] of Object.entries(EXPECTED)) {
    test(name, () => {
      const res = e.safeParse('__nope__');
      expect(res.success).toBe(false);
    });
  }
});

describe('A3: paymentSplitStatus rejects `deferred` (INV-17), paymentStatus accepts it', () => {
  test('split rejects deferred', () => {
    expect(paymentSplitStatusEnum.safeParse('deferred').success).toBe(false);
  });
  test('payment accepts deferred', () => {
    expect(paymentStatusEnum.safeParse('deferred').success).toBe(true);
  });
  test('the two status enums are distinct objects', () => {
    expect(paymentSplitStatusEnum).not.toBe(paymentStatusEnum as never);
  });
});

describe('A4: payment_status 5 values incl deferred; paymentsplit_status 4 excl deferred', () => {
  test('payment_status', () => {
    expect(paymentStatusEnum.options.length).toBe(5);
    expect(([...paymentStatusEnum.options] as string[]).sort()).toEqual(
      ['not_ready', 'ready', 'deferred', 'payment_ready', 'paid'].sort()
    );
  });
  test('paymentsplit_status', () => {
    expect(paymentSplitStatusEnum.options.length).toBe(4);
    expect(([...paymentSplitStatusEnum.options] as string[]).sort()).toEqual(
      ['not_ready', 'ready', 'payment_ready', 'paid'].sort()
    );
    expect(paymentSplitStatusEnum.options as readonly string[]).not.toContain('deferred');
  });
});

describe('A5: userRole is exactly {curator,fd,docrole}', () => {
  test('set', () => {
    expect(([...roleEnum.options] as string[]).sort()).toEqual(['curator', 'docrole', 'fd']);
  });
  test('rejects admin and empty', () => {
    expect(roleEnum.safeParse('admin').success).toBe(false);
    expect(roleEnum.safeParse('').success).toBe(false);
  });
});

describe('A6: reimbursementStatus excludes `ready` (INV-21)', () => {
  test('rejects ready', () => {
    expect(reimbursementStatusEnum.safeParse('ready').success).toBe(false);
  });
  test('set-equals the 6', () => {
    expect(reimbursementStatusEnum.options).toEqual([
      'pending',
      'sent',
      'approved',
      'rejected',
      'returned',
      'paid',
    ]);
  });
});

describe('A7: Cyrillic org-form values parse verbatim', () => {
  test('ru performer', () => {
    for (const v of ['Самозанятый', 'ИП', 'ООО', 'ФЛ'] as const) {
      expect(orgFormRuPerformerEnum.parse(v)).toBe(v);
    }
    expect(orgFormRuPerformerEnum.safeParse('OOO').success).toBe(false); // Latin look-alike
  });
  test('ru contractor (strict subset, no Самозанятый/ФЛ)', () => {
    expect(orgFormRuContractorEnum.parse('ИП')).toBe('ИП');
    expect(orgFormRuContractorEnum.parse('ООО')).toBe('ООО');
    expect(orgFormRuContractorEnum.safeParse('Самозанятый').success).toBe(false);
    expect(orgFormRuContractorEnum.safeParse('ФЛ').success).toBe(false);
  });
});

describe('A8: US org-form value with space parses', () => {
  test('Sole Proprietorship', () => {
    expect(orgFormUsPerformerEnum.parse('Sole Proprietorship')).toBe('Sole Proprietorship');
  });
  test('us contractor has no Sole Proprietorship', () => {
    expect(orgFormUsContractorEnum.safeParse('Sole Proprietorship').success).toBe(false);
  });
});

describe('A9: enum option order matches the Drizzle pgEnum tuple order', () => {
  for (const [name, { enum: e, values }] of Object.entries(EXPECTED)) {
    test(name, () => {
      expect(e.options).toEqual(values);
    });
  }
});

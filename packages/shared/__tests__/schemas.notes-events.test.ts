import { describe, expect, test } from 'bun:test';
import {
  createNoteInput,
  eventsQueryInput,
  eventTypeEnum,
  projectTeamEventSelectSchema,
  updateNoteInput,
} from '../index';

/** payroll-w55 TDD section A — notes + append-only events feed contracts. */

describe('eventTypeEnum (A1)', () => {
  test('accepts exactly the five types; rejects others', () => {
    for (const t of ['onboard', 'offboard', 'rate_change', 'note', 'access']) {
      expect(eventTypeEnum.parse(t)).toBe(t as never);
    }
    expect(() => eventTypeEnum.parse('comment')).toThrow();
  });
});

describe('note inputs (A2)', () => {
  test('createNoteInput = { date, text } (valid date, non-empty text)', () => {
    const parsed = createNoteInput.parse({ date: '2026-05-01', text: 'Hello' });
    expect(parsed.text).toBe('Hello');
    expect(() => createNoteInput.parse({ date: 'bad', text: 'x' })).toThrow();
    expect(() => createNoteInput.parse({ date: '2026-05-01', text: '' })).toThrow();
  });

  test('updateNoteInput partial (date?, text?)', () => {
    expect(updateNoteInput.parse({})).toEqual({});
    expect(updateNoteInput.parse({ text: 'New' }).text).toBe('New');
  });
});

describe('event read shape + query (A3)', () => {
  test('projectTeamEventSelectSchema has nullable created_by', () => {
    const row = projectTeamEventSelectSchema.parse({
      id: 'e1',
      memberId: 'm1',
      date: '2026-05-01',
      eventType: 'note',
      text: null,
      createdAt: '2026-05-01T00:00:00.000Z',
      createdBy: null,
    });
    expect(row.createdBy).toBeNull();
  });

  test('eventsQueryInput = optional { type? } constrained to eventTypeEnum', () => {
    expect(eventsQueryInput.parse({})).toEqual({});
    expect(eventsQueryInput.parse({ type: 'note' }).type).toBe('note');
    expect(() => eventsQueryInput.parse({ type: 'bogus' })).toThrow();
  });
});

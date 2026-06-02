import { projectTeamEvents } from '@payrollinc/database/schema';
import type { EventType } from '@payrollinc/shared';
import type { DbHandle } from '../lib/guards';

/**
 * Shared append-only event-feed writer for `project_team_events` (F-07..F-09).
 *
 * SINGLE SOURCE — every producer writes member events through this one helper so
 * the feed stays consistent: payroll-dfn (onboard/offboard/rate_change),
 * payroll-i9j (access), payroll-w55 (note). Tier-3 append-only: events are only
 * ever INSERTed (never updated/deleted), even when a source note is later
 * edited/deleted.
 *
 * `createdBy` is nullable (SET NULL on user delete / system events). The first
 * arg is a `tx | db` handle so producers can append inside their own
 * transaction (addMember/changeMemberRate/createNote all do).
 */

export type AppendMemberEventArgs = {
  date: string; // YYYY-MM-DD business date
  eventType: EventType;
  text?: string | null;
  createdBy?: string | null;
};

export async function appendMemberEvent(
  handle: DbHandle,
  memberId: string,
  args: AppendMemberEventArgs
): Promise<{ id: string }> {
  const id = crypto.randomUUID();
  await handle.insert(projectTeamEvents).values({
    id,
    memberId,
    date: args.date,
    eventType: args.eventType,
    text: args.text ?? null,
    createdBy: args.createdBy ?? null,
  });
  return { id };
}

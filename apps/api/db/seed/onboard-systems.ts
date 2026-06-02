import { onboardSystems } from '@payrollinc/database/schema';
import { db } from '../../db';

/**
 * Tier-4 seed of the fixed onboarding systems (F-08 / payroll-i9j).
 *
 * The fixed-list GUARANTEE is the `system_access` pgEnum on
 * `project_team_system_access.system`; `onboard_systems` is the lookup table for
 * UI option lists. Idempotent (`ON CONFLICT (value) DO NOTHING`) so it can run
 * alongside the foundation Tier-4 seed runner (payroll-3hm) without duplicating.
 */

export const ONBOARD_SYSTEMS = ['Jira', 'Claude', 'Confluence', 'Zoom'] as const;

export async function seedOnboardSystems(): Promise<void> {
  await db
    .insert(onboardSystems)
    .values(ONBOARD_SYSTEMS.map((value) => ({ value })))
    .onConflictDoNothing();
}

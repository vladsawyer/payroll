import type { Jurisdiction } from './enums';

/**
 * The SINGLE source for a contractor's display name (FINDING-008 / UR-11).
 *
 * A contractor is exactly one jurisdiction (RU XOR US, INV-13), so the display
 * name comes from the active jurisdiction's name column: `companyName` for RU,
 * `usCompanyName` for US. When the active name is null, fall back to the org
 * form + a short id so the label is never empty/undefined. NEVER inline this
 * ternary elsewhere — API responses (assignments, splits, contracts pickers)
 * and the web both call this so labels are identical everywhere.
 */
export interface DisplayableContractor {
  id: string;
  jurisdiction: Jurisdiction;
  companyName?: string | null;
  usCompanyName?: string | null;
  orgForm?: string | null;
  usOrgForm?: string | null;
}

export function displayContractor(c: DisplayableContractor): string {
  if (c.jurisdiction === 'RU') {
    if (c.companyName) return c.companyName;
    return fallback(c.orgForm, c.id);
  }
  if (c.usCompanyName) return c.usCompanyName;
  return fallback(c.usOrgForm, c.id);
}

function fallback(orgForm: string | null | undefined, id: string): string {
  const short = id.slice(0, 8);
  return orgForm ? `${orgForm} ${short}` : `Плательщик ${short}`;
}

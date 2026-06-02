import { describe, expect, test } from 'bun:test';
import {
  clientRoles,
  clients,
  projects,
  projectTeamEvents,
  projectTeamMembers,
  projectTeamNotes,
  projectTeamRateHistory,
  projectTeamSystemAccess,
  session,
  user,
} from './schema';
import {
  checks,
  col,
  fkFor,
  foreignKeys,
  hasCol,
  indexByName,
  indexes,
  tableName,
  uniqueIndexes,
} from './test-helpers';

describe('user extension (static)', () => {
  // 1
  test('user has admin-plugin columns, NOT is_active', () => {
    for (const c of ['role', 'banned', 'ban_reason', 'ban_expires', 'updated_by', 'deleted_at']) {
      expect(hasCol(user, c)).toBe(true);
    }
    expect(hasCol(user, 'is_active')).toBe(false);
    expect(hasCol(user, 'last_login_at')).toBe(false);
    const role = col(user, 'role')!;
    expect(role.notNull).toBe(true);
    expect(role.default).toBe('docrole');
  });

  // 2
  test('user.role uses the user_role pgEnum', () => {
    const role = col(user, 'role')!;
    expect(role.enumValues).toEqual(['curator', 'fd', 'docrole']);
  });

  // 3
  test('user.updated_by self-FK is SET NULL', () => {
    const fk = fkFor(user, 'updated_by')!;
    expect(fk.foreignColumns).toEqual(['id']);
    expect(fk.foreignTable).toBe('user');
    expect(fk.onDelete).toBe('set null');
  });

  // 4
  test('session.impersonated_by present; session.userId stays cascade', () => {
    expect(hasCol(session, 'impersonated_by')).toBe(true);
    expect(fkFor(session, 'user_id')!.onDelete).toBe('cascade');
  });
});

describe('hierarchy tables (static)', () => {
  const tables = {
    clients,
    clientRoles,
    projects,
    projectTeamMembers,
    projectTeamRateHistory,
    projectTeamSystemAccess,
    projectTeamNotes,
    projectTeamEvents,
  };
  const expectedTableNames: Record<string, string> = {
    clients: 'clients',
    clientRoles: 'client_roles',
    projects: 'projects',
    projectTeamMembers: 'project_team_members',
    projectTeamRateHistory: 'project_team_rate_history',
    projectTeamSystemAccess: 'project_team_system_access',
    projectTeamNotes: 'project_team_notes',
    projectTeamEvents: 'project_team_events',
  };

  // 5
  test('all 8 hierarchy tables exported with spec table-names', () => {
    for (const [k, t] of Object.entries(tables)) {
      expect(tableName(t)).toBe(expectedTableNames[k]);
    }
  });

  // 6 — INV-5
  test('client_roles UNIQUE(client_id, role_name)', () => {
    const uq = uniqueIndexes(clientRoles);
    expect(uq.some((i) => i.columns.join(',') === 'client_id,role_name')).toBe(true);
  });

  // 7 — INV-50
  test('project_team_members.curator_user_id NOT NULL + RESTRICT FK', () => {
    expect(col(projectTeamMembers, 'curator_user_id')!.notNull).toBe(true);
    expect(fkFor(projectTeamMembers, 'curator_user_id')!.onDelete).toBe('restrict');
  });

  // 8 — INV-35
  test('all user-FKs are RESTRICT except audit pointers', () => {
    const audit = new Set(['updated_by', 'changed_by']);
    for (const t of Object.values(tables)) {
      for (const fk of foreignKeys(t)) {
        if (fk.foreignTable !== 'user') continue;
        const local = fk.columns[0];
        expect(fk.onDelete).not.toBe('cascade');
        if (audit.has(local)) {
          expect(fk.onDelete).toBe('set null');
        } else if (local === 'created_by' && tableName(t) === 'project_team_events') {
          expect(fk.onDelete).toBe('set null');
        } else {
          expect(fk.onDelete).toBe('restrict');
        }
      }
    }
    // project_team_notes.created_by is RESTRICT
    expect(fkFor(projectTeamNotes, 'created_by')!.onDelete).toBe('restrict');
  });

  // 9
  test('history-child -> member FKs ARE cascade', () => {
    for (const t of [
      projectTeamRateHistory,
      projectTeamSystemAccess,
      projectTeamNotes,
      projectTeamEvents,
    ]) {
      const fk = fkFor(t, 'member_id')!;
      expect(fk.foreignTable).toBe('project_team_members');
      expect(fk.onDelete).toBe('cascade');
    }
  });

  // 10 — audit-column tiers
  test('audit-column tiers', () => {
    for (const t of [clients, projects]) {
      for (const c of ['created_at', 'updated_at', 'updated_by', 'deleted_at']) {
        expect(hasCol(t, c)).toBe(true);
      }
    }
    for (const c of ['created_at', 'updated_at', 'updated_by']) {
      expect(hasCol(clientRoles, c)).toBe(true);
    }
    expect(hasCol(clientRoles, 'deleted_at')).toBe(false);

    // Tier-3 history: changed_at/changed_by, no updated_*/deleted_at
    expect(hasCol(projectTeamRateHistory, 'changed_at')).toBe(true);
    expect(hasCol(projectTeamRateHistory, 'changed_by')).toBe(true);
    expect(hasCol(projectTeamRateHistory, 'updated_at')).toBe(false);
    expect(hasCol(projectTeamRateHistory, 'deleted_at')).toBe(false);

    // project_team_members: created_at/updated_at/updated_by + version, + deleted_at (master)
    for (const c of ['created_at', 'updated_at', 'updated_by', 'version']) {
      expect(hasCol(projectTeamMembers, c)).toBe(true);
    }
    expect(col(projectTeamMembers, 'version')!.default).toBe(1);
  });

  // 11
  test('subprojects is jsonb; version default 1', () => {
    expect(col(projects, 'subprojects')!.getSQLType()).toBe('jsonb');
    expect(col(projects, 'subprojects')!.notNull).toBe(false);
    expect(col(projectTeamMembers, 'version')!.default).toBe(1);
  });

  // 12 — partial-unique index shapes
  test('partial-unique / partial index shapes', () => {
    // INV-8: UNIQUE(member_id, system) WHERE revoked_date IS NULL
    const ptsaUq = uniqueIndexes(projectTeamSystemAccess).find(
      (i) => i.columns.join(',') === 'member_id,system'
    )!;
    expect(ptsaUq).toBeDefined();
    expect(ptsaUq.isPartial).toBe(true);

    // clients/projects curator indexes are partial WHERE deleted_at IS NULL
    expect(indexByName(clients, 'idx_clients_curator')!.isPartial).toBe(true);
    expect(indexByName(projects, 'idx_projects_client')!.isPartial).toBe(true);
  });

  test('no forcing CHECK on client_roles besides rate >= 0', () => {
    expect(checks(clientRoles)).toContain('client_roles_rate_nonneg');
  });

  test('idx_user_role exists on user', () => {
    expect(indexes(user).some((i) => i.name === 'idx_user_role')).toBe(true);
  });
});

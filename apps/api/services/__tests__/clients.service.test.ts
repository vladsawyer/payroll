import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  clientRoles,
  clients,
  developers,
  projects,
  projectTeamMembers,
  user,
} from '@payrollinc/database/schema';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { ServiceError } from '../../lib/errors';
import {
  createClient,
  createClientRole,
  deleteClientRole,
  getClient,
  listClientRoles,
  listClients,
  roleInUseMessage,
  softDeleteClient,
  updateClient,
  updateClientRole,
} from '../clients';

const reg = {
  members: [] as string[],
  roles: [] as string[],
  projects: [] as string[],
  clients: [] as string[],
  developers: [] as string[],
  users: [] as string[],
};

async function seedUser(): Promise<string> {
  const uid = crypto.randomUUID();
  await db.insert(user).values({
    id: uid,
    name: 'Curator',
    email: `${uid}@ex.test`,
    emailVerified: false,
    role: 'curator',
  });
  reg.users.push(uid);
  return uid;
}

let userId: string;
beforeEach(async () => {
  userId = await seedUser();
});

afterEach(async () => {
  if (reg.members.length)
    await db
      .delete(projectTeamMembers)
      .where(inArray(projectTeamMembers.id, reg.members.splice(0)));
  if (reg.roles.length)
    await db.delete(clientRoles).where(inArray(clientRoles.id, reg.roles.splice(0)));
  if (reg.projects.length)
    await db.delete(projects).where(inArray(projects.id, reg.projects.splice(0)));
  if (reg.clients.length)
    await db.delete(clients).where(inArray(clients.id, reg.clients.splice(0)));
  if (reg.developers.length)
    await db.delete(developers).where(inArray(developers.id, reg.developers.splice(0)));
  if (reg.users.length) await db.delete(user).where(inArray(user.id, reg.users.splice(0)));
});

async function makeClient(name = 'Acme', extra: Record<string, unknown> = {}) {
  const c = await createClient({ name, ...extra }, userId);
  reg.clients.push(c.id);
  return c;
}

async function seedDev(): Promise<string> {
  const did = crypto.randomUUID();
  await db.insert(developers).values({ id: did, name: 'Dev', updatedBy: userId });
  reg.developers.push(did);
  return did;
}

async function seedProject(clientId: string): Promise<string> {
  const pid = crypto.randomUUID();
  await db
    .insert(projects)
    .values({ id: pid, clientId, curatorUserId: userId, name: 'P', updatedBy: userId });
  reg.projects.push(pid);
  return pid;
}

/** Seed a project_team_member referencing a client role (for the delete-role guard). */
async function seedMember(
  projectId: string,
  clientRoleId: string,
  opts: { deleted?: boolean } = {}
): Promise<string> {
  const did = await seedDev();
  const mid = crypto.randomUUID();
  await db.insert(projectTeamMembers).values({
    id: mid,
    projectId,
    devId: did,
    clientRoleId,
    curatorUserId: userId,
    startDate: '2026-01-01',
    rate: '100',
    rateType: 'daily',
    rateCurrency: 'USD',
    rateEffectiveFrom: '2026-01-01',
    updatedBy: userId,
    ...(opts.deleted ? { deletedAt: new Date() } : {}),
  });
  reg.members.push(mid);
  return mid;
}

describe('createClient (B6)', () => {
  test('sets curator_user_id=self even if a different id is passed; persists fields; audit stamped; deleted_at null', async () => {
    const c = await createClient(
      // biome-ignore lint/suspicious/noExplicitAny: injecting a server-set field to prove it is ignored
      { name: 'Acme', default_currency: 'USD', curator_user_id: 'evil' } as any,
      userId
    );
    reg.clients.push(c.id);
    expect(c.curatorUserId).toBe(userId);
    expect(c.defaultCurrency).toBe('USD');
    expect(c.updatedBy).toBe(userId);
    expect(c.deletedAt).toBeNull();
  });
});

describe('listClients (B7)', () => {
  test('returns only live rows ordered by name; soft-deleted absent', async () => {
    const b = await makeClient('Bravo');
    await makeClient('Alpha');
    await softDeleteClient(b.id, userId);
    const rows = await listClients();
    const names = rows.map((r) => r.name);
    expect(names).not.toContain('Bravo');
    const a = names.indexOf('Alpha');
    expect(a).toBeGreaterThanOrEqual(0);
    // ordered by name ascending
    const onlyMine = names.filter((n) => n === 'Alpha' || n === 'Bravo');
    expect(onlyMine).toEqual(['Alpha']);
  });
});

describe('getClient (B8)', () => {
  test('returns a live row; undefined for missing and soft-deleted', async () => {
    const c = await makeClient('Live');
    expect((await getClient(c.id))?.id).toBe(c.id);
    expect(await getClient('nope')).toBeUndefined();
    await softDeleteClient(c.id, userId);
    expect(await getClient(c.id)).toBeUndefined();
  });
});

describe('updateClient (B9)', () => {
  test('applies patch, stamps updated_by; does not resurrect deleted', async () => {
    const c = await makeClient('Old');
    const updated = await updateClient(c.id, { name: 'New', description: 'd' }, userId);
    expect(updated?.name).toBe('New');
    expect(updated?.description).toBe('d');
    await softDeleteClient(c.id, userId);
    const after = await updateClient(c.id, { name: 'Zombie' }, userId);
    expect(after).toBeUndefined();
  });
});

describe('client roles (B10/B11)', () => {
  test('createClientRole persists exact string rate; listClientRoles scoped', async () => {
    const c = await makeClient();
    const role = await createClientRole(
      c.id,
      { role_name: 'Dev', rate_type: 'daily', rate: '1200.5000', currency: 'USD' },
      userId
    );
    reg.roles.push(role.id);
    expect(role.rate).toBe('1200.5000');
    expect(role.roleName).toBe('Dev');

    const other = await makeClient('Other');
    const r2 = await createClientRole(
      other.id,
      { role_name: 'QA', rate_type: 'hourly', rate: '50', currency: 'USD' },
      userId
    );
    reg.roles.push(r2.id);

    const list = await listClientRoles(c.id);
    expect(list.map((r) => r.roleName)).toEqual(['Dev']);
  });
});

describe('INV-5 duplicate role_name → 422 (B12)', () => {
  test('second role with same name same client throws 422; same name under other client OK', async () => {
    const c = await makeClient();
    const r1 = await createClientRole(
      c.id,
      { role_name: 'Dev', rate_type: 'daily', rate: '100', currency: 'USD' },
      userId
    );
    reg.roles.push(r1.id);

    let err: unknown;
    try {
      await createClientRole(
        c.id,
        { role_name: 'Dev', rate_type: 'daily', rate: '200', currency: 'USD' },
        userId
      );
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ServiceError);
    expect((err as ServiceError).status).toBe(422);
    expect((err as Error).message).toBe('Роль с таким именем уже существует у заказчика');

    // same role_name under a DIFFERENT client succeeds (uniqueness is per client)
    const other = await makeClient('Other');
    const r2 = await createClientRole(
      other.id,
      { role_name: 'Dev', rate_type: 'daily', rate: '100', currency: 'USD' },
      userId
    );
    reg.roles.push(r2.id);
    expect(r2.roleName).toBe('Dev');
  });
});

describe('updateClientRole (B13)', () => {
  test('edits tariff; rename colliding with sibling → 422', async () => {
    const c = await makeClient();
    const a = await createClientRole(
      c.id,
      { role_name: 'A', rate_type: 'daily', rate: '100', currency: 'USD' },
      userId
    );
    const b = await createClientRole(
      c.id,
      { role_name: 'B', rate_type: 'daily', rate: '100', currency: 'USD' },
      userId
    );
    reg.roles.push(a.id, b.id);

    const edited = await updateClientRole(b.id, { rate: '999', rate_type: 'hourly' }, userId);
    // numeric(20,4) pads to scale 4 on read
    expect(edited?.rate).toBe('999.0000');
    expect(edited?.rateType).toBe('hourly');

    let err: unknown;
    try {
      await updateClientRole(b.id, { role_name: 'A' }, userId);
    } catch (e) {
      err = e;
    }
    expect((err as ServiceError)?.status).toBe(422);
  });
});

describe('deleteClientRole guard (B14/B15)', () => {
  test('role with no active assignment hard-deletes', async () => {
    const c = await makeClient();
    const role = await createClientRole(
      c.id,
      { role_name: 'Dev', rate_type: 'daily', rate: '100', currency: 'USD' },
      userId
    );
    reg.roles.push(role.id);
    await deleteClientRole(role.id, userId);
    const list = await listClientRoles(c.id);
    expect(list.find((r) => r.id === role.id)).toBeUndefined();
  });

  test('role with active assignment → 422; soft-deleted assignment allows delete', async () => {
    const c = await makeClient();
    const role = await createClientRole(
      c.id,
      { role_name: 'Dev', rate_type: 'daily', rate: '100', currency: 'USD' },
      userId
    );
    reg.roles.push(role.id);
    const pid = await seedProject(c.id);
    await seedMember(pid, role.id);

    let err: unknown;
    try {
      await deleteClientRole(role.id, userId);
    } catch (e) {
      err = e;
    }
    expect((err as ServiceError)?.status).toBe(422);
    expect((err as Error).message).toBe(roleInUseMessage);
    expect((await listClientRoles(c.id)).find((r) => r.id === role.id)).toBeTruthy();

    // Edge: a role whose only assignment is soft-deleted CAN be deleted.
    const role2 = await createClientRole(
      c.id,
      { role_name: 'Dev2', rate_type: 'daily', rate: '100', currency: 'USD' },
      userId
    );
    reg.roles.push(role2.id);
    await seedMember(pid, role2.id, { deleted: true });
    await deleteClientRole(role2.id, userId);
    expect((await listClientRoles(c.id)).find((r) => r.id === role2.id)).toBeUndefined();
  });
});

describe('softDeleteClient (B16/B17)', () => {
  test('sets deleted_at; vanishes from listClients but resolvable internally', async () => {
    const c = await makeClient('ToDelete');
    await softDeleteClient(c.id, userId);
    expect((await listClients()).find((r) => r.id === c.id)).toBeUndefined();
    const [raw] = await db.select().from(clients).where(eq(clients.id, c.id));
    expect(raw.deletedAt).not.toBeNull();
    expect(raw.updatedBy).toBe(userId);
  });

  test('client with active project → 422; only-soft-deleted project → allowed', async () => {
    const c = await makeClient('HasProj');
    const pid = await seedProject(c.id);

    let err: unknown;
    try {
      await softDeleteClient(c.id, userId);
    } catch (e) {
      err = e;
    }
    expect((err as ServiceError)?.status).toBe(422);

    // soft-delete the project, then the client delete is allowed
    await db.update(projects).set({ deletedAt: new Date() }).where(eq(projects.id, pid));
    await softDeleteClient(c.id, userId);
    expect((await listClients()).find((r) => r.id === c.id)).toBeUndefined();
  });
});

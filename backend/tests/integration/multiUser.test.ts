/**
 * The two-agent scenario against a REAL database.
 *
 * Karthik owns 8 leads, Divya owns 20, 4 are unassigned, and Priya (manager)
 * sees all 32. Everything here goes through the real SQL, which is where
 * own-only visibility actually lives: the row filter becomes a WHERE clause,
 * so both the rows AND the total count must come back scoped.
 *
 * Skips without TEST_DATABASE_URL, like the rest of tests/integration.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getEntity } from '../../src/config/index.js';
import type { Actor } from '../../src/middleware/rbac.js';
import * as crud from '../../src/services/crud.js';
import {
  createUser,
  setupDatabase,
  teardownDatabase,
  truncateAll,
  TEST_DB,
  type TestUser,
} from './helpers.js';

const run = TEST_DB ? describe : describe.skip;

run('two agents, one database, own-only visibility', () => {
  let priya: TestUser;
  let karthik: TestUser;
  let divya: TestUser;
  let divyasLeadId: string;
  let karthiksLeadId: string;

  const gym = () => getEntity('gym-lead')!;
  const as = (u: TestUser): Actor & { name?: string } => ({
    id: u.id,
    role: u.role,
    name: u.name,
  });

  async function seed(owner: TestUser | null, count: number, phoneBase: number) {
    const ids: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const row = await crud.create(gym(), as(priya), {
        full_name: `Lead ${phoneBase + i}`,
        phone: `+91900000${phoneBase + i}`,
        interested_in: 'membership',
        ...(owner ? { owner_id: owner.id } : {}),
      });
      ids.push(row.id);
    }
    return ids;
  }

  beforeAll(async () => {
    await setupDatabase();
  }, 60_000);

  afterAll(async () => {
    await teardownDatabase();
  });

  beforeEach(async () => {
    await truncateAll();
    priya = await createUser('priya@test.local', 'manager', 'Priya');
    karthik = await createUser('karthik@test.local', 'agent', 'Karthik');
    divya = await createUser('divya@test.local', 'agent', 'Divya');

    karthiksLeadId = (await seed(karthik, 8, 7001))[0];
    divyasLeadId = (await seed(divya, 20, 7101))[0];
    await seed(null, 4, 7201);
  }, 60_000);

  // --- who sees what -------------------------------------------------------

  it('Karthik sees exactly his 8, in the rows AND the total', async () => {
    const page = await crud.list(gym(), as(karthik), { pageSize: 100 });
    expect(page.total).toBe(8);
    expect(page.rows).toHaveLength(8);
    expect(new Set(page.rows.map((r) => r.owner_id))).toEqual(new Set([karthik.id]));
  });

  it('Divya sees exactly her 20', async () => {
    const page = await crud.list(gym(), as(divya), { pageSize: 100 });
    expect(page.total).toBe(20);
    expect(new Set(page.rows.map((r) => r.owner_id))).toEqual(new Set([divya.id]));
  });

  it('Priya (manager) sees all 32, including the 4 unassigned', async () => {
    const page = await crud.list(gym(), as(priya), { pageSize: 100 });
    expect(page.total).toBe(32);
    expect(page.rows.filter((r) => r.owner_id === null)).toHaveLength(4);
  });

  it('pagination keeps the scoped total', async () => {
    const page = await crud.list(gym(), as(divya), { page: 1, pageSize: 5 });
    expect(page.rows).toHaveLength(5);
    expect(page.total).toBe(20);
  });

  // --- the ways around the filter that must not work ------------------------

  it("Karthik opening Divya's lead gets 404, not 403", async () => {
    await expect(crud.get(gym(), as(karthik), divyasLeadId)).rejects.toMatchObject({
      status: 404,
    });
  });

  it("Karthik cannot edit Divya's lead", async () => {
    await expect(
      crud.update(gym(), as(karthik), divyasLeadId, { full_name: 'Hijacked' }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('filtering by owner = Divya shows Karthik nothing', async () => {
    const page = await crud.list(gym(), as(karthik), { ownerId: divya.id });
    expect(page.total).toBe(0);
  });

  it("searching for one of Divya's leads by name shows Karthik nothing", async () => {
    const page = await crud.list(gym(), as(karthik), { search: 'Lead 7101' });
    expect(page.total).toBe(0);
  });

  it("Divya opening Karthik's lead gets 404", async () => {
    await expect(crud.get(gym(), as(divya), karthiksLeadId)).rejects.toMatchObject({
      status: 404,
    });
  });

  // --- ownership changes ---------------------------------------------------

  it('a lead Karthik creates with no owner is his, and stays visible to him', async () => {
    const created = await crud.create(gym(), as(karthik), {
      full_name: 'Walk-in Test',
      phone: '+919000007999',
      interested_in: 'day_pass',
    });
    expect(created.owner_id).toBe(karthik.id);

    const page = await crud.list(gym(), as(karthik), { pageSize: 100 });
    expect(page.total).toBe(9);
  });

  it("handing a lead to Divya moves it out of Karthik's view and into hers", async () => {
    await crud.update(gym(), as(karthik), karthiksLeadId, { owner_id: divya.id });

    expect((await crud.list(gym(), as(karthik), { pageSize: 100 })).total).toBe(7);
    expect((await crud.list(gym(), as(divya), { pageSize: 100 })).total).toBe(21);
  });
});

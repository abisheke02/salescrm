/**
 * Integration tests — real PostgreSQL, real SQL.
 *
 * Runs only when TEST_DATABASE_URL is set; otherwise the whole file skips and
 * says so. Every query in services/crud.ts is untested until this runs, so this
 * is the highest-value gap in the project.
 *
 *   createdb visionnex_crm_test
 *   TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/visionnex_crm_test npm test
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getEntity } from '../../src/config/index.js';
import { query } from '../../src/db/index.js';
import { ForbiddenError, type Actor } from '../../src/middleware/rbac.js';
import * as crud from '../../src/services/crud.js';
import { TransitionError } from '../../src/services/transitions.js';
import {
  createUser,
  setupDatabase,
  teardownDatabase,
  truncateAll,
  TEST_DB,
  type TestUser,
} from './helpers.js';

const run = TEST_DB ? describe : describe.skip;

if (!TEST_DB) {
  // eslint-disable-next-line no-console
  console.log(
    '\n  integration tests SKIPPED — set TEST_DATABASE_URL to run them.' +
      '\n  Every SQL path in crud.ts is unverified until you do.\n',
  );
}

run('crud against a real database', () => {
  let admin: TestUser;
  let agentA: TestUser;
  let agentB: TestUser;

  const config = () => getEntity('gym-lead')!;
  const asActor = (u: TestUser): Actor & { name?: string } => ({
    id: u.id,
    role: u.role,
    name: u.name,
  });

  beforeAll(async () => {
    await setupDatabase();
  }, 60_000);

  afterAll(async () => {
    await teardownDatabase();
  });

  beforeEach(async () => {
    await truncateAll();
    admin = await createUser('admin@test.local', 'admin', 'Admin');
    agentA = await createUser('a@test.local', 'agent', 'Agent A');
    agentB = await createUser('b@test.local', 'agent', 'Agent B');
  });

  const lead = (over: Record<string, unknown> = {}) => ({
    full_name: 'Meera Nataraj',
    phone: '+919000001042',
    interested_in: 'membership',
    ...over,
  });

  // --- round trip ----------------------------------------------------------

  it('creates a record and reads it back', async () => {
    const created = await crud.create(config(), asActor(admin), lead());
    expect(created.id).toBeDefined();
    expect(created.full_name).toBe('Meera Nataraj');

    const fetched = await crud.get(config(), asActor(admin), created.id);
    expect(fetched.id).toBe(created.id);
  });

  it('stores entity-specific fields in the jsonb payload, not columns', async () => {
    const created = await crud.create(config(), asActor(admin), lead({ goal: 'weight_loss' }));
    expect(created.data.interested_in).toBe('membership');
    expect(created.data.goal).toBe('weight_loss');

    const raw = await query<{ data: Record<string, unknown> }>(
      'SELECT data FROM records WHERE id = $1',
      [created.id],
    );
    expect(raw.rows[0].data.goal).toBe('weight_loss');
  });

  it('normalizes a bare 10-digit phone to E.164 on save', async () => {
    const created = await crud.create(config(), asActor(admin), lead({ phone: '9000001042' }));
    expect(created.phone).toBe('+919000001042');
  });

  it('defaults the pipeline stage to the first stage', async () => {
    const created = await crud.create(config(), asActor(admin), lead());
    expect(created.status).toBe('new');
  });

  // --- validation through the real path ------------------------------------

  it('rejects a missing required field with field-level errors', async () => {
    await expect(
      crud.create(config(), asActor(admin), { phone: '+919000001042' }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('rejects an undeclared field rather than dropping it', async () => {
    await expect(
      crud.create(config(), asActor(admin), lead({ favourite_colour: 'blue' })),
    ).rejects.toMatchObject({ status: 422 });
  });

  // --- transitions ---------------------------------------------------------

  it('allows a declared stage transition', async () => {
    const created = await crud.create(config(), asActor(admin), lead());
    const moved = await crud.update(config(), asActor(admin), created.id, {
      status: 'contacted',
      next_follow_up: '2026-12-10',
    });
    expect(moved.status).toBe('contacted');
  });

  it('REJECTS an illegal stage jump through the real update path', async () => {
    const created = await crud.create(config(), asActor(admin), lead());
    await expect(
      crud.update(config(), asActor(admin), created.id, { status: 'joined' }),
    ).rejects.toBeInstanceOf(TransitionError);
  });

  it('refuses to create directly in a terminal stage', async () => {
    await expect(
      crud.create(config(), asActor(admin), lead({ status: 'joined' })),
    ).rejects.toBeInstanceOf(TransitionError);
  });

  // --- RBAC row scope: the headline test -----------------------------------

  it('an agent sees ONLY their own records — and the COUNT matches', async () => {
    await crud.create(config(), asActor(admin), lead({ owner_id: agentA.id }));
    await crud.create(
      config(),
      asActor(admin),
      lead({ full_name: 'Second', phone: '+919000002222', owner_id: agentB.id }),
    );
    await crud.create(
      config(),
      asActor(admin),
      lead({ full_name: 'Third', phone: '+919000003333', owner_id: agentB.id }),
    );

    const asAdmin = await crud.list(config(), asActor(admin));
    expect(asAdmin.total).toBe(3);
    expect(asAdmin.rows).toHaveLength(3);

    const asAgentA = await crud.list(config(), asActor(agentA));
    // The total must be filtered too — a correct row list with a leaky count
    // still tells an agent how many records exist that they cannot see.
    expect(asAgentA.total).toBe(1);
    expect(asAgentA.rows).toHaveLength(1);
    expect(asAgentA.rows[0].owner_id).toBe(agentA.id);

    const asAgentB = await crud.list(config(), asActor(agentB));
    expect(asAgentB.total).toBe(2);
  });

  it('an out-of-scope record returns 404, not 403 — no existence leak', async () => {
    const other = await crud.create(config(), asActor(admin), lead({ owner_id: agentB.id }));
    await expect(crud.get(config(), asActor(agentA), other.id)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('an agent cannot update a record outside their scope', async () => {
    const other = await crud.create(config(), asActor(admin), lead({ owner_id: agentB.id }));
    await expect(
      crud.update(config(), asActor(agentA), other.id, { full_name: 'Hijacked' }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('an agent cannot delete at all', async () => {
    const own = await crud.create(config(), asActor(admin), lead({ owner_id: agentA.id }));
    await expect(crud.remove(config(), asActor(agentA), own.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  // --- field permissions ---------------------------------------------------

  it('a readonly field is rejected on write', async () => {
    const own = await crud.create(config(), asActor(admin), lead({ owner_id: agentA.id }));
    await expect(
      crud.update(config(), asActor(agentA), own.id, { lead_score: 99 }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('a calculated field submitted by a client is ignored; the server works it out', async () => {
    const created = await crud.create(config(), asActor(admin), { ...lead(), lead_score: 999 });
    expect(created.data.lead_score).not.toBe(999);
    expect(typeof created.data.lead_score).toBe('number');
  });

  // --- soft delete ---------------------------------------------------------

  it('delete is soft and removes the record from lists', async () => {
    const created = await crud.create(config(), asActor(admin), lead());
    await crud.remove(config(), asActor(admin), created.id);

    const after = await crud.list(config(), asActor(admin));
    expect(after.total).toBe(0);

    const raw = await query('SELECT deleted_at FROM records WHERE id = $1', [created.id]);
    expect(raw.rows[0].deleted_at).not.toBeNull();
  });

  it('a soft-deleted phone can be reused — the unique index is partial', async () => {
    const first = await crud.create(config(), asActor(admin), lead());
    await crud.remove(config(), asActor(admin), first.id);
    await expect(crud.create(config(), asActor(admin), lead())).resolves.toBeDefined();
  });

  it('rejects a duplicate phone within the same entity', async () => {
    await crud.create(config(), asActor(admin), lead());
    await expect(crud.create(config(), asActor(admin), lead())).rejects.toThrow();
  });

  it('allows the same phone on a DIFFERENT entity', async () => {
    await crud.create(config(), asActor(admin), lead());
    const restaurant = getEntity('restaurant-lead')!;
    await expect(
      crud.create(restaurant, asActor(admin), {
        full_name: 'Meera Nataraj',
        phone: '+919000001042',
        enquiry_type: 'catering',
      }),
    ).resolves.toBeDefined();
  });

  // --- audit ---------------------------------------------------------------

  it('writes an audit row for create, update and delete', async () => {
    const created = await crud.create(config(), asActor(admin), lead());
    await crud.update(config(), asActor(admin), created.id, { status: 'contacted', next_follow_up: '2026-12-10' });
    await crud.remove(config(), asActor(admin), created.id);

    const audit = await query<{ action: string }>(
      'SELECT action FROM audit_log WHERE record_id = $1 ORDER BY id',
      [created.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(['create', 'stage_change', 'delete']);
  });

  // --- pagination and sorting ----------------------------------------------

  it('paginates and reports the unpaginated total', async () => {
    for (let i = 0; i < 5; i += 1) {
      await crud.create(
        config(),
        asActor(admin),
        lead({ full_name: `Lead ${i}`, phone: `+91900000${1000 + i}` }),
      );
    }
    const page = await crud.list(config(), asActor(admin), { page: 1, pageSize: 2 });
    expect(page.rows).toHaveLength(2);
    expect(page.total).toBe(5);
  });

  it('sorts by a jsonb field without SQL injection', async () => {
    await crud.create(config(), asActor(admin), lead({ goal: 'rehab' }));
    const sorted = await crud.list(config(), asActor(admin), { sortField: 'goal' });
    expect(sorted.rows).toHaveLength(1);
  });

  it('falls back to created_at for an unknown sort field', async () => {
    await crud.create(config(), asActor(admin), lead());
    const sorted = await crud.list(config(), asActor(admin), {
      sortField: 'id; DROP TABLE records',
    });
    expect(sorted.rows).toHaveLength(1);
  });
});

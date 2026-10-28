/**
 * Appointments, staff and departments are ordinary config-driven entities. What
 * is worth proving against a real database: the same customer can book twice
 * (the reason the phone is not the unique promoted column), a closed
 * appointment cannot be reopened, and an agent may book but not delete.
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

run('scheduling entities against a real database', () => {
  let priya: TestUser;
  let karthik: TestUser;

  const appt = () => getEntity('appointment')!;
  const as = (u: TestUser): Actor & { name?: string } => ({ id: u.id, role: u.role, name: u.name });
  const booking = (extra: Record<string, unknown> = {}) => ({
    full_name: 'Meena Iyer',
    contact_phone: '9876543210',
    appointment_date: '2026-11-02',
    appointment_time: '10:30',
    ...extra,
  });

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
  }, 60_000);

  it('lets the same customer book more than one appointment', async () => {
    const first = await crud.create(appt(), as(priya), booking());
    const second = await crud.create(appt(), as(priya), booking({ appointment_date: '2026-11-09' }));
    expect(second.id).not.toBe(first.id);
    expect(second.status).toBe('scheduled');
  });

  it('normalizes the customer phone number', async () => {
    const row = await crud.create(appt(), as(priya), booking());
    expect((row.data as Record<string, unknown>).contact_phone).toBe('+919876543210');
  });

  it('rejects a time that is not HH:MM', async () => {
    await expect(
      crud.create(appt(), as(priya), booking({ appointment_time: '25:99' })),
    ).rejects.toMatchObject({ fields: { appointment_time: expect.any(String) } });
  });

  it('will not reopen a completed appointment', async () => {
    const row = await crud.create(appt(), as(priya), booking());
    await crud.update(appt(), as(priya), row.id, { status: 'confirmed' });
    await crud.update(appt(), as(priya), row.id, { status: 'completed' });
    await expect(crud.update(appt(), as(priya), row.id, { status: 'scheduled' })).rejects.toThrow();
  });

  it('lets an agent book and see the shared schedule, but not delete', async () => {
    const mine = await crud.create(appt(), as(karthik), booking({ owner_id: karthik.id }));
    await crud.create(appt(), as(priya), booking({ full_name: 'Ravi', contact_phone: '9000000001' }));
    const list = await crud.list(appt(), as(karthik));
    expect(list.total).toBe(2);
    await expect(crud.remove(appt(), as(karthik), mine.id)).rejects.toThrow();
  });

  it('can edit a campaign, which declares no phone, source or owner', async () => {
    const campaign = getEntity('campaign')!;
    const row = await crud.create(campaign, as(priya), { name: 'Diwali', channel: 'email', status: 'planned' });
    const updated = await crud.update(campaign, as(priya), row.id, { notes: 'Offer ends 5 Nov' });
    expect((updated.data as Record<string, unknown>).notes).toBe('Offer ends 5 Nov');
  });

  it('lets an agent read the staff directory but not add to it', async () => {
    const staff = getEntity('staff')!;
    await crud.create(staff, as(priya), { full_name: 'Dr. Arun', status: 'active' });
    expect((await crud.list(staff, as(karthik))).total).toBe(1);
    await expect(
      crud.create(staff, as(karthik), { full_name: 'Intruder', status: 'active' }),
    ).rejects.toThrow();
  });
});

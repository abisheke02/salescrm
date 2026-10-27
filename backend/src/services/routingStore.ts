/**
 * services/routingStore.ts - Persists lead routing.
 *
 * leadRouting.ts decides; this file supplies the owners and keeps the rotation
 * pointer. The pointer is read and advanced inside one transaction under a row
 * lock, so concurrent arrivals each get a different turn.
 *
 * v1 rule: round-robin across active agents. An entity-level rule (priority,
 * by_field) comes with the admin UI; the decision logic already supports it.
 */

import { getPool } from '../db/index.js';
import { pickOwner, type RoutableOwner } from './leadRouting.js';

export interface RouteOutcome {
  ownerId: string | null;
  reason: string;
}

export async function routeLead(entityKey: string): Promise<RouteOutcome> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'INSERT INTO routing_state (entity_key) VALUES ($1) ON CONFLICT (entity_key) DO NOTHING',
      [entityKey],
    );
    const state = await client.query<{ pointer: number }>(
      'SELECT pointer FROM routing_state WHERE entity_key = $1 FOR UPDATE',
      [entityKey],
    );
    const pointer = state.rows[0].pointer;

    // Stable order, so the rotation means the same thing from one call to the next.
    const users = await client.query<{ id: string; name: string; active: boolean }>(
      `SELECT id, name, active FROM users WHERE role = 'agent' AND active ORDER BY created_at, id`,
    );
    const owners: RoutableOwner[] = users.rows;

    const result = pickOwner(owners, { strategy: 'round_robin', pointer });
    if (result.nextPointer !== undefined) {
      await client.query(
        'UPDATE routing_state SET pointer = $2, updated_at = now() WHERE entity_key = $1',
        [entityKey, result.nextPointer],
      );
    }
    await client.query('COMMIT');
    return { ownerId: result.ownerId, reason: result.reason };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

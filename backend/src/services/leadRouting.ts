/**
 * services/leadRouting.ts - Assigns an incoming lead to an owner.
 *
 * v1 is RULE-BASED ONLY: round-robin and priority. AI scoring is a later phase
 * — do not add a model call here.
 *
 * The pure decision logic lives in `pickOwner` so it is testable without a
 * database. Persisting the rotation pointer is the caller's job.
 *
 * Edge cases that must be handled, not assumed away:
 *   - No owner available -> return null and let the caller notify a manager.
 *     NEVER drop the lead, and never throw: an unassigned lead is recoverable,
 *     a lost one is not.
 *   - Exactly one owner -> everything goes to them, no rotation error.
 *   - Concurrent arrivals -> the pointer update must be atomic, or two
 *     simultaneous webhook leads land on the same owner. See `nextPointer`.
 */

export type RoutingStrategy = 'round_robin' | 'priority' | 'by_field' | 'unassigned';

export interface RoutableOwner {
  id: string;
  name: string;
  active: boolean;
  /** Lower number = higher priority, for the `priority` strategy. */
  priority?: number;
  /** Max leads per day; undefined means no cap. */
  dailyCap?: number;
  assignedToday?: number;
  /** Optional value match for the `by_field` strategy. */
  matches?: string[];
}

export interface RoutingRule {
  strategy: RoutingStrategy;
  /** For `by_field`: which record field decides the owner. */
  field?: string;
  /** Persisted rotation pointer for round-robin. */
  pointer?: number;
}

export interface RoutingResult {
  ownerId: string | null;
  /** The pointer to persist, when the strategy uses one. */
  nextPointer?: number;
  /** Why this outcome — logged, and shown to a manager when unassigned. */
  reason: string;
}

/** An owner who can actually take a lead right now. */
export function isAvailable(owner: RoutableOwner): boolean {
  if (!owner.active) return false;
  if (owner.dailyCap !== undefined && (owner.assignedToday ?? 0) >= owner.dailyCap) {
    return false;
  }
  return true;
}

/**
 * Decide who gets this lead. Pure: no I/O, no clock, no randomness.
 *
 * Returning `{ ownerId: null }` is a legitimate, expected outcome — not an
 * error. The caller leaves the lead unassigned and notifies a manager.
 */
export function pickOwner(
  owners: RoutableOwner[],
  rule: RoutingRule,
  record: Record<string, unknown> = {},
): RoutingResult {
  if (rule.strategy === 'unassigned') {
    return { ownerId: null, reason: 'Strategy is "unassigned" — left for manual pickup' };
  }

  const available = owners.filter(isAvailable);

  if (available.length === 0) {
    const why = owners.length === 0 ? 'no owners configured' : 'every owner is inactive or at their daily cap';
    return { ownerId: null, reason: `Left unassigned: ${why}` };
  }

  switch (rule.strategy) {
    case 'priority': {
      // Stable: equal priorities keep their configured order.
      const sorted = [...available].sort(
        (a, b) => (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER),
      );
      return {
        ownerId: sorted[0].id,
        reason: `Priority: highest-priority available owner is ${sorted[0].name}`,
      };
    }

    case 'by_field': {
      const value = rule.field ? String(record[rule.field] ?? '') : '';
      const matched = available.find((o) => o.matches?.includes(value));
      if (matched) {
        return {
          ownerId: matched.id,
          reason: `Matched ${rule.field}="${value}" to ${matched.name}`,
        };
      }
      // Falling back to round-robin beats dropping the lead.
      const fallback = roundRobin(available, rule.pointer ?? 0);
      return {
        ...fallback,
        reason: `No owner matches ${rule.field}="${value}"; fell back to round-robin (${fallback.reason})`,
      };
    }

    case 'round_robin':
    default:
      return roundRobin(available, rule.pointer ?? 0);
  }
}

/**
 * Round-robin over the AVAILABLE owners.
 *
 * The pointer is taken modulo the available count, so it stays valid when an
 * owner is deactivated or the list shrinks — otherwise a stale pointer skips
 * people silently.
 */
function roundRobin(available: RoutableOwner[], pointer: number): RoutingResult {
  const index = ((pointer % available.length) + available.length) % available.length;
  const owner = available[index];
  return {
    ownerId: owner.id,
    nextPointer: index + 1,
    reason: `Round-robin: ${owner.name} (position ${index + 1} of ${available.length})`,
  };
}

/**
 * Advance a persisted pointer.
 *
 * MUST be applied atomically in the database, e.g.
 *   UPDATE routing_state SET pointer = pointer + 1 WHERE entity_key = $1
 *   RETURNING pointer
 * Read-then-write in application code loses under concurrency, and two
 * simultaneous webhook leads then land on the same owner.
 */
export function nextPointer(current: number): number {
  return current + 1;
}

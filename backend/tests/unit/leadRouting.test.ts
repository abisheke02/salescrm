import { describe, expect, it } from 'vitest';
import {
  isAvailable,
  pickOwner,
  type RoutableOwner,
} from '../../src/services/leadRouting.js';

const priya: RoutableOwner = { id: 'u1', name: 'Priya', active: true, priority: 1 };
const karthik: RoutableOwner = { id: 'u2', name: 'Karthik', active: true, priority: 2 };
const divya: RoutableOwner = { id: 'u3', name: 'Divya', active: true, priority: 3 };
const anand: RoutableOwner = { id: 'u4', name: 'Anand', active: false };

const three = [priya, karthik, divya];

describe('availability', () => {
  it('excludes an inactive owner', () => {
    expect(isAvailable(anand)).toBe(false);
  });

  it('excludes an owner at their daily cap', () => {
    expect(isAvailable({ ...priya, dailyCap: 5, assignedToday: 5 })).toBe(false);
  });

  it('includes an owner under their cap', () => {
    expect(isAvailable({ ...priya, dailyCap: 5, assignedToday: 4 })).toBe(true);
  });

  it('includes an owner with no cap', () => {
    expect(isAvailable(priya)).toBe(true);
  });
});

describe('round-robin', () => {
  it('assigns the first owner at pointer 0', () => {
    expect(pickOwner(three, { strategy: 'round_robin', pointer: 0 }).ownerId).toBe('u1');
  });

  it('advances through owners in order', () => {
    expect(pickOwner(three, { strategy: 'round_robin', pointer: 1 }).ownerId).toBe('u2');
    expect(pickOwner(three, { strategy: 'round_robin', pointer: 2 }).ownerId).toBe('u3');
  });

  it('WRAPS AROUND rather than running off the end', () => {
    expect(pickOwner(three, { strategy: 'round_robin', pointer: 3 }).ownerId).toBe('u1');
    expect(pickOwner(three, { strategy: 'round_robin', pointer: 4 }).ownerId).toBe('u2');
  });

  it('survives a stale pointer far beyond the list', () => {
    expect(pickOwner(three, { strategy: 'round_robin', pointer: 9999 }).ownerId).toBe('u1');
  });

  it('returns the pointer to persist next', () => {
    expect(pickOwner(three, { strategy: 'round_robin', pointer: 0 }).nextPointer).toBe(1);
    expect(pickOwner(three, { strategy: 'round_robin', pointer: 2 }).nextPointer).toBe(3);
  });

  it('skips inactive owners entirely', () => {
    const result = pickOwner([anand, priya], { strategy: 'round_robin', pointer: 0 });
    expect(result.ownerId).toBe('u1');
  });

  it('rotates only over available owners when one is capped', () => {
    const capped = { ...karthik, dailyCap: 1, assignedToday: 1 };
    const ids = [0, 1, 2].map(
      (p) => pickOwner([priya, capped, divya], { strategy: 'round_robin', pointer: p }).ownerId,
    );
    expect(ids).toEqual(['u1', 'u3', 'u1']);
    expect(ids).not.toContain('u2');
  });

  it('SINGLE OWNER: everything goes to them, no error', () => {
    for (const pointer of [0, 1, 2, 50]) {
      expect(pickOwner([priya], { strategy: 'round_robin', pointer }).ownerId).toBe('u1');
    }
  });
});

describe('priority', () => {
  it('picks the highest-priority available owner', () => {
    expect(pickOwner(three, { strategy: 'priority' }).ownerId).toBe('u1');
  });

  it('falls to the next priority when the first is unavailable', () => {
    const busy = { ...priya, dailyCap: 1, assignedToday: 1 };
    expect(pickOwner([busy, karthik, divya], { strategy: 'priority' }).ownerId).toBe('u2');
  });

  it('treats an owner with no priority as lowest', () => {
    const nobody: RoutableOwner = { id: 'u9', name: 'Unranked', active: true };
    expect(pickOwner([nobody, divya], { strategy: 'priority' }).ownerId).toBe('u3');
  });

  it('does not mutate the input array', () => {
    const input = [divya, priya, karthik];
    pickOwner(input, { strategy: 'priority' });
    expect(input[0].id).toBe('u3');
  });
});

describe('by_field', () => {
  const regional: RoutableOwner[] = [
    { ...priya, matches: ['Adyar', 'Thiruvanmiyur'] },
    { ...karthik, matches: ['ECR'] },
  ];

  it('routes on a matching field value', () => {
    const result = pickOwner(regional, { strategy: 'by_field', field: 'locality' }, {
      locality: 'ECR',
    });
    expect(result.ownerId).toBe('u2');
  });

  it('FALLS BACK to round-robin rather than dropping an unmatched lead', () => {
    const result = pickOwner(
      regional,
      { strategy: 'by_field', field: 'locality', pointer: 0 },
      { locality: 'Nowhere' },
    );
    expect(result.ownerId).toBe('u1');
    expect(result.reason).toMatch(/fell back to round-robin/);
  });

  it('falls back when the field is missing entirely', () => {
    const result = pickOwner(regional, { strategy: 'by_field', field: 'locality' }, {});
    expect(result.ownerId).not.toBeNull();
  });
});

describe('nobody available — the case that must not lose the lead', () => {
  it('returns null rather than throwing when every owner is inactive', () => {
    const result = pickOwner([anand], { strategy: 'round_robin', pointer: 0 });
    expect(result.ownerId).toBeNull();
    expect(result.reason).toMatch(/inactive or at their daily cap/);
  });

  it('returns null when no owners are configured at all', () => {
    const result = pickOwner([], { strategy: 'round_robin', pointer: 0 });
    expect(result.ownerId).toBeNull();
    expect(result.reason).toMatch(/no owners configured/);
  });

  it('returns null when everyone is capped', () => {
    const capped = three.map((o) => ({ ...o, dailyCap: 1, assignedToday: 1 }));
    expect(pickOwner(capped, { strategy: 'priority' }).ownerId).toBeNull();
  });

  it('never throws, whatever the input', () => {
    expect(() => pickOwner([], { strategy: 'priority' })).not.toThrow();
    expect(() => pickOwner([], { strategy: 'by_field', field: 'x' })).not.toThrow();
  });
});

describe('unassigned strategy', () => {
  it('deliberately assigns nobody', () => {
    const result = pickOwner(three, { strategy: 'unassigned' });
    expect(result.ownerId).toBeNull();
    expect(result.reason).toMatch(/manual pickup/);
  });
});

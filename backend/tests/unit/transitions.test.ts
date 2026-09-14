import { describe, expect, it } from 'vitest';
import {
  allowedNextStages,
  assertTransitionAllowed,
  assertValidInitialStage,
  canMoveTo,
  isTerminal,
  TransitionError,
} from '../../src/services/transitions.js';
import type { EntityConfig } from '../../src/config/types.js';

function entity(enforce: boolean): EntityConfig {
  return {
    key: 'gym-lead',
    version: 1,
    label: 'Gym Lead',
    labelPlural: 'Gym Leads',
    fields: [
      {
        name: 'status',
        label: 'Status',
        type: 'select',
        options: ['new', 'contacted', 'trial_booked', 'joined', 'lost'],
        pipelineStage: true,
      },
    ],
    pipeline: {
      field: 'status',
      stages: [
        { value: 'new', label: 'New', color: 'slate' },
        { value: 'contacted', label: 'Contacted', color: 'blue' },
        { value: 'trial_booked', label: 'Trial booked', color: 'violet' },
        { value: 'joined', label: 'Joined', color: 'green', terminal: true },
        { value: 'lost', label: 'Lost', color: 'red', terminal: true },
      ],
      transitions: enforce
        ? {
            enforce: true,
            rules: {
              new: { allowedNext: ['contacted', 'lost'] },
              contacted: { allowedNext: ['trial_booked', 'lost'] },
              trial_booked: { allowedNext: ['joined', 'contacted', 'lost'] },
              joined: { allowedNext: [] },
              lost: { allowedNext: [] },
            },
          }
        : undefined,
    },
    permissions: { create: ['admin'], read: ['admin'], update: ['admin'], delete: ['admin'] },
  };
}

const enforced = entity(true);
const open = entity(false);

describe('canMoveTo', () => {
  it('allows a declared transition', () => {
    expect(canMoveTo(enforced, 'new', 'contacted')).toBe(true);
  });

  it('BLOCKS a jump straight to a terminal stage', () => {
    expect(canMoveTo(enforced, 'new', 'joined')).toBe(false);
  });

  it('allows moving backwards when the config permits it', () => {
    expect(canMoveTo(enforced, 'trial_booked', 'contacted')).toBe(true);
  });

  it('blocks leaving a terminal stage', () => {
    expect(canMoveTo(enforced, 'joined', 'contacted')).toBe(false);
    expect(canMoveTo(enforced, 'lost', 'new')).toBe(false);
  });

  it('treats a move to the same stage as allowed', () => {
    expect(canMoveTo(enforced, 'joined', 'joined')).toBe(true);
  });

  it('is not silently permissive for an unknown current stage', () => {
    expect(canMoveTo(enforced, 'mystery', 'joined')).toBe(false);
  });

  it('allows anything when enforcement is off', () => {
    expect(canMoveTo(open, 'new', 'joined')).toBe(true);
  });
});

describe('assertTransitionAllowed', () => {
  it('passes for a legal move', () => {
    expect(() => assertTransitionAllowed(enforced, 'new', 'contacted')).not.toThrow();
  });

  it('throws with both stage labels named', () => {
    expect(() => assertTransitionAllowed(enforced, 'new', 'joined')).toThrow(
      /Cannot move from "New" to "Joined"/,
    );
  });

  it('lists what IS allowed, so the error is actionable', () => {
    try {
      assertTransitionAllowed(enforced, 'new', 'joined');
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).toMatch(/Allowed from here: Contacted, Lost/);
    }
  });

  it('explains that a terminal stage needs an admin action', () => {
    expect(() => assertTransitionAllowed(enforced, 'joined', 'contacted')).toThrow(
      /terminal stage/,
    );
  });

  it('carries a 422 status', () => {
    try {
      assertTransitionAllowed(enforced, 'new', 'joined');
      expect.unreachable();
    } catch (err) {
      expect((err as TransitionError).status).toBe(422);
    }
  });
});

describe('assertValidInitialStage', () => {
  it('allows creating in an opening stage', () => {
    expect(() => assertValidInitialStage(enforced, 'new')).not.toThrow();
  });

  it('REFUSES creating directly in a terminal stage — the bad-import guard', () => {
    expect(() => assertValidInitialStage(enforced, 'joined')).toThrow(/terminal stage/);
  });

  it('refuses a stage that does not exist', () => {
    expect(() => assertValidInitialStage(enforced, 'invented')).toThrow(/not a stage/);
  });
});

describe('helpers', () => {
  it('allowedNextStages returns every stage when enforcement is off', () => {
    expect(allowedNextStages(open, 'new')).toHaveLength(5);
  });

  it('isTerminal reflects an empty allowedNext', () => {
    expect(isTerminal(enforced, 'joined')).toBe(true);
    expect(isTerminal(enforced, 'new')).toBe(false);
  });
});

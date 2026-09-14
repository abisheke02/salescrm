/**
 * services/transitions.ts - Pipeline stage transition enforcement.
 *
 * Not UI politeness. Without this a lead jumps `new` -> `won` from a mis-drag
 * on the kanban, a bad CSV import, or any API caller, and every funnel metric
 * built on stage history becomes fiction.
 *
 * Enforced in the write path so the kanban, the edit form, the importer and the
 * capture API all inherit it from one place.
 */

import type { EntityConfig } from '../config/types.js';

export class TransitionError extends Error {
  readonly status = 422;
  constructor(message: string) {
    super(message);
    this.name = 'TransitionError';
  }
}

function stageLabel(config: EntityConfig, value: string): string {
  return config.pipeline.stages.find((s) => s.value === value)?.label ?? value;
}

/** Stages a record may legally move to from `from`. */
export function allowedNextStages(config: EntityConfig, from: string): string[] {
  const transitions = config.pipeline.transitions;
  if (!transitions?.enforce) return config.pipeline.stages.map((s) => s.value);
  return transitions.rules[from]?.allowedNext ?? [];
}

export function canMoveTo(config: EntityConfig, from: string, to: string): boolean {
  if (from === to) return true;
  const transitions = config.pipeline.transitions;
  if (!transitions?.enforce) return true;
  // An unknown current stage is not silently permissive: if there is no rule
  // for it, nothing onward is allowed.
  return (transitions.rules[from]?.allowedNext ?? []).includes(to);
}

export function isTerminal(config: EntityConfig, stage: string): boolean {
  const stageDef = config.pipeline.stages.find((s) => s.value === stage);
  if (stageDef?.terminal) return true;
  const transitions = config.pipeline.transitions;
  if (!transitions?.enforce) return false;
  return (transitions.rules[stage]?.allowedNext ?? []).length === 0;
}

/** Throws TransitionError if the move is not permitted. */
export function assertTransitionAllowed(
  config: EntityConfig,
  from: string,
  to: string,
): void {
  if (from === to) return;
  if (!config.pipeline.transitions?.enforce) return;
  if (canMoveTo(config, from, to)) return;

  const allowed = allowedNextStages(config, from);
  if (allowed.length === 0) {
    throw new TransitionError(
      `"${stageLabel(config, from)}" is a terminal stage. Reopening this record is an admin action, not a stage change.`,
    );
  }
  throw new TransitionError(
    `Cannot move from "${stageLabel(config, from)}" to "${stageLabel(config, to)}". ` +
      `Allowed from here: ${allowed.map((s) => stageLabel(config, s)).join(', ')}.`,
  );
}

/**
 * A record may not be CREATED directly in a terminal stage. That is how an
 * import writes 400 "won" leads that were never worked.
 */
export function assertValidInitialStage(config: EntityConfig, stage: string): void {
  if (!config.pipeline.transitions?.enforce) return;

  const known = config.pipeline.stages.some((s) => s.value === stage);
  if (!known) {
    throw new TransitionError(`"${stage}" is not a stage on ${config.key}.`);
  }
  if (isTerminal(config, stage)) {
    throw new TransitionError(
      `Cannot create a record directly in the terminal stage "${stageLabel(config, stage)}".`,
    );
  }
}

/**
 * services/convert.ts - Turn one record into several (lead → account + contact
 * + opportunity), driven entirely by the entity's `convert` config.
 *
 * Rules
 *   - Runs as the user. They need update rights on the source and create rights
 *     on every target; RBAC is not bypassed for a convert.
 *   - All or nothing. There is no shared transaction across crud calls, so if a
 *     later target fails the earlier ones are soft-deleted again and the source
 *     is left as it was. A half-converted lead with an orphan account is worse
 *     than a clear error.
 *   - Converting twice is refused: the source is already in `setStatus`.
 */

import { getEntity } from '../config/index.js';
import type { EntityConfig } from '../config/types.js';
import { query } from '../db/index.js';
import { assertCan, type Actor } from '../middleware/rbac.js';
import * as crud from './crud.js';
import { queueForHq } from './hqSync.js';

export class ConvertRefused extends Error {
  readonly status = 409;
  constructor(message: string) {
    super(message);
    this.name = 'ConvertRefused';
  }
}

export interface ConvertResult {
  created: { entity: string; label: string; id: string; name: string }[];
}

export async function convert(
  config: EntityConfig,
  actor: Actor & { name?: string },
  id: string,
): Promise<ConvertResult> {
  const rules = config.convert;
  if (!rules) throw new ConvertRefused(`${config.labelPlural} cannot be converted`);
  assertCan(config, 'update', actor);

  const source = await crud.get(config, actor, id);
  const status = source.status ?? '';
  if (status === rules.setStatus) {
    throw new ConvertRefused('This record has already been converted');
  }
  const stage = config.pipeline.stages.find((s) => s.value === status);
  const allowed = rules.fromStatus ? rules.fromStatus.includes(status) : !stage?.terminal;
  if (!allowed) {
    throw new ConvertRefused(`A record in stage "${stage?.label ?? status}" cannot be converted`);
  }

  const flat = crud.flatten(source);
  const aliases: Record<string, string> = {};
  const created: ConvertResult['created'] = [];

  try {
    for (const target of rules.targets) {
      if (target.skipIfEmpty) {
        const v = flat[target.skipIfEmpty];
        if (v === undefined || v === null || v === '') continue;
      }
      const targetConfig = getEntity(target.entity)!;
      const payload = crud.applyFieldMap(target.map, flat, id, aliases);
      const row = await crud.create(targetConfig, actor, payload);
      aliases[target.as] = row.id;
      created.push({
        entity: targetConfig.key,
        label: targetConfig.label,
        id: row.id,
        name: row.full_name ?? '',
      });
    }
    // Set directly rather than through crud.update: converting is a deliberate
    // action and may skip stages the step-by-step transition rules would require
    // (Contacted → Won). It is audited below like any stage change.
    await query(
      `UPDATE records SET status = $3, updated_at = now(), updated_by = $4
       WHERE entity_key = $1 AND id = $2 AND deleted_at IS NULL`,
      [config.key, id, rules.setStatus, actor.id],
    );
  } catch (err) {
    // Undo what was made, so the user can fix the lead and convert again cleanly.
    if (created.length > 0) {
      await query(
        `UPDATE records SET deleted_at = now(), updated_by = $2 WHERE id = ANY($1::uuid[])`,
        [created.map((c) => c.id), actor.id],
      );
      // A deal HQ may already have been sent is withdrawn there too.
      for (const c of created) await queueForHq(c.entity, c.id);
      await query(
        `INSERT INTO audit_log (actor_id, actor_name, action, entity_key, record_id, summary)
         VALUES ($1, $2, 'convert_undone', $3, $4, $5)`,
        [
          actor.id,
          actor.name ?? actor.role,
          config.key,
          id,
          `Convert failed; removed ${created.map((c) => `${c.label} "${c.name}"`).join(', ')}`,
        ],
      );
    }
    // Field errors are reported against the target, so say which one.
    if (err instanceof crud.ValidationFailed) {
      const failing = rules.targets.find((t) => !aliases[t.as]);
      const label = failing ? getEntity(failing.entity)?.label : undefined;
      throw new crud.ValidationFailed(
        Object.fromEntries(
          Object.entries(err.fields).map(([k, v]) => [k, label ? `${label}: ${v}` : v]),
        ),
      );
    }
    throw err;
  }

  await query(
    `INSERT INTO audit_log (actor_id, actor_name, action, entity_key, record_id, summary)
     VALUES ($1, $2, 'convert', $3, $4, $5)`,
    [
      actor.id,
      actor.name ?? actor.role,
      config.key,
      id,
      `Converted into ${created.map((c) => `${c.label} "${c.name}"`).join(', ')}`,
    ],
  );

  return { created };
}

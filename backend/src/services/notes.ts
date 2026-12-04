/**
 * services/notes.ts - Calls, meetings, emails and notes logged on a record.
 *
 * Rules
 *   - Who may read the record may read and add its notes. Access goes through
 *     crud.get, so the record's row scope applies and an out-of-scope record is
 *     a 404, exactly as for the record itself.
 *   - Append-only: no edit or delete. The log of what was said to a client must
 *     not be rewritable after the fact.
 *   - A note may carry the next follow-up date; it is copied to the record so the
 *     Follow-ups page and dashboard see it without reading notes.
 *   - notes.autoStatus moves a record on (New → Contacted) when a real contact
 *     attempt is logged, so reps do not have to change the stage by hand too.
 */

import type { EntityConfig } from '../config/types.js';
import { query } from '../db/index.js';
import type { Actor } from '../middleware/rbac.js';
import * as crud from './crud.js';
import { ValidationFailed } from './crud.js';

export const NOTE_KINDS = ['call', 'meeting', 'email', 'note'] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

export interface Note {
  id: string;
  kind: NoteKind;
  done_on: string;
  body: string;
  next_follow_up: string | null;
  author_name: string;
  created_at: string;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export class NotesDisabled extends Error {
  readonly status = 404;
  constructor() {
    super('Notes are not enabled for this record type');
    this.name = 'NotesDisabled';
  }
}

export async function listNotes(
  config: EntityConfig,
  actor: Actor,
  recordId: string,
): Promise<Note[]> {
  if (!config.notes?.enabled) throw new NotesDisabled();
  await crud.get(config, actor, recordId);
  const result = await query<Note>(
    `SELECT id, kind, to_char(done_on, 'YYYY-MM-DD') AS done_on, body,
            to_char(next_follow_up, 'YYYY-MM-DD') AS next_follow_up,
            author_name, created_at
     FROM notes WHERE record_id = $1
     ORDER BY done_on DESC, created_at DESC LIMIT 200`,
    [recordId],
  );
  return result.rows;
}

export async function addNote(
  config: EntityConfig,
  actor: Actor & { name?: string },
  recordId: string,
  input: Record<string, unknown>,
): Promise<Note> {
  if (!config.notes?.enabled) throw new NotesDisabled();
  const record = await crud.get(config, actor, recordId);

  const kind = String(input.kind ?? '');
  const doneOn = String(input.done_on ?? '');
  const body = typeof input.body === 'string' ? input.body.trim() : '';
  const next = input.next_follow_up ? String(input.next_follow_up) : null;

  const errors: Record<string, string> = {};
  if (!NOTE_KINDS.includes(kind as NoteKind)) errors.kind = 'Choose call, meeting, email or note';
  if (!ISO_DATE.test(doneOn)) errors.done_on = 'Use a date like 2026-12-03';
  if (!body) errors.body = 'Write what happened and what is next';
  else if (body.length > 5000) errors.body = 'Keep it under 5000 characters';
  if (next !== null && !ISO_DATE.test(next)) errors.next_follow_up = 'Use a date like 2026-12-10';
  if (Object.keys(errors).length > 0) throw new ValidationFailed(errors);

  const author = actor.name ?? actor.role;
  const inserted = await query<Note>(
    `INSERT INTO notes (record_id, entity_key, kind, done_on, body, next_follow_up, author_id, author_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, kind, to_char(done_on, 'YYYY-MM-DD') AS done_on, body,
               to_char(next_follow_up, 'YYYY-MM-DD') AS next_follow_up, author_name, created_at`,
    [recordId, config.key, kind, doneOn, body, next, actor.id, author],
  );

  // Side effects on the record itself. Made by the engine, not as a user edit:
  // logging a call on a colleague's lead must not need edit rights to that lead.
  const sets: string[] = [];
  const values: unknown[] = [config.key, recordId];
  const changes: string[] = [];
  if (next && config.fields.some((f) => f.name === 'next_follow_up')) {
    values.push(next);
    sets.push(`next_follow_up = $${values.length}`);
    changes.push(`next follow-up ${next}`);
  }
  const auto = config.notes.autoStatus;
  if (auto && record.status === auto.from && auto.kinds.includes(kind)) {
    values.push(auto.to);
    sets.push(`status = $${values.length}`);
    changes.push(`stage ${auto.from} → ${auto.to}`);
  }
  if (sets.length > 0) {
    await query(
      `UPDATE records SET ${sets.join(', ')}, updated_at = now()
       WHERE entity_key = $1 AND id = $2 AND deleted_at IS NULL`,
      values,
    );
  }

  const label = kind === 'note' ? 'a note' : `a ${kind}`;
  await query(
    `INSERT INTO audit_log (actor_id, actor_name, action, entity_key, record_id, summary)
     VALUES ($1, $2, 'note', $3, $4, $5)`,
    [
      actor.id,
      author,
      config.key,
      recordId,
      `Logged ${label}${changes.length ? ` (${changes.join(', ')})` : ''}`,
    ],
  );

  return inserted.rows[0];
}

/** Every entity whose lookups point at this record, with the linked records. */
export async function related(
  config: EntityConfig,
  actor: Actor,
  recordId: string,
  allEntities: EntityConfig[],
): Promise<
  {
    entity: string;
    label: string;
    field: string;
    fieldLabel: string;
    total: number;
    rows: crud.RecordRow[];
  }[]
> {
  await crud.get(config, actor, recordId);
  const out = [];
  for (const other of allEntities) {
    if (!crud.canRead(other, actor)) continue;
    for (const field of other.fields) {
      if (field.type !== 'lookup' || field.lookupEntity !== config.key) continue;
      const page = await crud.list(other, actor, { links: { [field.name]: recordId }, pageSize: 25 });
      out.push({
        entity: other.key,
        label: other.labelPlural,
        field: field.name,
        fieldLabel: field.label,
        total: page.total,
        rows: page.rows,
      });
    }
  }
  return out;
}

/**
 * services/leadCapture.ts - Turn a website submission into a record, and log it.
 *
 * The HTTP layer (api/leadCapture.ts) decides whether a request may proceed:
 * key, origin, rate, signature. Everything after that is here, and is shared with
 * the admin "send a test" button so a test exercises the real path.
 *
 * Every attempt is written to capture_deliveries, accepted or refused. That log is
 * the only thing that answers "we sent it and nothing arrived".
 */

import { getEntity } from '../config/index.js';
import { query } from '../db/index.js';
import { RejectedFields, ValidationFailed, createFromPublic } from './crud.js';
import type { KeyRow } from './apiKeys.js';

export type DeliveryOutcome =
  | 'accepted'
  | 'duplicate'
  | 'rejected_validation'
  | 'rejected_unknown_field'
  | 'rejected_auth'
  | 'rejected_origin'
  | 'rejected_rate_limit';

export interface Delivery {
  id: string;
  at: string;
  keyId: string;
  targetEntity: string;
  origin: string;
  ip: string;
  outcome: DeliveryOutcome;
  httpStatus: number;
  payload: Record<string, unknown>;
  error?: string;
  recordId?: string;
}

export interface DeliveryInput {
  keyId: string | null;
  targetEntity: string | null;
  origin: string;
  ip: string;
  outcome: DeliveryOutcome;
  httpStatus: number;
  payload?: unknown;
  error?: string;
  recordId?: string | null;
  idempotencyKey?: string | null;
}

interface DeliveryRow {
  id: string;
  at: string;
  key_id: string | null;
  target_entity: string | null;
  origin: string;
  ip: string;
  outcome: DeliveryOutcome;
  http_status: number;
  payload: Record<string, unknown>;
  error: string | null;
  record_id: string | null;
}

const toDelivery = (r: DeliveryRow): Delivery => ({
  id: String(r.id),
  at: r.at,
  keyId: r.key_id ?? '',
  targetEntity: r.target_entity ?? '',
  origin: r.origin,
  ip: r.ip,
  outcome: r.outcome,
  httpStatus: r.http_status,
  payload: r.payload,
  ...(r.error ? { error: r.error } : {}),
  ...(r.record_id ? { recordId: r.record_id } : {}),
});

const DELIVERY_COLUMNS =
  'id, at, key_id, target_entity, origin, ip, outcome, http_status, payload, error, record_id';

export async function logDelivery(entry: DeliveryInput): Promise<Delivery> {
  const payload =
    entry.payload && typeof entry.payload === 'object' && !Array.isArray(entry.payload)
      ? entry.payload
      : {};
  const result = await query<DeliveryRow>(
    `INSERT INTO capture_deliveries
       (key_id, target_entity, origin, ip, outcome, http_status, payload, error, record_id, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING ${DELIVERY_COLUMNS}`,
    [
      entry.keyId,
      entry.targetEntity,
      entry.origin.slice(0, 200),
      entry.ip.slice(0, 64),
      entry.outcome,
      entry.httpStatus,
      JSON.stringify(payload),
      entry.error ?? null,
      entry.recordId ?? null,
      entry.idempotencyKey ?? null,
    ],
  );
  return toDelivery(result.rows[0]);
}

export async function listDeliveries(limit = 200): Promise<Delivery[]> {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 200, 1), 500);
  const result = await query<DeliveryRow>(
    `SELECT ${DELIVERY_COLUMNS} FROM capture_deliveries ORDER BY id DESC LIMIT $1`,
    [bounded],
  );
  return result.rows.map(toDelivery);
}

export interface SourceStat {
  source: 'website' | 'google' | 'meta' | 'test';
  targetEntity: string;
  accepted: number;
  repeats: number;
  refused: number;
  lastAcceptedAt: string | null;
  lastRefusal: { at: string; error: string } | null;
}

const SOURCE_SQL = `CASE origin WHEN 'Google lead form' THEN 'google' WHEN 'Meta lead form' THEN 'meta'
                    WHEN 'admin test' THEN 'test' ELSE 'website' END`;

/** The last 30 days per source (website, Google, Meta) and form: for the Connections page. */
export async function sourceStats(): Promise<SourceStat[]> {
  const rows = await query<{
    source: SourceStat['source'];
    target_entity: string | null;
    accepted: string;
    repeats: string;
    refused: string;
    last_ok: string | null;
    last_bad_at: string | null;
    last_bad_error: string | null;
  }>(
    `SELECT ${SOURCE_SQL} AS source, target_entity,
            count(*) FILTER (WHERE outcome = 'accepted')::text AS accepted,
            count(*) FILTER (WHERE outcome = 'duplicate')::text AS repeats,
            count(*) FILTER (WHERE outcome NOT IN ('accepted', 'duplicate'))::text AS refused,
            max(at) FILTER (WHERE outcome = 'accepted')::text AS last_ok,
            (array_agg(at::text ORDER BY at DESC) FILTER (WHERE outcome NOT IN ('accepted', 'duplicate')))[1] AS last_bad_at,
            (array_agg(error ORDER BY at DESC) FILTER (WHERE outcome NOT IN ('accepted', 'duplicate')))[1] AS last_bad_error
       FROM capture_deliveries
      WHERE at > now() - interval '30 days'
      GROUP BY 1, 2
      ORDER BY 1, 2`,
  );
  return rows.rows.map((r) => ({
    source: r.source,
    targetEntity: r.target_entity ?? '',
    accepted: Number(r.accepted),
    repeats: Number(r.repeats),
    refused: Number(r.refused),
    lastAcceptedAt: r.last_ok,
    lastRefusal: r.last_bad_at ? { at: r.last_bad_at, error: r.last_bad_error ?? '' } : null,
  }));
}

/** True when this key already delivered a lead under this Idempotency-Key. */
export async function alreadyDelivered(keyId: string, idempotencyKey: string): Promise<boolean> {
  const result = await query(
    `SELECT 1 FROM capture_deliveries
      WHERE key_id = $1 AND idempotency_key = $2 AND outcome IN ('accepted', 'duplicate')
      LIMIT 1`,
    [keyId, idempotencyKey],
  );
  return result.rows.length > 0;
}

/** Is this origin on any active key's allowlist? Lets a browser preflight through. */
export async function originIsKnown(origin: string): Promise<boolean> {
  const result = await query(
    `SELECT 1 FROM api_keys WHERE status = 'active' AND $1 = ANY (allowed_origins) LIMIT 1`,
    [origin],
  );
  return result.rows.length > 0;
}

export interface IngestResult {
  outcome: DeliveryOutcome;
  httpStatus: number;
  error?: string;
  recordId?: string;
}

const SERVER_CONTROLLED = new Set(['status', 'owner_id', 'source']);

/**
 * Validate and store one submission for a key's entity. The caller has already
 * decided the request is allowed; this decides whether the data is.
 */
export async function ingest(key: KeyRow, payload: unknown): Promise<IngestResult> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { outcome: 'rejected_validation', httpStatus: 400, error: 'Expected a JSON object.' };
  }
  const config = getEntity(key.target_entity);
  if (!config?.publicForm?.enabled) {
    return {
      outcome: 'rejected_validation',
      httpStatus: 400,
      error: 'The form this key points at is no longer accepting submissions.',
    };
  }

  try {
    const created = await createFromPublic(
      config,
      payload as Record<string, unknown>,
      `website API "${key.label}"`,
      { api: true },
    );
    // A phone already on file looks exactly like a success to the caller.
    return created
      ? { outcome: 'accepted', httpStatus: 201, recordId: created.id }
      : {
          outcome: 'duplicate',
          httpStatus: 201,
          error: 'A lead with this phone number already exists; nothing was created.',
        };
  } catch (err) {
    if (err instanceof RejectedFields) {
      const internal = err.fields.filter((f) => SERVER_CONTROLLED.has(f));
      const note = internal.length
        ? ` "${internal.join('", "')}" ${internal.length === 1 ? 'is' : 'are'} set by the CRM and can never be sent from outside.`
        : '';
      return {
        outcome: 'rejected_unknown_field',
        httpStatus: 400,
        error: `Fields not accepted by this key: ${err.fields.join(', ')}.${note}`,
      };
    }
    if (err instanceof ValidationFailed) {
      return {
        outcome: 'rejected_validation',
        httpStatus: 422,
        error: Object.values(err.fields).join(' '),
      };
    }
    throw err;
  }
}

/** Admin "send a test": the real ingest path, minus the HTTP checks an admin cannot fail. */
export async function runTestLead(key: KeyRow, payload: unknown, ip: string): Promise<Delivery> {
  const base = {
    keyId: key.id,
    targetEntity: key.target_entity,
    origin: 'admin test',
    ip,
    payload,
  };
  if (key.status === 'revoked') {
    return logDelivery({
      ...base,
      outcome: 'rejected_auth',
      httpStatus: 401,
      error: 'This key has been revoked and is no longer accepted.',
    });
  }
  const result = await ingest(key, payload);
  return logDelivery({ ...base, ...result, recordId: result.recordId ?? null });
}

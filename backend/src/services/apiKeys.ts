/**
 * services/apiKeys.ts - Issue, verify and revoke lead-capture keys.
 *
 * Two kinds, and the difference is the security model:
 *   publishable (pk_live_...)  goes in browser JavaScript, so it is public by
 *                              construction. It can only create a lead on one
 *                              entity, from an allowlisted origin, rate limited.
 *   secret (sk_live_...)       server-to-server only. May require an HMAC
 *                              signature over the raw body.
 *
 * Storage rules
 *   - Only a SHA-256 hash is stored. The keys carry 192 random bits, so a fast
 *     hash is enough, and lookup goes by the indexed prefix, not a table scan.
 *   - The plaintext is returned once, at creation. A lost key is revoked and
 *     replaced, never recovered.
 *   - The signing secret is NOT stored either: it is derived from the server's
 *     JWT_SECRET and the key id, and shown once. Rotating JWT_SECRET therefore
 *     invalidates every signing secret (the keys themselves keep working).
 *   - target_entity cannot change after creation: repointing a live key would
 *     silently move where a client's leads land.
 *   - Revocation is immediate and permanent; the row stays so the delivery log
 *     can still name the key.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { getEntity } from '../config/index.js';
import { query } from '../db/index.js';

export const KEY_KINDS = ['publishable', 'secret'] as const;
export type KeyKind = (typeof KEY_KINDS)[number];

const PREFIXES: Record<KeyKind, string> = { publishable: 'pk_live_', secret: 'sk_live_' };
const DEFAULT_RATE: Record<KeyKind, number> = { publishable: 10, secret: 60 };
const PREFIX_LENGTH = 16; // "pk_live_" + 8 random characters
const MASK = '•'.repeat(12);

/** A signed request older (or newer) than this is refused, so a captured one cannot be replayed later. */
export const SIGNATURE_WINDOW_SECONDS = 300;

export class KeyError extends Error {
  constructor(
    readonly status: 400 | 404 | 422,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = 'KeyError';
  }
}

export interface KeyRow {
  id: string;
  label: string;
  kind: KeyKind;
  prefix: string;
  key_hash: string;
  target_entity: string;
  allowed_origins: string[];
  rate_limit_per_min: number;
  require_signature: boolean;
  status: 'active' | 'revoked';
  created_at: string;
  last_used_at: string | null;
}

/** What the admin screen sees. No hash, no way back to the key. */
export interface ApiKeyView {
  id: string;
  label: string;
  kind: KeyKind;
  maskedKey: string;
  targetEntity: string;
  allowedOrigins: string[];
  rateLimitPerMinute: number;
  requireSignature: boolean;
  createdAt: string;
  lastUsedAt?: string;
  status: 'active' | 'revoked';
}

export interface AdminActor {
  id: string;
  name: string;
}

const COLUMNS = `id, label, kind, prefix, key_hash, target_entity, allowed_origins,
  rate_limit_per_min, require_signature, status, created_at, last_used_at`;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// --- pure helpers -------------------------------------------------------------

export function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

export function generateKey(kind: KeyKind): string {
  return PREFIXES[kind] + randomBytes(24).toString('base64url');
}

/** https only, no path or trailing slash; http is allowed for localhost so a developer can test. */
export function isValidOrigin(origin: string): boolean {
  return (
    /^https:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/i.test(origin) ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/i.test(origin)
  );
}

export function toView(row: KeyRow): ApiKeyView {
  return {
    id: row.id,
    label: row.label,
    kind: row.kind,
    maskedKey: row.prefix + MASK,
    targetEntity: row.target_entity,
    allowedOrigins: row.allowed_origins,
    rateLimitPerMinute: row.rate_limit_per_min,
    requireSignature: row.require_signature,
    createdAt: row.created_at,
    ...(row.last_used_at ? { lastUsedAt: row.last_used_at } : {}),
    status: row.status,
  };
}

export function signingSecretFor(keyId: string): string {
  const root = process.env.JWT_SECRET;
  if (!root) throw new Error('JWT_SECRET is not set');
  return createHmac('sha256', root).update(`capture-signing:${keyId}`).digest('hex');
}

export type SignatureVerdict = 'ok' | 'missing' | 'stale' | 'mismatch';

/** HMAC-SHA256 over `${timestamp}.${rawBody}`, compared timing-safely, inside the replay window. */
export function verifySignature(input: {
  secret: string;
  timestamp: string | undefined;
  signature: string | undefined;
  rawBody: Buffer;
  nowSeconds?: number;
}): SignatureVerdict {
  const { secret, timestamp, signature, rawBody } = input;
  if (!timestamp || !signature) return 'missing';
  if (!/^\d{1,12}$/.test(timestamp)) return 'stale';
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > SIGNATURE_WINDOW_SECONDS) return 'stale';

  const expected = createHmac('sha256', secret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest();
  const given = Buffer.from(signature, 'hex');
  if (given.length !== expected.length) return 'mismatch';
  return timingSafeEqual(given, expected) ? 'ok' : 'mismatch';
}

// --- database -----------------------------------------------------------------

async function audit(actor: AdminActor, action: string, keyId: string, summary: string) {
  await query(
    `INSERT INTO audit_log (actor_id, actor_name, action, entity_key, record_id, summary)
     VALUES ($1, $2, $3, 'api_keys', $4, $5)`,
    [actor.id, actor.name, action, keyId, summary],
  );
}

export async function listKeys(): Promise<ApiKeyView[]> {
  const result = await query<KeyRow>(
    `SELECT ${COLUMNS} FROM api_keys ORDER BY (status = 'active') DESC, created_at DESC`,
  );
  return result.rows.map(toView);
}

export async function getKeyRow(id: string): Promise<KeyRow | null> {
  if (!UUID_RE.test(id)) return null;
  const result = await query<KeyRow>(`SELECT ${COLUMNS} FROM api_keys WHERE id = $1`, [id]);
  return result.rows[0] ?? null;
}

export async function createKey(
  input: Record<string, unknown>,
  actor: AdminActor,
): Promise<{ key: ApiKeyView; plaintext: string; signingSecret?: string }> {
  const label = String(input.label ?? '').trim();
  const kind = String(input.kind ?? '') as KeyKind;
  const targetEntity = String(input.targetEntity ?? '');
  const origins = Array.isArray(input.allowedOrigins)
    ? input.allowedOrigins.map((o) => String(o).trim()).filter(Boolean)
    : [];

  const fields: Record<string, string> = {};
  if (label.length < 2 || label.length > 80) fields.label = 'Give the key a label of 2 to 80 characters';
  if (!(KEY_KINDS as readonly string[]).includes(kind)) fields.kind = 'Kind must be publishable or secret';

  const entity = getEntity(targetEntity);
  if (!entity) fields.targetEntity = 'Unknown entity';
  else if (!entity.publicForm?.enabled) {
    fields.targetEntity = `${entity.label} does not accept public submissions`;
  }

  for (const origin of origins) {
    if (!isValidOrigin(origin)) {
      fields.allowedOrigins = `"${origin}" is not a valid origin (https://example.com, no path, no trailing slash)`;
      break;
    }
  }
  if (kind === 'publishable' && origins.length === 0 && !fields.allowedOrigins) {
    fields.allowedOrigins = 'A publishable key must list at least one allowed origin';
  }

  const rate = input.rateLimitPerMinute === undefined ? DEFAULT_RATE[kind] : Number(input.rateLimitPerMinute);
  if (!Number.isInteger(rate) || rate < 1 || rate > 1000) {
    fields.rateLimitPerMinute = 'Rate limit must be a whole number from 1 to 1000';
  }
  if (Object.keys(fields).length > 0) throw new KeyError(422, 'Validation failed', fields);

  const requireSignature = kind === 'secret' && input.requireSignature === true;

  for (let attempt = 0; attempt < 5; attempt++) {
    const plaintext = generateKey(kind);
    try {
      const result = await query<KeyRow>(
        `INSERT INTO api_keys
           (label, kind, prefix, key_hash, target_entity, allowed_origins,
            rate_limit_per_min, require_signature, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${COLUMNS}`,
        [
          label,
          kind,
          plaintext.slice(0, PREFIX_LENGTH),
          hashKey(plaintext),
          targetEntity,
          kind === 'publishable' ? origins : [],
          rate,
          requireSignature,
          actor.id,
        ],
      );
      const row = result.rows[0];
      await audit(actor, 'api_key_create', row.id, `Created ${kind} API key "${label}" for ${targetEntity}`);
      return {
        key: toView(row),
        plaintext,
        ...(requireSignature ? { signingSecret: signingSecretFor(row.id) } : {}),
      };
    } catch (err) {
      if ((err as { code?: string }).code === '23505') continue; // prefix collision: draw again
      throw err;
    }
  }
  throw new Error('Could not generate a unique API key');
}

export async function revokeKey(id: string, actor: AdminActor): Promise<ApiKeyView> {
  const existing = await getKeyRow(id);
  if (!existing) throw new KeyError(404, 'Key not found');
  if (existing.status === 'revoked') return toView(existing);

  const result = await query<KeyRow>(
    `UPDATE api_keys SET status = 'revoked', revoked_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
    [id],
  );
  await audit(actor, 'api_key_revoke', id, `Revoked API key "${existing.label}"`);
  return toView(result.rows[0]);
}

/** Find the row for a key as presented by a caller. Null when it is not one of ours. */
export async function resolveKey(presented: string | undefined): Promise<KeyRow | null> {
  if (!presented || presented.length < PREFIX_LENGTH || presented.length > 128) return null;
  if (!presented.startsWith('pk_live_') && !presented.startsWith('sk_live_')) return null;

  const result = await query<KeyRow>(`SELECT ${COLUMNS} FROM api_keys WHERE prefix = $1`, [
    presented.slice(0, PREFIX_LENGTH),
  ]);
  const row = result.rows[0];
  if (!row) return null;

  const a = Buffer.from(hashKey(presented), 'hex');
  const b = Buffer.from(row.key_hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b) ? row : null;
}

export async function touchLastUsed(id: string): Promise<void> {
  await query('UPDATE api_keys SET last_used_at = now() WHERE id = $1', [id]);
}

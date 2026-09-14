/**
 * services/apiKeys.ts - Issue, verify, rotate and revoke lead-capture keys.
 *
 * Storage
 *   api_keys
 *     id                 uuid pk
 *     label              text not null       -- names it in the delivery log
 *     kind               text not null       -- publishable | secret
 *     prefix             text not null       -- e.g. pk_live_7fa2, indexed
 *     key_hash           bytea not null      -- argon2/bcrypt of the full key
 *     target_entity      text not null       -- one key, one entity
 *     allowed_origins    text[]              -- required for publishable
 *     rate_limit_per_min int not null
 *     require_signature  bool not null default false
 *     signing_secret     bytea null          -- encrypted, secret keys only
 *     status             text not null       -- active | revoked
 *     created_by         uuid
 *     created_at         timestamptz
 *     last_used_at       timestamptz null
 *     revoked_at         timestamptz null
 *
 * Rules
 *   - Store a HASH, never the key. Return the plaintext once, at creation, and
 *     make the UI say plainly that it will not be shown again.
 *   - Look up by `prefix` (indexed), then verify the full key against the hash
 *     with a timing-safe compare. Hashing every row on every request does not
 *     scale; scanning does not either.
 *   - A publishable key with an empty origin allowlist is refused at creation.
 *     A browser key open to any origin is open to the whole internet.
 *   - `target_entity` is validated against the loaded entity config, and is
 *     immutable. Repointing a live key silently changes where a client's leads
 *     land.
 *   - Revocation is immediate and irreversible. Keep the row for the audit
 *     trail and so the delivery log can still name the key.
 *   - Rotation is the answer to every "we lost the key" and every offboarding
 *     (SECURITY.md 4.1): issue new, update the client's site, revoke old. Never
 *     reuse a key value.
 *   - `last_used_at` is what tells you a key is dead weight. A key unused for
 *     months is a liability, not an asset.
 *
 * Signature verification (secret keys with signing enabled)
 *   HMAC-SHA256 over `${timestamp}.${rawBody}` using the signing secret,
 *   compared timing-safely, with the timestamp inside a few minutes of now so a
 *   captured request cannot be replayed later. Same raw-body discipline as the
 *   Meta webhook: capture the buffer before any JSON parser touches it.
 *
 * Phase 3. Tests: tests/unit/apiKeys.test.ts - hash round-trip, timing-safe
 * verify, publishable-without-origins refused, revoked key refused, expired
 * timestamp refused.
 */

export {};
// TODO(Phase 3): implement

-- 003_lead_capture.sql - API keys for website lead capture, and the delivery log.
--
-- A key is stored as a SHA-256 hash, never as the key. The keys are 192 random
-- bits, so a fast hash is enough (there is nothing to brute force) and it lets us
-- look a key up by its prefix without hashing every row. The plaintext is shown
-- once, at creation.

CREATE TABLE IF NOT EXISTS api_keys (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label              text NOT NULL,
  kind               text NOT NULL CHECK (kind IN ('publishable', 'secret')),
  prefix             text NOT NULL,
  key_hash           text NOT NULL,
  target_entity      text NOT NULL,
  allowed_origins    text[] NOT NULL DEFAULT '{}',
  rate_limit_per_min integer NOT NULL CHECK (rate_limit_per_min BETWEEN 1 AND 1000),
  require_signature  boolean NOT NULL DEFAULT false,
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_by         uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  last_used_at       timestamptz,
  revoked_at         timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS api_keys_prefix_uniq ON api_keys (prefix);

-- Every request to the capture endpoint, accepted or refused. This is what
-- answers "we sent it and nothing arrived". key_id is null when the key was
-- unknown (nothing to attribute the request to).
CREATE TABLE IF NOT EXISTS capture_deliveries (
  id              bigserial PRIMARY KEY,
  at              timestamptz NOT NULL DEFAULT now(),
  key_id          uuid REFERENCES api_keys (id) ON DELETE SET NULL,
  target_entity   text,
  origin          text NOT NULL DEFAULT '',
  ip              text NOT NULL DEFAULT '',
  outcome         text NOT NULL,
  http_status     integer NOT NULL,
  payload         jsonb NOT NULL DEFAULT '{}'::jsonb,
  error           text,
  record_id       uuid,
  idempotency_key text
);

CREATE INDEX IF NOT EXISTS capture_deliveries_at_idx ON capture_deliveries (at DESC);
CREATE INDEX IF NOT EXISTS capture_deliveries_idem_idx
  ON capture_deliveries (key_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

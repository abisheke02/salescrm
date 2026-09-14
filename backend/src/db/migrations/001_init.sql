-- 001_init.sql — generic record store, users, audit.
--
-- ONE table for every entity type. A gym lead, a restaurant enquiry and a
-- property enquiry are all rows in `records`, distinguished by entity_key.
-- Adding a vertical must never mean adding a table.
--
-- Why promoted columns AND jsonb: the fields every list view filters and sorts
-- on need real indexes; everything vertical-specific lives in `data`. Pure
-- jsonb makes the common queries slow; pure columns defeat config-driven
-- entities.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- --- users -----------------------------------------------------------------

CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  name          text NOT NULL,
  role          text NOT NULL,
  password_hash text NOT NULL,
  active        boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS users_role_idx ON users (role) WHERE active;

-- --- records ---------------------------------------------------------------

CREATE TABLE IF NOT EXISTS records (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_key      text NOT NULL,
  entity_version  integer NOT NULL,

  -- promoted columns: common across entities, indexed, queried constantly
  full_name       text,
  phone           text,
  email           text,
  source          text,
  status          text,
  owner_id        uuid REFERENCES users (id) ON DELETE SET NULL,
  next_follow_up  date,

  -- entity-specific payload
  data            jsonb NOT NULL DEFAULT '{}'::jsonb,

  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_by      uuid REFERENCES users (id) ON DELETE SET NULL,
  deleted_at      timestamptz
);

CREATE INDEX IF NOT EXISTS records_entity_status_idx
  ON records (entity_key, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS records_entity_owner_idx
  ON records (entity_key, owner_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS records_phone_idx
  ON records (phone) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS records_follow_up_idx
  ON records (next_follow_up) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS records_data_gin_idx
  ON records USING gin (data);

-- Deduplication is per entity, not global: the same person may legitimately be
-- a gym lead and a restaurant enquiry.
CREATE UNIQUE INDEX IF NOT EXISTS records_entity_phone_uniq
  ON records (entity_key, phone) WHERE deleted_at IS NULL AND phone IS NOT NULL;

-- --- audit -----------------------------------------------------------------
-- Append-only. No UPDATE or DELETE route exists for this table by design.

CREATE TABLE IF NOT EXISTS audit_log (
  id          bigserial PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  actor_id    uuid REFERENCES users (id) ON DELETE SET NULL,
  actor_name  text NOT NULL,
  action      text NOT NULL,
  entity_key  text,
  record_id   uuid,
  summary     text NOT NULL,
  detail      jsonb
);

CREATE INDEX IF NOT EXISTS audit_at_idx ON audit_log (at DESC);
CREATE INDEX IF NOT EXISTS audit_record_idx ON audit_log (record_id, at DESC);

-- --- migration bookkeeping -------------------------------------------------

CREATE TABLE IF NOT EXISTS schema_migrations (
  name       text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

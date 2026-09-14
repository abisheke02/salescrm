/**
 * models/Record.ts - The generic record model. Entity type comes from config.
 *
 * There is ONE table for every entity type. A gym lead, a restaurant enquiry
 * and a property enquiry are all rows here, distinguished by `entity_key`.
 * Adding a vertical must never mean adding a table.
 *
 * Shape (PostgreSQL - JSONB is exactly why Postgres and not SQLite):
 *
 *   id                uuid primary key
 *   entity_key        text not null      -- FK in spirit to a loaded config key
 *   entity_version    int  not null      -- config version at write time
 *   data              jsonb not null     -- entity-specific fields
 *   -- promoted columns: common across entities, indexed, queried constantly
 *   full_name         text
 *   phone             text               -- normalized E.164
 *   email             text
 *   source            text
 *   status            text               -- pipeline stage
 *   owner_id          uuid null
 *   next_follow_up    date null
 *   created_at        timestamptz not null default now()
 *   updated_at        timestamptz not null
 *   created_by        uuid
 *   updated_by        uuid
 *   deleted_at        timestamptz null   -- soft delete
 *
 * Indexes: (entity_key, status), (entity_key, owner_id), (phone),
 *          (next_follow_up) where deleted_at is null, GIN on data.
 *
 * Why promoted columns AND jsonb: the fields every list view filters and sorts
 * on need real indexes; everything vertical-specific lives in jsonb. Pure jsonb
 * would make the common queries slow; pure columns would defeat config-driven
 * entities.
 *
 * Rules
 *   - `phone` is the WhatsApp identity. Normalized on write, uniqueness scoped
 *     per entity_key, not global.
 *   - Never query with a caller-supplied entity_key without resolving it
 *     against loaded config first.
 *   - Soft delete by default; a hard delete is admin-only and audited.
 *
 * Phase 1, first migration.
 */

export {};
// TODO(Phase 1): implement

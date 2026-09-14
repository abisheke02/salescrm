/**
 * models/Integration.ts - Connections, external forms and field mappings.
 *
 * Tables
 *
 *   integrations
 *     id                uuid pk
 *     provider          text not null      -- resolved against provider config
 *     label             text not null
 *     status            text not null      -- connected | disconnected |
 *                                          -- pending_verification | error |
 *                                          -- token_expiring
 *     status_detail     text null          -- human-readable, shown in the UI
 *     config            jsonb not null     -- NON-SECRET values only
 *     secrets           bytea not null     -- encrypted blob, never in `config`
 *     scopes            text[] null
 *     webhook_secret    bytea null
 *     connected_at      timestamptz null
 *     last_sync_at      timestamptz null
 *     token_expires_at  timestamptz null
 *     rotated_at        timestamptz null
 *     created_by        uuid
 *
 *   external_forms                          -- imported, read-only mirrors
 *     id                uuid pk
 *     integration_id    uuid fk
 *     external_id       text not null       -- Meta's form id
 *     name              text not null
 *     context           text                -- Page / IG account
 *     target_entity     text not null       -- resolved against config registry
 *     definition        jsonb not null      -- fields as the provider states them
 *     imported_at       timestamptz
 *     unique (integration_id, external_id)
 *
 *   field_mappings
 *     id                uuid pk
 *     external_form_id  uuid fk
 *     external_name     text not null
 *     crm_field         text null           -- null = deliberately dropped
 *     unique (external_form_id, external_name)
 *     unique (external_form_id, crm_field) where crm_field is not null
 *
 * Rules
 *   - `secrets` is encrypted at rest with a key from env. A dump of this table
 *     must be useless on its own.
 *   - Secrets are NEVER selected into an API response. The read path returns
 *     `config` plus a masked hint, and nothing more.
 *   - The unique index on (external_form_id, crm_field) is what stops two Meta
 *     fields silently overwriting each other into one CRM field. Enforce it in
 *     the database, not only in application code.
 *   - `target_entity` and every `crm_field` are validated against the loaded
 *     entity config on write, never trusted from the payload.
 *
 * Phase 2.
 */

export {};
// TODO(Phase 2): implement

/**
 * models/FormDefinition.ts - Hosted forms that we build and serve ourselves.
 *
 * Distinct from external_forms (models/Integration.ts), which mirror forms
 * built inside someone else's product. We own these end to end.
 *
 *   form_definitions
 *     id                 uuid pk
 *     slug               text not null unique   -- the /f/:slug route
 *     name               text not null          -- internal name
 *     target_entity      text not null          -- resolved against config
 *     status             text not null          -- draft | published
 *     fields             jsonb not null         -- ordered FormField[]
 *     settings           jsonb not null         -- headline, copy, rate limit,
 *                                               -- allowed embed domains
 *     from_template      text null
 *     created_by         uuid
 *     created_at         timestamptz
 *     updated_at         timestamptz
 *
 * A FormField POINTS AT an entity config field - it does not define one:
 *   { entityField, label?, placeholder?, help?, required? }
 *
 * That indirection is the whole design. Field definitions live in ONE place
 * (the entity config), so validation, storage, reporting and every lead source
 * agree. A form that could invent fields would fork all four.
 *
 * Validation on save
 *   - Every `entityField` must be in the entity's publicForm.writableFields.
 *     This is a security control, not a convenience: it is what stops a form
 *     writing status, owner_id or an internal scoring field.
 *   - A form may TIGHTEN `required`, never loosen what the config demands.
 *   - A field the config marks required and writable cannot be left off.
 *   - Slug is lowercase/digits/hyphens, unique, and immutable once the form has
 *     submissions - changing it breaks every ad and QR code pointing at it.
 *   - `allowed_domains` drives the CORS allowlist for the embed.
 *
 * Deleting a published form breaks a live public URL. Soft delete, warn with
 * the 30-day submission count, and audit it.
 *
 * Phase 3.
 */

export {};
// TODO(Phase 3): implement

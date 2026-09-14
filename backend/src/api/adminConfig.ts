/**
 * api/adminConfig.ts - Runtime configuration API.
 *
 * Backs the admin UI: entity definitions, fields, pipelines, roles and
 * permissions, public form settings, WhatsApp template mapping.
 *
 * This is the highest-privilege surface in the product. Admin-only, every
 * change audited with a full before/after diff.
 *
 * Rules:
 *   - Validate a config change against EXISTING DATA before applying it.
 *     Narrowing a field's type or removing an option that live records use is
 *     rejected with the count of affected records - you do not get to silently
 *     corrupt a client's data with a dropdown edit.
 *   - Any breaking change bumps the entity `version` and goes through
 *     services/fieldVersioning.ts so old records stay readable.
 *   - Config changes on a live client's entity require approval (Phase 4).
 *   - Entity `key` is immutable once records exist.
 *
 * Phase 1 (read + basic write) / Phase 4 (roles, approval-gated changes).
 */

export {};
// TODO(Phase 1): implement

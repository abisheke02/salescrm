/**
 * services/fieldVersioning.ts - Keeps old records readable after a config
 * change.
 *
 * The whole product is config-driven, so entity configs WILL change while live
 * records exist. Without this, renaming a field orphans every record that used
 * the old name and a client loses data they can still see in their exports.
 *
 * Responsibilities
 *   - Stamp every record with the entity config version it was written under.
 *   - Maintain the version history of each entity config.
 *   - On read, migrate a record's payload forward to the current version:
 *     renamed field -> map old key to new; removed field -> retain in an
 *     `_archived` sub-object, never destroy; retyped field -> coerce if safe,
 *     otherwise surface as unmigrated rather than guessing.
 *   - Report, before a config change is applied, how many live records the
 *     change would affect. adminConfig.ts uses this to block destructive edits.
 *
 * Principle: never destroy data on a config change. A removed field's values
 * stay retrievable.
 *
 * Phase 1. Tests: tests/unit/fieldVersioning.test.ts - read a record after a
 * field rename, removal, and type change.
 */

export {};
// TODO(Phase 1): implement

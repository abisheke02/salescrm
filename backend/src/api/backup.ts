/**
 * api/backup.ts - Backup and restore.
 *
 * Backup/restore must be TESTED against a client's actual config before that
 * client goes live - it is a hard item on the pre-launch checklist
 * (TEST_PLAN.md 5.3). An untested backup is not a backup.
 *
 * Scope: database dump + entity configs + workflow definitions together. A
 * restore of data without its matching config version is not restorable.
 *
 * Routes: trigger backup (admin), list backups, restore (admin + approval),
 *         download.
 *
 * Requirements:
 *   - Nightly automated backup (BACKUP_CRON) via services/scheduler.ts.
 *   - Stored in R2, not on the droplet - a droplet failure must not take the
 *     backups with it.
 *   - Retention policy; encrypted at rest.
 *   - Restore is destructive: admin-only, requires explicit confirmation, and
 *     is loudly audited.
 *   - Backups contain real client data. L0 access only (SECURITY.md 4.2).
 *
 * Phase 3 / pre-launch.
 */

export {};
// TODO(Phase 3): implement

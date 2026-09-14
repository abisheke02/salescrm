/**
 * services/scheduler.ts - Cron-style scheduled jobs.
 *
 * Jobs
 *   - Nightly database + config backup (BACKUP_CRON) -> R2.
 *   - Follow-up reminders for records with next_follow_up due.
 *   - Scheduled workflow triggers (e.g. "3 days after stage entered").
 *   - Audit log retention pruning (AUDIT_LOG_RETENTION_DAYS).
 *   - Queued notification / bulk-email drain.
 *   - Stale approval expiry (Phase 4).
 *
 * Requirements
 *   - Jobs are idempotent. A job that runs twice must not send two reminders.
 *   - A locking mechanism so a second process cannot run the same job
 *     concurrently. This matters the moment there is more than one instance.
 *   - A failing job logs and alerts; it never takes the API process down.
 *   - Timezone is explicit (IST for these clients), not the server default.
 *
 * Phase 1 (framework) / Phase 3 (email + backup jobs).
 */

export {};
// TODO(Phase 1): implement

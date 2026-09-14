/**
 * services/notifications.ts - Outbound notification dispatch.
 *
 * Channels: in-app, email (SMTP), WhatsApp (via api/whatsapp/send).
 *
 * Covers both transactional notifications (lead assigned, follow-up due,
 * approval pending) and Phase 3 bulk email.
 *
 * Requirements
 *   - Queued with retry + backoff. A failed send is retried, not lost, and
 *     never blocks the request that triggered it.
 *   - Bulk email is batched (EMAIL_BATCH_SIZE) and rate-paced so a few hundred
 *     recipients does not get the sending domain flagged as spam.
 *   - Unsubscribe handling and bounce capture. An unsubscribed address is
 *     excluded at send time, not filtered in the UI.
 *   - Per-user notification preferences respected.
 *   - Every send logged: who, what, which channel, delivery outcome.
 *   - In dev/sandbox, sends are captured to a log rather than delivered.
 *     Fixtures use non-routable numbers/addresses so a dev run cannot message a
 *     real person (SECURITY.md 4.3).
 *
 * Phase 3. Tests: tests/unit/notifications.test.ts + a bulk-send load test.
 */

export {};
// TODO(Phase 3): implement

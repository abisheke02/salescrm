/**
 * services/approvalEngine.ts - Approval state machine.
 *
 * States: pending -> approved | rejected | expired | stale.
 *
 * Rules
 *   - The requester can never be the approver, even if they hold the approver
 *     role. Enforced here, server-side.
 *   - Approver is resolved by role, not by hardcoded user id.
 *   - Transitions are append-only; history is never edited.
 *   - An approval carries the config version it was raised against. If that
 *     config has changed since, the approval is STALE and must be re-raised -
 *     applying it would enact something nobody actually approved.
 *   - Pending approvals expire after a configured window and notify.
 *
 * Phase 4 (v2). Tests: tests/unit/approvalEngine.test.ts - approve, reject,
 * self-approval blocked, stale-after-config-change.
 */

export {};
// TODO(Phase 4): implement

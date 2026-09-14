/**
 * services/workflowEngine.ts - Evaluates and executes workflows.
 *
 * Trigger types: record.created, record.updated, field.changed, stage.entered,
 * message.received, scheduled.
 *
 * Actions: send WhatsApp template, send email, assign owner, set field, create
 * task, notify user, call webhook.
 *
 * Execution rules
 *   - LOOP PROTECTION IS MANDATORY. A workflow whose action changes a field
 *     that triggers the same workflow will run forever. Track an execution
 *     depth per originating event and hard-stop past a limit.
 *   - Actions run in defined order; a failing action does not silently skip the
 *     rest without a logged error.
 *   - External calls (WhatsApp, email, webhook) are queued and retried with
 *     backoff, never executed inline in the request path.
 *   - Each execution is logged: which workflow, which record, which actions,
 *     outcome. When a client asks why a customer got a message, this log is the
 *     answer.
 *   - A workflow referencing a field that no longer exists is disabled and
 *     flagged, not crashed.
 *
 * Phase 1 (engine + field actions) / Phase 2 (WhatsApp actions).
 * Tests: tests/unit/workflowEngine.test.ts - condition matching, action
 * ordering, and an explicit no-infinite-loop test.
 */

export {};
// TODO(Phase 1): implement

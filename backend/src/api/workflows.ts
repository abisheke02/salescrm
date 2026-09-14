/**
 * api/workflows.ts - CRUD for workflow definitions.
 *
 * A workflow is: trigger (record created / field changed / stage entered /
 * scheduled) -> optional conditions -> actions (send WhatsApp, send email,
 * assign owner, set field, create task, notify).
 *
 * Admin-only. Workflow definitions are configuration and are versioned and
 * audited like any other config change.
 *
 * Validation on save is a security control, not a nicety: reject workflows that
 * reference unknown entities, unknown fields, or unapproved WhatsApp templates,
 * and reject cycles that would let a workflow trigger itself.
 *
 * Execution lives in services/workflowEngine.ts - this file is CRUD only.
 *
 * Phase 1 (definitions) / Phase 2 (WhatsApp actions).
 */

export {};
// TODO(Phase 1): implement

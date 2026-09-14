/**
 * api/approvals.ts - Approval request routes.
 *
 * For actions gated behind a second person: discounts beyond a threshold, bulk
 * deletes, config changes to a live client's entity, bulk email above a size.
 *
 * Routes: list pending (for the caller), request, approve, reject, history.
 *
 * Rules:
 *   - A requester may not approve their own request. Enforced server-side.
 *   - Approval state transitions are append-only and audited.
 *   - An approval raised against a config version that has since changed is
 *     stale and must be re-raised, not silently applied.
 *
 * Logic in services/approvalEngine.ts.
 *
 * Phase 4 (v2). The structure exists now so v1 code can call into it later
 * without restructuring.
 */

export {};
// TODO(Phase 4): implement

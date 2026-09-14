/**
 * api/integrations.ts - Third-party connection management.
 *
 * Routes
 *   GET    /api/integrations/providers          provider manifests (config)
 *   GET    /api/integrations/connections        configured connections
 *   GET    /api/integrations/connections/:id
 *   PATCH  /api/integrations/connections/:id    save config
 *   POST   /api/integrations/connections/:id/test
 *   DELETE /api/integrations/connections/:id    disconnect + revoke
 *   GET    /api/integrations/oauth/:provider/start
 *   GET    /api/integrations/oauth/:provider/callback
 *
 * SECRETS - the rules that matter most here:
 *   - Credentials are encrypted at rest with a key from env, never a literal in
 *     source. A connection row must be useless to anyone who only has the DB.
 *   - A secret NEVER leaves the server in full. Responses carry at most the last
 *     four characters. The UI shows a mask.
 *   - A masked value posted back means "unchanged". Writing the mask literally
 *     would destroy a live credential on the first save after opening the page.
 *   - Rotation is expected, not exceptional: an intern leaving or an incident
 *     rotates every credential (SECURITY.md 4.1). Store `rotatedAt` so it can
 *     be audited.
 *   - OAuth `state` is single-use, random, and bound to the session. A callback
 *     with a state we did not issue is rejected.
 *
 * Access: admin only for write, admin/manager for read. Never an agent - a
 * connection row is credential material even masked. Every change is audited
 * with a before/after diff that redacts secret values.
 *
 * Honest status is a feature. `connected` must mean traffic actually flows.
 * A Meta connection whose business verification is still pending is NOT ready,
 * and the API says so rather than returning a green tick.
 *
 * Phase 2. Tests: tests/integration/integrations.test.ts - masked round-trip
 * does not overwrite, non-admin write rejected, OAuth state replay rejected.
 */

export {};
// TODO(Phase 2): implement

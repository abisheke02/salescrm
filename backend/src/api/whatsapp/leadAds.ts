/**
 * api/whatsapp/leadAds.ts - Meta Lead Ads (Instant Forms) ingestion.
 *
 * Lives beside the WhatsApp code because it shares the Meta app, the webhook
 * infrastructure and the signature verification.
 *
 * WHAT WE CAN AND CANNOT DO - worth being blunt about, because product
 * expectations here are routinely wrong:
 *
 *   CAN: list Instant Forms on a connected Page, read their field definitions,
 *        receive each submission via the `leadgen` webhook field, and fetch the
 *        full lead by id from the Graph API.
 *
 *   CANNOT: create, edit or delete an Instant Form. Meta does not expose form
 *           authoring to us. Forms are built in Ads Manager. Any UI implying
 *           otherwise is a button that cannot work.
 *
 * Flow
 *   1. Webhook fires with a leadgen_id (the payload does NOT carry the answers).
 *   2. Verify X-Hub-Signature-256 over the raw body. Reject unverified.
 *   3. Respond 200 immediately, then process async - Meta retries slow replies.
 *   4. Fetch the lead by id using the Page access token.
 *   5. Hand the answers to leadSourceRegistry.ts with the stored mapping.
 *
 * Practical traps
 *   - Deduplicate on leadgen_id. Retries are normal, not exceptional.
 *   - Page access tokens expire. Detect and surface expiry BEFORE it silently
 *     stops lead flow - a dead token looks exactly like "no leads today".
 *   - Backfill on first connect: Meta retains recent leads, so a new connection
 *     should offer to pull them rather than starting from empty.
 *   - Field names are per-form and arbitrary. Never hardcode them; that is what
 *     the mapping is for.
 *   - `leads_retrieval` is a reviewed permission. Budget for App Review time on
 *     top of business verification.
 *
 * Phase 2. Tests: tests/integration/leadAds.test.ts - tampered signature
 * rejected, duplicate leadgen_id ingested once, unmapped field dropped.
 */

export {};
// TODO(Phase 2): implement

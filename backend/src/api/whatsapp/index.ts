/**
 * api/whatsapp/ - Meta Cloud API integration.
 *
 * Built directly on Meta's Cloud API. NOT resold through AiSensy/Interakt -
 * that is a core product differentiator, do not introduce a reseller SDK.
 *
 * Files in this folder
 *   webhook.ts    GET verification handshake + POST inbound payload handling
 *   send.ts       outbound template and session messages
 *   templates.ts  template registry; names must match Meta-approved templates
 *   signature.ts  X-Hub-Signature-256 verification
 *
 * Webhook security - the two things that are easiest to get wrong:
 *   1. RAW BODY. The signature is computed over the exact bytes Meta sent.
 *      Capture the raw buffer BEFORE any JSON parser runs. Verifying against a
 *      re-serialized body fails, or worse, passes on the wrong bytes.
 *   2. TIMING-SAFE COMPARE. Use crypto.timingSafeEqual, never ===.
 *   Unverified payloads are rejected 401 and logged. No exceptions.
 *
 * Also required:
 *   - Rate limiting (internet-facing, abusable).
 *   - Idempotency: Meta retries. Deduplicate on message id so a retry cannot
 *     create a second record.
 *   - Respond 200 fast, process async. Meta retries on slow responses.
 *
 * Inbound flow: verify -> dedupe -> match sender phone to an existing record
 * (E.164 normalized) -> create if new -> fire workflow triggers -> auto-reply.
 *
 * Phase 2 (5-7 focused days + 1-2 weeks Meta business verification wait -
 * start the verification during Phase 1 so it is not the critical path).
 * Tests: tests/integration/whatsapp.test.ts
 */

export {};
// TODO(Phase 2): implement

/**
 * api/leadCapture.ts - Public lead-capture API for client websites.
 *
 * The client keeps their own website and their own form markup. On submit their
 * site POSTs JSON here and it becomes a record.
 *
 *   POST /api/capture/v1/leads
 *   Headers: Content-Type: application/json
 *            X-Api-Key: <key>
 *            X-Signature: <hmac>        (secret keys with signing enabled)
 *            X-Timestamp: <unix>        (replay window, with the signature)
 *
 * This is internet-facing and called by code we do not control or review.
 * Assume every request is hostile until proven otherwise.
 *
 * TWO KEY KINDS - the security crux
 *
 *   publishable (pk_live_…)  Goes in browser JavaScript, so it is PUBLIC by
 *                            construction: anyone can read it in view-source.
 *                            Therefore it is create-only on exactly one entity,
 *                            bound to an origin allowlist, and rate limited. It
 *                            can never read, update or delete anything. Treat a
 *                            leaked publishable key as spam risk, not a breach.
 *
 *   secret (sk_live_…)       Server-to-server only. May additionally require an
 *                            HMAC signature over the raw body. If one ever
 *                            appears in frontend code, it is leaked - revoke it.
 *
 * Keys are stored HASHED. The plaintext is returned once at creation and never
 * again; a lost key is rotated, not recovered. Compare with a timing-safe
 * function against the hash, and index by key prefix so lookup is not a scan.
 *
 * Request handling, in order:
 *   1. Resolve the key. Unknown, revoked or expired -> 401.
 *   2. Publishable key: check the Origin header against the allowlist -> 403.
 *      Note that Origin is trivially forged outside a browser; the allowlist
 *      stops other people's SITES using the key, not a determined script. Rate
 *      limiting and create-only scope are what contain that case.
 *   3. Rate limit per key and per IP -> 429.
 *   4. Body size cap -> 413.
 *   5. Signature check for signing-enabled keys, over the RAW body, timing-safe,
 *      with a timestamp window to stop replay -> 401.
 *   6. Field allowlist: the payload may only contain fields in the target
 *      entity's publicForm.writableFields. Anything else -> 400, NAMING the
 *      offending fields. Do not silently drop them: their developer needs to
 *      know, and swallowing utm_source quietly is how a client believes data is
 *      being captured when it is not.
 *   7. Validate through the same validator every other write uses.
 *   8. Server sets source, status and owner (via leadRouting). A caller can
 *      never set status, owner_id or any internal field - step 6 already
 *      rejected them, and this is the second line.
 *   9. Deduplicate on normalized phone within a short window, so a double-click
 *      on their submit button does not create two leads.
 *
 * Responses are boring on purpose: 201 with a record id, or an error that
 * explains the fix without revealing whether a person already exists in the
 * CRM. No enumeration.
 *
 * CORS: allow only the key's listed origins, and only POST. A preflight from an
 * unlisted origin is refused.
 *
 * IDEMPOTENCY: accept an optional Idempotency-Key header so their retry logic
 * cannot double-submit. Networks fail mid-request; a retry is correct behaviour
 * and must be safe.
 *
 * DELIVERY LOG: record every attempt - accepted or refused - with key, origin,
 * IP, outcome, HTTP status, the payload and the error text. This is the only
 * thing that answers "we sent it and nothing arrived", and that conversation
 * happens on every integration. Retain per policy and redact anything sensitive.
 *
 * Phase 3. Tests: tests/integration/leadCapture.test.ts - unknown field named
 * in a 400, disallowed origin refused, revoked key refused, rate limit returns
 * 429, replayed signature refused, duplicate submit deduplicated, and every
 * attempt appearing in the delivery log.
 */

export {};
// TODO(Phase 3): implement

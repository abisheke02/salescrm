/**
 * api/publicForms.ts - External, UNAUTHENTICATED lead-capture endpoints.
 *
 * Internet-facing and abusable. Treat every request as hostile.
 *
 * Routes
 *   GET  /f/:formSlug         public form schema (publicForm.writableFields only)
 *   POST /f/:formSlug         submit
 *
 * Non-negotiable controls (SECURITY.md 4.4):
 *   - Rate limit per IP and per form (config: rateLimitPerMinute). 429 over it.
 *   - Request body size cap.
 *   - A submission may ONLY write fields listed in the entity config's
 *     publicForm.writableFields. Anything else -> 400. This is what stops a
 *     stranger setting status, owner_id, or an internal scoring field.
 *   - Server-side validation against the field rules; never trust the client.
 *   - Honeypot field + minimum time-on-form for bot filtering.
 *   - CORS restricted to the client's registered domains.
 *   - Never leak whether a phone/email already exists - no enumeration.
 *   - Errors are generic to the caller, detailed in the server log.
 *
 * On success: create record with source=web_form, status=new, hand to
 * leadRouting.ts, fire workflows, audit as source=public_form.
 *
 * Phase 3. Tests: tests/integration/publicForms.test.ts (including rate-limit
 * and undeclared-field rejection).
 */

export {};
// TODO(Phase 3): implement

/**
 * api/broadcasts.ts - Bulk WhatsApp and bulk email.
 *
 * WHERE THIS SITS IN THE PRODUCT
 *   A separate module over the SAME contact records as the pipeline.
 *     Pipeline  = one person over time (stages, owner, follow-ups)
 *     Broadcast = many people at once (a batch job with its own lifecycle)
 *   Same database, different screen. Splitting the data would give two contact
 *   lists that drift and unsubscribes that do not sync - which is a legal
 *   problem, not a cosmetic one.
 *
 * Routes
 *   GET    /api/broadcasts
 *   POST   /api/broadcasts                    create/update a draft
 *   POST   /api/broadcasts/audience/preview   resolve rule -> real numbers
 *   POST   /api/broadcasts/check              blockers + warnings before send
 *   POST   /api/broadcasts/:id/queue          hand to the send worker
 *   POST   /api/broadcasts/:id/pause          stop an in-flight send
 *   GET    /api/broadcasts/:id/deliveries     per-recipient report
 *   GET    /api/broadcasts/limits             current tier + quality
 *
 * WHATSAPP IS NOT EMAIL. The rules below are Meta's, not ours, and the API must
 * enforce them rather than discovering them at send time:
 *
 *   - Outside the 24-hour customer service window, ONLY pre-approved templates
 *     may be sent. Reject a send whose template is not `approved`.
 *   - A number has a MESSAGING TIER capping unique recipients per rolling 24h.
 *     An audience larger than the remaining capacity does not fail - it SPANS
 *     multiple windows, and the client must be told that before they promise a
 *     launch date.
 *   - Opt-in is required by policy. No opt-in, no send. Not a warning.
 *   - QUALITY RATING falls with blocks and reports; a low rating can cut the
 *     tier or get the number restricted. That is the client's business phone
 *     number. Refuse marketing sends at low quality rather than letting a
 *     campaign destroy the channel.
 *
 *   Meta changes thresholds. Read the tier and quality from the Graph API at
 *   send time; never hardcode them.
 *
 * SENDING IS A BACKGROUND JOB, never inline in a request. It may span days.
 *   - Per-recipient rows written up front, then updated from status callbacks.
 *   - Rate-paced well under the cap, not fired in a burst.
 *   - Idempotent per (broadcast, record): a retry must not double-send. This is
 *     the single most damaging bug possible here - a customer receiving the
 *     same marketing message five times will block the number.
 *   - Pausable mid-flight, and it must actually stop.
 *   - Resumable across windows without re-sending anyone.
 *
 * AUDIENCE IS A LIVE QUERY, not a frozen list. Someone who unsubscribes between
 * scheduling and sending must be excluded at send time. Re-evaluate consent for
 * every recipient at the moment of sending, not only at preview.
 *
 * EMAIL specifics
 *   - Unsubscribe link is mandatory in every marketing email. Reject a template
 *     without one rather than sending it.
 *   - SPF/DKIM/DMARC on the sending domain, or it lands in spam.
 *   - Bounce handling: a hard bounce marks the address undeliverable so the
 *     next campaign skips it. Repeated sends to dead addresses wreck domain
 *     reputation.
 *   - Warm a new sending domain gradually.
 *
 * Access: admin and manager only. An agent must not be able to message the
 * whole client list.
 *
 * Every broadcast is audited: who queued it, to how many, with which template.
 * When a client asks why a customer got a message, this is the answer.
 *
 * Phase 3. Tests: tests/integration/broadcasts.test.ts - unapproved template
 * rejected, unsubscribed contact never included, audience over tier splits into
 * windows, retry does not double-send, pause actually stops.
 */

export {};
// TODO(Phase 3): implement

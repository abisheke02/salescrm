/**
 * services/leadSourceRegistry.ts - Normalizes every inbound lead, whatever it
 * came from, into one shape before it reaches crud.ts.
 *
 * Sources: Meta Lead Ads, WhatsApp inbound, hosted public forms, generic
 * incoming webhooks, CSV import, manual entry.
 *
 * The whole point: ONE ingestion path. A lead from a Meta Instant Form and a
 * lead from our own hosted form must land through the same validation, the same
 * routing and the same audit trail. Two paths means two sets of bugs and two
 * different ideas of what a valid record is.
 *
 * Pipeline
 *   1. Resolve the connection and its target entity (config registry).
 *   2. Apply the connection's field mapping: external field -> entity field.
 *   3. Drop unmapped external values deliberately, and log that they were
 *      dropped - silent loss is how "the CRM lost my lead" starts.
 *   4. Reject any mapped field the entity does not declare as publicly
 *      writable. An external submission is untrusted, exactly like a public
 *      form - it may never set status, owner_id or an internal field.
 *   5. Validate through the same validator as every other write.
 *   6. Deduplicate on normalized phone within the entity.
 *   7. Hand to leadRouting.ts, then fire workflows.
 *
 * A mapping that leaves a REQUIRED entity field without a source is incomplete.
 * Detect that at mapping-save time and warn loudly, because at ingest time the
 * only options are to reject the lead or write a broken record - both bad, and
 * both avoidable earlier.
 *
 * Phase 2 (Meta) / Phase 3 (forms, webhooks, import).
 * Tests: tests/unit/leadSourceRegistry.test.ts - unmapped field dropped and
 * logged, non-writable target rejected, duplicate phone merged not duplicated.
 */

export {};
// TODO(Phase 2): implement

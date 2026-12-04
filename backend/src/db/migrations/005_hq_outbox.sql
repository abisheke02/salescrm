-- 005_hq_outbox.sql - Deals waiting to be sent to VisionNex HQ.
--
-- Every create / edit / delete of an opportunity puts (or puts back) one row here;
-- services/hqSync.ts sends it and retries until HQ has it. One row per deal, so ten
-- quick edits become one send of the latest state, not ten.
--
-- queued_at changes on every new edit. A send only marks the row done when
-- queued_at is still what it read, so an edit made while a send was in flight is
-- sent again rather than lost.

CREATE TABLE IF NOT EXISTS hq_outbox (
  record_id    uuid PRIMARY KEY,
  entity_key   text NOT NULL,
  queued_at    timestamptz NOT NULL DEFAULT now(),
  attempts     integer NOT NULL DEFAULT 0,
  next_try_at  timestamptz,
  last_error   text,
  sent_at      timestamptz,
  hq_deal_id   text
);

CREATE INDEX IF NOT EXISTS hq_outbox_due_idx ON hq_outbox (next_try_at) WHERE sent_at IS NULL;

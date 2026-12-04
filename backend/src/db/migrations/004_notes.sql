-- 004_notes.sql - Calls, meetings, emails and notes logged against any record.
--
-- One table for every entity, like `records`: a note belongs to a record, and the
-- record's entity decides who may read it. There is no per-note permission; a
-- user who can open the record can read and add its notes.
--
-- Append-only from the product: no edit or delete route, so the log of what was
-- said to a client cannot be rewritten after the fact.

CREATE TABLE IF NOT EXISTS notes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_id       uuid NOT NULL REFERENCES records (id) ON DELETE CASCADE,
  entity_key      text NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('call', 'meeting', 'email', 'note')),
  done_on         date NOT NULL,
  body            text NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  next_follow_up  date,
  author_id       uuid REFERENCES users (id) ON DELETE SET NULL,
  author_name     text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notes_record_idx ON notes (record_id, done_on DESC, created_at DESC);
-- Activity reports count calls/meetings/emails per person per month.
CREATE INDEX IF NOT EXISTS notes_author_month_idx ON notes (author_id, done_on);

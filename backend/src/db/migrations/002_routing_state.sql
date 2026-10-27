-- 002_routing_state.sql - round-robin pointer per entity.
--
-- Lead routing rotates through the available owners. The pointer lives in the
-- database, and is advanced under a row lock, so two leads arriving at the same
-- moment cannot land on the same person (see services/leadRouting.ts).

CREATE TABLE IF NOT EXISTS routing_state (
  entity_key text PRIMARY KEY,
  pointer    integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

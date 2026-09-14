# _disabled_entities/

Entity configs that are parked, not deleted.

Pattern taken from the VisionNex HQ build (`D:\vision`), where two entities sit
here because their schema was never converted to the current format — a
deliberate "disable rather than guess" call.

## Why not just delete them

A deleted entity config is the only record of what a client's data used to look
like. Once it is gone, records written under it cannot be interpreted, and
nobody can answer "what did this field mean". Parking costs nothing.

## Rules

- The loader ignores this directory entirely. Nothing here affects a running
  system.
- Every file here needs a comment at the top saying **why** it is disabled and
  **what** would need to be true to re-enable it.
- If live records exist for a disabled entity, say so in that comment. Their
  data is still in the `records` table and still needs a migration path.

Currently empty.

# tests/integration/

API endpoints against a **real** PostgreSQL test database. Covers **every route
in `backend/src/api/`** (TEST_PLAN.md 5.1).

## Database

- Runs against `TEST_DATABASE_URL`. **Never** the dev or sandbox database, and
  obviously never production.
- Migrated on start, truncated between test files.
- Fake data only (SECURITY.md 4.3).

## Planned files

| File | Covers |
|---|---|
| `records.test.ts` | CRUD across at least two entity configs, to prove genericity; pagination, filtering, sorting; unknown entity key returns 404 before any query |
| `rbac.test.ts` | Every route as every role, plus no-token and expired-token; agent scope returns only own records, including in list counts and export |
| `whatsapp.test.ts` | GET verification handshake echoes the challenge; valid signature accepted; tampered body rejected 401; replayed message id deduplicated; inbound creates a record and fires auto-reply |
| `publicForms.test.ts` | Valid submit creates a record; undeclared field rejected 400; over-rate-limit returns 429; honeypot submission silently discarded |
| `importExport.test.ts` | CSV round-trip; malformed row reported not crashed; duplicate detection on normalized phone; export respects RBAC scope |
| `adminConfig.test.ts` | Config change validated against existing data; destructive edit rejected with affected-record count; entity key immutable once records exist |
| `audit.test.ts` | Every create/update/delete/login writes an audit entry; audit records cannot be updated or deleted |
| `injection.test.ts` | Injection strings in every input field, including entity and field names in config payloads |

## Conventions

- Real HTTP requests through the app, not direct service calls.
- Each test creates the data it needs; no shared mutable fixtures between files.
- External services (Meta, SMTP, R2) are stubbed at the network boundary. No
  test sends a real WhatsApp message or email.

```bash
npm run test:integration   # requires TEST_DATABASE_URL
```

# TEST_PLAN.md

Section 5 of the End-to-End Plan. Updated as new test cases are added.

---

## 5.1 Testing layers

| Layer | What it covers | Applies to |
|---|---|---|
| **Unit** | Individual functions: field validation, RBAC permission checks, lead-routing logic, workflow trigger conditions | Every service in `backend/src/services/` |
| **Integration** | API endpoints against a real test database: CRUD, WhatsApp webhook receipt + reply, public form submission → record creation | Every route in `backend/src/api/` |
| **E2E** | Full user flows through the actual UI: create lead → assign → WhatsApp auto-reply fires → status change → notification sent | Core user journeys, against staging |
| **Security** | Unauthorized access per role, SQL injection on every input field, webhook signature rejection on tampered payloads | Before every production deploy |
| **Load / performance** | Bulk lead import (hundreds of records) and concurrent WhatsApp webhook traffic | Before onboarding any client with real volume |
| **UAT** | Each of the 5 existing clients tests their own configured version with real (non-sensitive) scenarios | End of each rollout phase |

### Per-layer specifics

**Unit — `tests/unit/`**
- `crud` — config-driven field validation: required, type coercion, unknown field rejection, max length.
- `leadRouting` — round-robin wrap-around, priority ordering, all-owners-unavailable, single-owner edge case.
- `workflowEngine` — trigger condition matching, no infinite trigger loops, action ordering.
- `approvalEngine` — approve, reject, approver-is-requester, stale-approval-after-config-change.
- `fieldVersioning` — old records readable after a field is renamed, removed, or retyped.
- `rbac` — allow, deny, default-deny on an unknown permission, role with no permissions.

**Integration — `tests/integration/`**
- Runs against `TEST_DATABASE_URL`, migrated and truncated per test file. Never the sandbox or dev DB.
- CRUD across at least two different entity configs, to prove genericity.
- Webhook: valid signature accepted; tampered body rejected 401; replayed payload deduplicated; GET verification handshake echoes the challenge.
- Public form: valid submit creates a record; undeclared field rejected; over-rate-limit returns 429.
- Import/export: CSV round-trip, malformed row reported not crashed.

**E2E — `tests/e2e/`**
- The core journey named in the plan: create lead → assign → WhatsApp auto-reply → status change → notification.
- Admin config journey: define a new entity in the admin UI → it appears as a list page and a working form.
- Public form journey: submit from an external page → record visible to the assigned owner and to nobody else.
- WhatsApp is stubbed at the Meta API boundary in E2E — no real messages sent from staging.

**Security testing**
- Attempt every route as every role, including no-token and expired-token.
- Injection strings in every input field, including entity/field names in config payloads.
- Tampered and absent `X-Hub-Signature-256`.
- Confirm audit entries exist for each create/update/delete/login performed during the run.

**Load / performance**
- Bulk import of several hundred records: completion time, memory, no request timeout.
- Concurrent webhook traffic: no dropped payloads, no duplicate record creation under concurrency.

## 5.2 Bug-fix workflow during testing

Master Dev Reference Section 12:

1. **Reproduce** — get a reliable repro before changing anything.
2. **Isolate by layer** — frontend → backend → database.
3. **Fix the root cause, not the symptom.**
4. **Add a regression test** for that specific bug.
5. **Log it** in CHANGELOG.md and update the Known Issues section of SESSION_HANDOFF.md.

A fix without a regression test is not finished.

## 5.2b The verification loop (config and backend changes)

Adopted from the VisionNex HQ build (`D:\vision`), where it is standing
practice and caught real bugs that code review alone missed — currency-object
unwrapping in four separate places, row-filter enforcement gaps, and a datetime
timezone crash.

Run it after **any** config or backend change:

1. **Restart the backend.** `config/*.yaml` does not hot-reload. Testing against
   a stale config in memory proves nothing.
2. **`GET /api/diagnostics/run`.** Config integrity, dashboards and views, all
   through the real query path.
3. **Create real test records** via curl or the UI.
4. **Hand-check the numbers.** Do the totals, counts and stage buckets actually
   match what you just entered? This is the step that catches silent breakage,
   because nothing errors — the number is just wrong.
5. **Delete the test records.**

Why it works: an automated test asserts what you thought to assert. Hand-checking
a total against records you just created catches the class of bug where the
system is confidently, quietly wrong.

**Do not let WARNs become wallpaper.** The reference build carried two
uninvestigated diagnostic WARNs for weeks. Once people stop reading them, the
whole self-test is worth nothing.

## 5.3 Pre-launch checklist (per client rollout)

Run independently for **each** client, before that client goes live:

- [ ] All unit + integration tests passing
- [ ] E2E test covering that client's specific vertical template (e.g. the gym lead flow)
- [ ] Security checklist (SECURITY.md 4.4) verified for that deployment
- [ ] Client UAT completed and **signed off in writing** — ties into the SOW/payment-terms discipline already flagged as a gap to fix
- [ ] Backup/restore tested at least once against that client's actual config before go-live
- [ ] SESSION_HANDOFF.md and CHANGELOG.md updated

## Commands

```bash
npm run test:unit          # fast, no database
npm run test:integration   # requires TEST_DATABASE_URL
npm run test:e2e           # requires staging up
npm run test:security      # the 5.1 security suite
npm run test               # unit + integration
```

## Coverage intent

Coverage percentage is not the gate. The gate is: every service in
`backend/src/services/` has unit tests, every route in `backend/src/api/` has
integration tests, and every fixed bug has a regression test.

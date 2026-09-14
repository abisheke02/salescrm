# SESSION_HANDOFF.md

Read this first at the start of every session. Update it at the end of every
session. Sections: current state → in-progress → known issues → next steps →
open questions.

**Last updated:** 2026-09-14 (import/export, UI pass, waiting on a Postgres role)

---

## Current state

**The frontend runs** on http://localhost:3002 (`npm run dev` defaults to 5173;
3002 was chosen because the VisionNex HQ backend holds 3001 on this machine).
Typecheck and production build pass.

**The backend core is real and tested but has never touched a database.** 18 of
40 files are implemented; the rest are still specification stubs.

**THE ONE BLOCKER:** Postgres has no `crm_user` role yet. `.env` is filled in
and waiting. Until someone runs the SQL below, no SQL in this project has ever
executed and the test suite is RED - the integration tests now genuinely try to
connect and fail, which is correct behaviour.

```sql
-- in pgAdmin, as a superuser
CREATE ROLE crm_user LOGIN PASSWORD '<the ADMIN_PASSWORD value in backend/.env>';
CREATE DATABASE visionnex_crm_dev  OWNER crm_user;
CREATE DATABASE visionnex_crm_test OWNER crm_user;
```

Then: `npm run db:check` → `npm run migrate` → `npm test`.

The password itself is only in `backend/.env`, which is gitignored and has
never been committed. Credentials do not go in this file either.

Phase per IMPLEMENTATION_PLAN.md: **Phase 1 substantially built, unverified
against a database.**

### What exists

- `crm/frontend/` — **running app.** Vite 6 + React 18 + TS 5.6. Generic entity
  list (list + kanban), record detail, DynamicForm, admin config viewer,
  reports, public form route, integrations page, form builder + Meta form field
  mapping, website lead-capture API (keys, snippets, test request, delivery
  log), **broadcasts (bulk WhatsApp + email with consent and tier limits)**
- `crm/frontend/src/mocks/` — in-memory API: config resolution incl. `extends`,
  server-side validation, RBAC scope, audit log, sandbox seed data
- `crm/backend/src/` — api/services/models/config/middleware, spec stubs only
- `crm/backend/src/config/entities/` — 4 working YAML entity configs
- `crm/tests/{unit,integration,e2e}/` — layer READMEs, no tests yet
- `crm/docs/` — the four standing reference files

### Backend — real, tested, unverified against SQL

`cd crm/backend && npm test` → **185 unit tests pass**; 34 integration tests
fail on connection because the role does not exist yet.

Implemented: `env.ts`, `config/` (loader + validation), `services/validation.ts`,
`services/transitions.ts`, `services/auth.ts`, `services/crud.ts`,
`services/formulaEngine.ts`, `services/leadRouting.ts`, `services/consent.ts`,
`middleware/rbac.ts`, `api/records.ts`, `api/auth.ts`, `server.ts`,
`db/` (pool, migrate, check, seedDemo, `001_init.sql`).

Scripts: `npm run db:check` (connect + privileges + create databases),
`npm run migrate`, `npm run seed:demo` (the 8/20/4 scenario with generated
passwords printed once), `npm test`.

### Postgres on this machine, for whoever picks this up

- PG 17 data at `C:\Program Files\PostgreSQL\17\data`; PG 18 at `D:\apps\data`.
  Both services run; ports 5432 and 5433 are both listening and which is which
  was never confirmed. `.env` assumes **5433**.
- `ld_user` from `d:\school\backend\.env` does NOT work: that project used a
  Docker Postgres and Docker is no longer installed, so the role does not exist
  on either running server. Do not spend time on it again.
- No `pgpass.conf` and no pgAdmin config; the `postgres` password is not
  recorded anywhere on the machine.

### What does not exist

- **No SQL has ever run.** The integration tests exist (23 of them) but skip
  without `TEST_DATABASE_URL`. Until they run, every query in `crud.ts` and the
  whole of `001_init.sql` is unverified — including the partial unique index and
  the row-filter WHERE clauses. Still the biggest untested surface.
- The dev/test databases have not been created and no migration has been run.
- Still specs: `api/` whatsapp, leadAds, publicForms, leadCapture, integrations,
  broadcasts, workflows, importExport, backup, diagnostics, approvals;
  `services/` workflowEngine, notifications, scheduler, apiKeys,
  fieldVersioning, approvalEngine, leadSourceRegistry.
- `leadRouting` and `consent` are implemented and tested but **not yet wired
  into any route** — nothing calls them.
- The frontend still runs on its mock (`USE_MOCK = true`) — it has not been
  pointed at the real API.
- No Meta app registered, no business verification submitted.
- No CI, no staging, no droplet.

## In progress

Nothing mid-edit. The frontend is at a clean, working checkpoint.

## Known issues

1. **Repo location** — this lives inside `testprojects/salescrm/`, which already
   contains an unrelated *Flask Pipeline Manager* (Flask + SQLite). The CRM is
   isolated in `crm/` to avoid collision, but this should become its own
   repository before the first real commit. `salescrm/` is not currently its own
   git repo; git resolves up to a `D:/` repo owned by SYSTEM.
2. **Deferred-phase ambiguity** — Phase 4 (RBAC) is deferred to v2, but
   server-side permission enforcement is a day-one security control. Resolved in
   IMPLEMENTATION_PLAN.md as: enforcement ships in v1, configurable role
   *hierarchy* is what defers. Worth re-confirming.
3. **Meta verification is a schedule risk** — 1–2 weeks of external wait. If not
   submitted during Phase 1, it becomes the critical path in Phase 2.
4. **`frontend/src/mocks/entityConfigs.ts` is a second copy of the YAML entity
   configs.** It exists so the UI could run before the backend. A second copy
   always drifts — if you edit a YAML file, edit it there too, and delete the
   whole `mocks/` folder once `GET /api/:entity/schema` is live. Flip `USE_MOCK`
   in `services/api.ts` to switch over.
5. **Frontend still has no tests and no linter.** The backend now has 82; the
   frontend has none.
6. **Meta Instant Forms cannot be created from our UI.** The Marketing API does
   not expose form authoring — forms are built in Ads Manager and we import
   them read-only. We own the field mapping only. Do not accept a requirement
   to "build Meta forms in the CRM"; it cannot be done, and the Forms page says
   so plainly.
7. **Two external Meta waits, not one.** Business verification (1–2 weeks) AND
   App Review for `leads_retrieval`. Both are outside our control. Start both
   during Phase 1 or they become the Phase 2 critical path.
8. **Hosted form routing is not per-slug yet.** `/f/:entityKey` renders from the
   entity's `publicForm` config, so several hosted forms for one entity resolve
   to the same public page. Per-slug routing needs the backend.
9. **Three lead-capture paths now exist and must stay consistent.** Hosted form
   (`/f/:slug`), embed, and the website API. All three are untrusted external
   input and must share one validator, one field allowlist
   (`publicForm.writableFields`) and one audit trail. If they drift, a field
   rejected by one will be accepted by another and the difference will be found
   in production.
10. **Broadcast sending is not implemented, only composed.** The UI queues a
    broadcast; no worker sends anything. The send path needs: idempotency per
    (broadcast, record) so a retry cannot double-send — the most damaging bug
    possible here, since a customer receiving the same marketing message five
    times will block the number — plus rate pacing, cross-window resume, and a
    pause that actually stops.
11. **Consent is seeded, not captured.** Opt-in fields exist on `general-lead`
    v3 and public forms may write them, but nothing yet records opt-in from a
    real submission, and no webhook handles an inbound STOP.
12. **Origin allowlists are not authentication.** A publishable key's origin
    check stops other people's *websites* using the key; it does not stop a
    script, because `Origin` is trivially forged outside a browser. What
    actually contains a leaked publishable key is that it is create-only on one
    entity plus the rate limit. Do not let anyone treat the allowlist as
    security on its own.

## Next steps (in order)

1. **Create the databases and run the migration.** Everything below is blocked
   on this, and the SQL has never executed.
2. **Write integration tests** against a real database — the largest untested
   surface. Start with: row filter actually restricts an agent's list *and*
   its total count; jsonb round-trip; illegal transition rejected through HTTP;
   hidden field absent from the JSON response.
3. Point the frontend at the real API (`USE_MOCK = false`) and delete `mocks/`.
4. Decide the final repo home; `git init` there and make the first commit.
4. Build the entity config loader + validator (`backend/src/config/index.ts`) —
   everything in Phase 1 depends on it. The mock's `resolveConfig()` mirrors the
   `extends` behaviour it needs.
5. `models/Record.ts` + first migration (generic record table with JSONB payload).
6. `services/crud.ts` with unit tests, then `api/records.ts` with integration
   tests. The mock server's validation rules are the spec to implement against.
7. Flip `USE_MOCK` to false and delete `frontend/src/mocks/`.
8. Add a linter and a test runner to the frontend — it currently has neither.
9. In parallel, start Meta business verification so the wait overlaps Phase 1.

## Module boundaries — decided 2026-09-09

Clients keep asking for bulk sending ("send this to 1000 contacts"). The answer
on record:

**Same CRM, same contact records, separate module.**
- Pipeline = one person over time. Broadcast = many people at once.
- Not a separate product: two contact databases drift, and unsubscribes that do
  not sync are a legal problem.
- Not the same screen: a broadcast has its own lifecycle (draft → audience →
  template approval → schedule → send → report) that does not fit a record view.

**WhatsApp bulk is constrained in ways email is not**, and the constraints are
Meta's:
- Pre-approved templates only, outside the 24-hour window
- Per-number messaging tier, per rolling 24h
- Opt-in required
- Quality rating falls with blocks/reports and can restrict the number

A client asking to blast 1,000 people from a fresh number **cannot**, on day
one. Set that expectation during the sales conversation, not after they have
promised a campaign.

## Reference build — D:\vision (VisionNex HQ)

A **running** FastAPI + React config-driven engine, same architecture as this
plan. Read it before designing anything new here; several problems this project
has not hit yet are already solved there.

Worth re-reading when you get to:
- `config/active/roles.yaml` — three-layer RBAC actually working
- `backend/app/api/diagnostics.py` — the self-test, and the rule that it must
  reuse the real query path
- `backend/app/services/formula_engine.py` — safe expression evaluation, no eval
- `backend/app/api/records.py`, `services/crud.py` — generic CRUD at scale

Treat it as **read-only reference**, the same way it treats `D:\ChaloCRM4Bala`
and `a separate local copy`. Do not edit it from this project.

Its own state, for context: billing work uncommitted, Render deploy blocked on a
GitHub cross-account issue, two uninvestigated diagnostic WARNs.

## Open questions

- Which repository/remote does this ship to?
- Has Meta business verification been started, and under which business entity?
- Managed Postgres or self-managed on the droplet?
- Which client's vertical config is ready first? That sets rollout order.
- Has App Review for `leads_retrieval` been started, separately from business
  verification?
- Which Facebook Pages and ad accounts will each client connect, and who owns
  them — the client, or us on their behalf? This decides who can revoke access.
- Are the 5 client names cleared for use in any public-facing artifact? Until
  confirmed in writing, treat them as internal-docs-only.

## Conventions for future sessions

- Update this file **and** CHANGELOG.md before ending a session.
- Every fixed bug gets a regression test (TEST_PLAN.md 5.2).
- Never add a real credential to a committed file (SECURITY.md 4.1).
- New lead/record types are added via YAML config, never new code — if a change
  requires new code per entity type, the design has drifted.

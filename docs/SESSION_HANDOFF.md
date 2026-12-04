# SESSION_HANDOFF.md

Read this first at the start of every session. Update it at the end of every
session. Sections: current state → in-progress → known issues → next steps →
open questions.

**Last updated:** 2026-09-15 (reports live and scoped; Reports crash fixed)

---

## Current state

**The whole stack runs end to end:** browser → Vite (3002) → API (4000) →
PostgreSQL (5440). Sign-in is real. The old "Acting as" role switcher is gone:
the role comes from a token the server signs and re-checks on every request.

**Live against the database:** entities, schema, record list/get/create/update/
delete, users, record history, reports, sign-in.

**Still on the in-memory mock** (no backend yet; marked in
`frontend/src/services/api.ts`): forms, broadcasts, integrations, website
capture console, public form submission, CSV import/export, and the
admin page's full audit log.

`cd crm/backend && npm test` → **237 passing across 13 files**: 185 unit tests
and 52 integration tests against real SQL.

Backend: 18 of 40 source files implemented; the rest are specification stubs.

Phase per IMPLEMENTATION_PLAN.md: **Phase 1 core built and verified against a
database. Phase 2–3 backends not started.**

### Accounts in the dev database

| Account | Role | Password |
|---|---|---|
| `admin@example.in` | admin | `ADMIN_PASSWORD` in `backend/.env` |
| `priya@demo.example.in` | manager | generated once by `seed:demo`, not recorded |
| `karthik@demo.example.in` | agent | generated once by `seed:demo`, not recorded |
| `divya@demo.example.in` | agent | generated once by `seed:demo`, not recorded |

Records: Karthik owns 8, Divya 20, 4 unassigned. No credential is written in
this file or anywhere else in the repo.

### Running it

Three processes. None is a Windows service, so **all three stop on reboot**.

```powershell
# 1. database - log OUTSIDE the data directory (see Known issues)
& "C:\Program Files\PostgreSQL\17\bin\pg_ctl.exe" -D "D:\pgdata" -o "-p 5440" -l "D:\pgdata-logs\server.log" start

# 2. API, from crm/backend
npx tsx src/server.ts            # http://localhost:4000

# 3. frontend, from crm/frontend
npx vite --port 3002 --strictPort
```

Port 3002 because the VisionNex HQ backend uses 3001 on this machine. Vite
proxies `/api` to 4000, so the browser stays on one origin.

Scripts in `crm/backend`: `npm run db:check` (connect, check privileges, create
databases), `npm run migrate`, `npm run seed:demo`, `npm test`.

### PostgreSQL on this machine

- **The CRM has its own cluster at `D:\pgdata`, port 5440**, created with
  `initdb` and owned by `crm_user` (superuser of that cluster only). No admin
  rights were needed. Credentials live only in `backend/.env`.
- The system servers on 5432/5433 (PG 17 at `C:\Program Files\PostgreSQL\17\data`,
  PG 18 at `D:\apps\data`) were never modified. Their `postgres` password is not
  recorded anywhere on the machine, and `ld_user` from the school project does
  not exist on either (that project used Docker, since uninstalled). Do not
  spend time there again.

### Repository

- **https://github.com/abisheke02/salescrm**, branch `main`. The repo root is
  `crm/`, not its parent.
- Local git identity is `abisheke02`, and the remote URL embeds that username so
  the right cached credential is used. **Do not use the `abishekelumalai`
  account for this project.**
- **Never commit the parent `salescrm/` folder.** It also contains *the Flask
  Pipeline Manager*, an employer application.

### What does not exist

- Backends for: public forms, lead capture, integrations, broadcasts and their
  send worker, import/export, WhatsApp, Lead Ads, workflows, diagnostics,
  backup, approvals, notifications, scheduler, API keys, field versioning.
- `consent` is implemented and tested but only broadcasts read it; nothing
  writes opt-in at capture yet. (`leadRouting` IS wired: public forms and the
  website API both route through `crud.createFromPublic` → `routeLead`.)
- Password reset or user management. A lost password cannot be recovered or
  reset from the product today.
- Frontend tests and linting.
- Meta app, business verification, App Review. No CI, staging or droplet.

## In progress

Nothing mid-edit.

**Website / ads / HQ connection (2026-12-04): built, not yet configured.** See
`docs/CONNECT_PLAN.md` §5. To switch it on: Website API keys (secret: Enquiry with
signing, Job Application) into the website's `server/.env` (`CRM_*`); an HQ
integration with "Sync deals" → `HQ_DEALS_URL` / `HQ_API_KEY` here; Google lead form
webhook → `/api/capture/v1/google-leads`; Meta needs the four `META_*` settings and
App Review. Check it all on Settings → Connections.

Integration tests share one database: two sessions running vitest at once wipe each
other's data. Use a separate `TEST_DATABASE_URL` for a parallel run.

## Known issues

1. **Deferred-phase ambiguity** — Phase 4 (RBAC) is deferred to v2, but
   server-side permission enforcement is a day-one security control. Resolved in
   IMPLEMENTATION_PLAN.md as: enforcement ships in v1, the configurable role
   *hierarchy* is what defers. Worth re-confirming.
2. **The mock is a second copy of configs and behaviour.** `frontend/src/mocks/`
   duplicates entity configs, provider manifests and broadcast data. It already
   hid one real bug (vertical entities inheriting the wrong `status` options).
   Delete each part as its backend goes live.
3. **Frontend has no tests and no linter.** The CSV parser, import dialog, login
   flow and theme logic are untested.
4. **The session token is in `localStorage`.** It survives a refresh, but any
   script on the origin can read it. An httpOnly cookie is safer and needs CSRF
   protection to be worth it. Decide before production.
5. **Keep the Postgres log outside the data directory.** The first restart after
   a reboot logged "could not open server.log: sharing violation": crash
   recovery syncs every file in the data directory and tripped over its own open
   log. It recovered, but use `D:\pgdata-logs`.
6. **Meta Instant Forms cannot be created from our UI.** The Marketing API does
   not expose form authoring. We import them read-only and own the field mapping.
7. **Two external Meta waits, not one.** Business verification (1–2 weeks) and
   App Review for `leads_retrieval`. Start both before Phase 2 work begins.
8. **Hosted form routing is not per-slug yet.** `/f/:entityKey` renders from the
   entity's `publicForm` config, so several hosted forms for one entity resolve
   to the same public page.
9. **Three lead-capture paths must stay consistent.** Hosted form, embed and the
   website API are all untrusted input and must share one validator, one field
   allowlist and one audit trail.
10. **Broadcast sending is composed, not implemented.** The send path needs
    idempotency per (broadcast, record) so a retry cannot double-send, plus rate
    pacing, cross-window resume, and a pause that actually stops.
11. **Consent is seeded, not captured.** Nothing records opt-in from a real
    submission yet, and no webhook handles an inbound STOP.
12. **Origin allowlists are not authentication.** A publishable key is contained
    by being create-only on one entity plus the rate limit, not by the origin
    check, since `Origin` is trivially forged outside a browser.

## Parity with a reviewed CRM — 2026-12-03

Goal: everything the reviewed CRM (internal review, kept outside this repo) does, as config-driven
engine features, so this CRM serves Visionnex's own sales and sells to other
businesses.

**Done (phase 1):** accounts, contacts, invoices; lookups with scope checks and
names; related lists; notes log with auto-status; convert; Closed Won → order hook;
Visionnex dropdowns; users instead of free-text names; edit checks only changed
fields; date-off-by-one fix. Tests in `tests/integration/relations.test.ts`.

**Done (one intake form):** the vertical lead lists are hidden (`hiddenEntities`);
Enquiries ask Product / Service, then which one (`optionsBy` linked dropdown);
`filterable` dropdowns filter lists and feed `/reports/breakdown`, shown in Reports
as ranked share bars plus a Product vs Service split bar (`features/reports/Breakdown.tsx`).
The product and service names live in `general-lead.yaml`, `opportunity.yaml` and
`order.yaml` - keep the three in step. Tests in `tests/integration/offerings.test.ts`.

**Phase 2, not started:**
1. Reports: orders, calls/meetings/emails by person and month, inside-sales
   performance, custom report builder, pipeline by owner.
2. Payments Due page (unpaid invoices past due, per chaser) on the invoice entity.
3. Data to fix (invalid phone, missing city) and duplicate checks for accounts
   and open deals.
4. Help Center and guided first steps.
5. Sub service filtered by service line (`optionsBy` now exists; needs the lists).
6. Document upload on records.

## Intake plan — 2026-12-03

`docs/INTAKE_PLAN.md`. **Phase A done** (requiredWhen, follow-up/lost reason/
referred-by rules, channel list, board prompt). Next: phase B (manual + import
through the shared check, consent written at capture, repeat-enquiry entry).

## Next steps (in order)

1. **Public forms + lead capture backends.** Highest value, no blockers, and
   they finally wire in `leadRouting` and `consent`.
2. **Move import/export to the backend.** The mock already defines the
   behaviour precisely, so it is a port rather than a design.
3. **User management and password reset.** An admin can currently create no
   users and reset no passwords.
4. **Frontend test runner and linter.**
5. **Start Meta business verification and App Review** — calendar time, not
   engineering time.
6. **Decide token storage** (localStorage vs httpOnly cookie) before any
   deployment.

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
plan. A copy also exists in a local research folder.
Read it before designing anything new here; several problems this project has
not hit yet are already solved there.

Worth re-reading when you get to:
- `config/active/roles.yaml` — three-layer RBAC actually working
- `backend/app/api/diagnostics.py` — the self-test, and the rule that it must
  reuse the real query path
- `backend/app/services/formula_engine.py` — safe expression evaluation, no eval
- `backend/app/api/records.py`, `services/crud.py` — generic CRUD at scale

Treat it as **read-only reference**, the same way it treats `D:\ChaloCRM4Bala`
and a separate local copy. Do not edit it from this project.

## Open questions

- Has Meta business verification been started, and under which business entity?
- Has App Review for `leads_retrieval` been started, separately?
- Managed Postgres or self-managed on the droplet?
- Which client's vertical config is ready first? That sets rollout order.
- Which Facebook Pages and ad accounts will each client connect, and who owns
  them — the client, or us on their behalf? This decides who can revoke access.
- Are the 5 client names cleared for use in any public-facing artifact? Until
  confirmed in writing, treat them as internal-docs-only.

## Conventions for future sessions

- Update this file **and** CHANGELOG.md before ending a session.
- Every fixed bug gets a regression test (TEST_PLAN.md 5.2).
- Never add a real credential to a committed file (SECURITY.md 4.1). Scan the
  staged diff before every commit.
- New lead/record types are added via YAML config, never new code — if a change
  requires new code per entity type, the design has drifted.

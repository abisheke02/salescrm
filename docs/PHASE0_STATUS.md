# Phase 0 status: what exists, what is mock, what is new

**Date:** 2026-10-23 · **Basis:** reading `crm/` source, `docs/SESSION_HANDOFF.md`, and running `npm test`.
Companion to `VisionNex_CRM_Merged_Master_Plan.md` (Section 7, Phase 0).

## Test run

`cd crm/backend && npm test`

| Result | Count | Note |
|---|---|---|
| Unit tests passing | **185** | 8 files |
| Integration tests passing | **52** | 5 files, need PostgreSQL on port **5440** |

The first run failed because Postgres had stopped after a reboot (the handoff notes none of the dev processes are
services). After starting it (`pg_ctl -D D:\pgdata -o "-p 5440" -l D:\pgdata-logs\server.log start`), the re-run
gave **13 files, 237 tests, all passing** (185 unit + 52 integration, about 67 s).

## Backend (`backend/src`)

Line counts show which files are real. Specification stubs are 20-60 lines.

| Area | Status | Evidence |
|---|---|---|
| Records CRUD, history, reports | **Exists** (live on DB) | `api/records.ts` 197, `services/crud.ts` 442, integration tests |
| Auth / sign-in / token | **Exists** | `api/auth.ts`, `services/auth.ts`, `auth.test.ts` |
| RBAC | **Exists** (server-side) | `middleware/rbac.ts` 246, `rbac.test.ts` |
| Config loader, validation, transitions, formula engine | **Exists** | `config/index.ts`, `validation.ts`, `transitions.ts`, `formulaEngine.ts` 496 + tests |
| Lead routing | **Used** (2026-10-28) | round-robin on public form submissions, pointer in `routing_state` |
| Consent | **Exists but unused** | implemented and tested; called by nothing yet |
| DB layer, migrations, seed | **Exists** | `db/*`, `001_init.sql`, `seedDemo.ts` |
| Public forms | **Exists** (2026-10-28) | `/api/public/forms/:entity`, rate limit, honeypot, 12 integration tests |
| Website lead capture (API keys) | **Stub** | `leadCapture.ts` 78 |
| Broadcasts + send worker | **Stub** | `broadcasts.ts` 74 |
| Integrations, WhatsApp, Lead Ads | **Stub** | `integrations.ts` 40, `whatsapp/*` 35/41 |
| Workflows, approvals, field versioning | **Stub** | 21-30 lines each. Engines are config-only (`workflows.yaml`) |
| Scheduler, notifications | **Stub** | 23-26 lines |
| Import/export, backup, adminConfig | **Stub** | 24-27 lines |
| API keys | **Partial** | `services/apiKeys.ts` 53; check against `leadCapture` |
| Password reset / user management | **Does not exist** | per handoff |

The handoff counts "18 of 40 backend files implemented". My count of files over ~100 lines is similar.

## Frontend (`frontend/src`)

`services/api.ts` has `USE_MOCK = true`, and every non-live call goes through `mocks/server.ts`.

| Screen / feature | Status |
|---|---|
| Login, session | **Live** |
| Generic entity list (table/kanban via `views.yaml`), record detail, DynamicForm | **Live** |
| Reports | **Live**, scoped (fixed 2026-09-15) |
| Public form page (`/f/:entity`) | **Live** (2026-10-28) |
| Forms console (admin) | **Mock** |
| Broadcasts | **Mock** |
| Integrations (WhatsApp, Lead Ads) | **Mock** |
| Website capture console | **Mock** |
| CSV import / export | **Mock** (client-side parser, no backend) |
| Admin full audit log | **Mock** |
| Frontend tests / linter | **None** |

## Entities in `backend/src/config/entities`

`general-lead`, `gym-lead`, `real-estate-lead`, `restaurant-lead`, `campaign`.
The plan's "4 lead types" matches the four `*-lead` files; `campaign` is separate.
`_disabled_entities/` is empty (README only).

## Plan screens vs. reality

| Master-plan screen | Status |
|---|---|
| Leads, Pipeline (Kanban) | **Exists** via generic list + `views.yaml`. Per-entity, not cross-type |
| Reports | **Exists** |
| Dashboard | **New** |
| Accounts, Orders | **New** |
| Follow-ups ("Today") | **New** (`next_follow_up` field exists, no screen) |
| Billing, Target vs Achieved | **New** |
| Calendar | **New** |
| Campaigns, Forms, Broadcasts, WhatsApp Inbox | **Mock** (Inbox: not present) |
| Settings: Integrations | **Mock** · Workflows/Approvals: **config only, no engine** · Users and roles: **no UI** · Data: **mock** · Audit log: **mock** · Fields and picklists: **YAML only** |
| `navigation.yaml` | **New** (Phase 1) |

## Repo state

| | Remote | Local vs remote |
|---|---|---|
| `crm/` | `github.com/abisheke02/salescrm` | in sync, but **9 uncommitted files** (CHANGELOG, records.ts, crud.ts, SESSION_HANDOFF, index.html, reports/index.tsx, mocks/server.ts, services/api.ts, new `reports.test.ts`) |
| Flask app (parent) | `github.com/visionnextech/sales` | in sync with `origin/main`; only README.md modified (uncommitted) |

## Things to decide before Phase 1

1. **Commit or stash the 9 uncommitted `crm/` files** so Phase 1 starts clean.
2. **Reconcile the README.** `crm/README.md` still says "Status: scaffold only. No executable code yet", which is wrong. The master plan already notes this.
3. **Flask code is an employer application** (handoff: "the Flask Pipeline Manager, an employer application. Never commit the parent folder."). Porting its *ideas* (dashboard KPIs, stage probability weighting) is one thing; copying its *code* into a VisionNex product needs the employer's permission. Confirm before Phase 2.
4. **Two GitHub identities:** `crm/` uses `abisheke02`, the Flask repo uses `visionnextech`/`abishekelumalai`. The handoff says not to mix them.

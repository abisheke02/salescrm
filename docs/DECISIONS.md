# VisionNex CRM: Decisions

Format: **Question** / **Answer** / **Why** / **Date**. New decisions go at the top.

---

## Phase 0 result

**Question:** What in the CRM code is real, and what is mock or only a stub?

**Answer:** The records engine, sign-in, role checks, reports, dashboard, follow-ups, sidebar and public lead forms are real and tested against PostgreSQL. Forms console, broadcasts, integrations, the website-capture console, CSV import/export and the admin audit log are still mock data in the browser. 21 backend files are stubs that hold only a plan in comments. There is no automated test for any frontend code.

**Why this matters:** A screen that looks finished but runs on mock data will lose data on refresh and show other people's numbers. This table is the list of what must still be built before a client can use each screen.

**Date:** 2026-10-28

**How this was checked:** by reading every file under `backend/src`, `frontend/src` and `tests`, matching each frontend call in `frontend/src/services/api.ts` to either a real `request(...)` or `mockServer`, and running `npm test` in `backend` (271 passed). I have **not** opened the screens in a browser, so "real" means the code path is wired to the backend and tested, not that the layout has been checked by eye.

Words used in the **Status** column:
- **Real**: runs against the backend and database.
- **Mock**: runs on the in-browser fake (`frontend/src/mocks/`), data is lost on refresh.
- **Stub**: a file that only holds a plan in comments (`TODO` or `export {}`), no working code.
- **Partial**: some of it is real, some is not (said in Notes).

### 1. Screens and frontend routes

| Item | Status | Evidence | Notes |
|---|---|---|---|
| `/login` | Real | `pages/LoginPage/index.tsx` calls `POST /auth/login`; `RequireAuth.tsx` | No password reset, no user creation screen |
| `/dashboard` | Real | `features/dashboard`; `GET /api/dashboard`; `tests/integration/dashboard.test.ts` | Counts are in the signed-in user's own row scope |
| `/followups` | Real | `features/followups`; `GET /api/followups`; `dashboard.test.ts` (follow-ups block) | Reschedule uses the normal record update |
| `/:entityKey` (list, table and kanban) | Real | `pages/EntityListPage`; `components/views`; `config/views.yaml`; `crud.test.ts` | One page for every lead type. Cross-type "Leads" screen does not exist |
| `/:entityKey/:id` (record detail, edit, history) | Real | `pages/RecordDetailPage`; `GET /:entity/:id/history` | History per record is real |
| Record form (`DynamicForm`) | Real | `components/DynamicForm`; same validator rules as the server | Browser rules are for convenience only |
| `/reports` | Real | `features/reports`; `/:entity/reports/pipeline` and `/sources`; `reports.test.ts` | Only pipeline-by-stage and leads-by-source exist |
| `/f/:entityKey` (public lead form) | Real | `features/publicForms`; `api/publicForms.ts`; `publicForms.test.ts` (12 tests) | Switched from mock to real on 2026-10-28 |
| Sidebar | Real | `App.tsx`; `config/navigation.yaml`; `GET /api/navigation`; `navigation.test.ts` | Role-based and read from config. Billing and Help groups not built |
| `/forms` (form builder console) | Mock | `features/forms`; every `api.*Form*` call goes to `mockServer` | The real public form uses entity config, not this console |
| `/broadcasts` | Mock | `features/broadcasts`; `mocks/broadcasts.ts`; `api.ts` broadcast calls | Nothing is sent. Consent rules exist in `services/consent.ts` but nothing calls them |
| `/integrations` | Mock | `features/integrations`; `mocks/integrations.ts` | WhatsApp and Meta Lead Ads connections are fake |
| `/integrations/website` (website capture, API keys) | Real (2026-10-28) | `features/websiteApi`; `api/captureAdmin.ts`; `leadCapture.test.ts` (21) | Admin only. Create and revoke keys, send a test lead, read the delivery log |
| CSV import / export (inside list page) | Real (2026-10-29) | `features/importExport`; `services/importExport.ts`; `importExport.test.ts` (17) | Parsed in the browser, re-validated by the server. 1000 rows per import. XLSX is not supported |
| Calendar view (inside list pages) | Real (2026-10-29) | `components/views/CalendarView.tsx`; `crud.list` date range; `opportunities.test.ts`, `configLoader.test.ts` | Month grid on Appointments, Opportunities, Orders and lead types. No week or day view, no drag to reschedule |
| Opportunity, Order | Real (2026-10-29) | `config/entities/opportunity.yaml`, `order.yaml`; `opportunities.test.ts` | Mirror the Flask Pipeline and Orders screens. Generic list, board and form |
| `/admin` | Partial | `pages/admin/index.tsx` | Entity and permission view is real (`listEntities`). The audit log list is mock (`api.listAudit()` with no record id falls to `mockServer`) |
| Users screen (`/user-management`) | Real (2026-10-28) | `features/userManagement`; `api/users.ts`; `userManagement.test.ts` (13) | Admin only. Add, change role, deactivate, reset password |
| Appointments, Staff, Departments | Real (2026-10-28) | `config/entities/appointment.yaml`, `staff.yaml`, `department.yaml`; `scheduling.test.ts` | Generic list, board and form. No calendar view yet; staff department is free text |
| Accounts, Orders, Calendar, Billing, Targets, WhatsApp Inbox, Help | Missing | no file, no entity config | Planned in the master plan, none started |

### 2. Backend routes

| Item | Status | Evidence | Notes |
|---|---|---|---|
| `GET /health` | Real | `server.ts` | Lists loaded entities |
| `POST /api/auth/login`, `GET /api/auth/me` | Real | `api/auth.ts`; `unit/auth.test.ts` (18) | Token storage choice (localStorage or cookie) still undecided |
| `GET /api/entities`, `/:entity/schema` | Real | `api/records.ts`; `middleware/rbac.ts` | Hidden fields removed per role |
| `GET /api/navigation` | Real | `api/records.ts`; `services/navigation.ts` | Added 2026-10-23 |
| `GET /api/dashboard`, `GET /api/followups` | Real | `api/records.ts`; `crud.ts` | Added 2026-10-23 and 2026-10-27 |
| `GET /api/users` | Real | `api/records.ts` | id, name, role, active only |
| Records `GET/POST/PATCH/DELETE /:entity[/:id]` | Real | `api/records.ts` -> `services/crud.ts`; `crud.test.ts` (23), `multiUser.test.ts` (11) | Soft delete, audit rows, stage-change rules enforced |
| `GET /:entity/:id/history` | Real | `api/records.ts` | |
| `GET /:entity/reports/pipeline`, `/sources` | Real | `api/records.ts`; `reports.test.ts` (8) | |
| `GET/POST /api/public/forms/:entity` | Real | `api/publicForms.ts`; `services/crud.ts createFromPublic` | No auth by design. Rate limit is in memory (one server only) |
| `POST /api/capture/v1/leads` (website capture with API keys) | Real (2026-10-28) | `api/leadCapture.ts`, `services/apiKeys.ts`, `services/leadCapture.ts`; `leadCapture.test.ts`, `unit/apiKeys.test.ts` (19) | Origin allowlist, per-key limit, optional HMAC signature, idempotency, delivery log. Limits and replay memory are per process |
| `/api/admin/capture/*` (keys, test, deliveries) | Real (2026-10-28) | `api/captureAdmin.ts` | Admin only |
| `GET /:entity/export`, `/:entity/import/*` | Real (2026-10-29) | `api/records.ts` -> `services/importExport.ts` | Template, fields, plan, commit, export |
| `broadcasts.ts`, `integrations.ts`, `whatsapp/index.ts`, `whatsapp/leadAds.ts` | Stub | each file is comments only; none mounted in `server.ts` | |
| `api/workflows.ts`, `approvals.ts`, `adminConfig.ts`, `backup.ts` | Stub | comments only; not mounted | |
| `api/diagnostics.ts` (self-test endpoint) | Stub | comments only; not mounted | Described as very useful in the file header; not built |
| User create/edit, deactivate, password reset | Real (2026-10-28) | `api/users.ts`, `services/users.ts` | Session check now re-reads the user each request |

### 3. Backend services, data and config

| Item | Status | Evidence | Notes |
|---|---|---|---|
| Records engine (`services/crud.ts`, 660 lines) | Real | `crud.test.ts` | One table `records`, JSONB for per-type fields |
| Role checks (`middleware/rbac.ts`) | Real | `unit/rbac.test.ts` (24) | Three layers: entity, row, field. Default deny |
| Validation, stage transitions, formulas | Real | `validation.ts`, `transitions.ts`, `formulaEngine.ts`; 26 + 17 + 36 unit tests | |
| Config loader and checks | Real | `config/index.ts`; `configLoader.test.ts` (11) | A bad config stops the server at boot |
| Lead routing | Real, used | `leadRouting.ts` (24 unit tests) + `routingStore.ts` | Used by public forms only. Round-robin over active agents |
| Consent rules | Real, unused | `services/consent.ts`; `consent.test.ts` (29) | No caller yet. Needed by broadcasts and WhatsApp |
| Rate limiter | Real | `middleware/rateLimit.ts`; 6 unit tests | In-process counters; needs a shared store for a second server |
| Migrations | Real | `db/migrations/001_init.sql`, `002_routing_state.sql`; `migrate.test.ts` | |
| Demo data and first admin | Real | `db/seedDemo.ts`; `server.ts seedFirstAdmin`; `seedAdmin.test.ts` | Random password printed once |
| `workflowEngine.ts`, `approvalEngine.ts`, `fieldVersioning.ts`, `notifications.ts`, `scheduler.ts`, `leadSourceRegistry.ts` | Stub | each ends in `TODO(Phase n)` | Workflows, approvals and field versioning exist only as YAML (`workflows.yaml`) with no engine |
| `models/Record.ts`, `FormDefinition.ts`, `Integration.ts` | Stub | `TODO` | Not needed yet; `crud.ts` does the work |
| Entity configs | Real | `config/entities/`: `general-lead`, `gym-lead`, `real-estate-lead`, `restaurant-lead`, `campaign` | `campaign` has no public form |
| `config/integrations/*.yaml` (Meta WhatsApp, Lead Ads, website API) | Config only | 3 files | Described, but nothing reads them yet |
| Frontend mock layer | Mock | `mocks/server.ts` (1,680 lines), `seed.ts`, `entityConfigs.ts`, `integrations.ts`, `broadcasts.ts` | `USE_MOCK = true` in `api.ts`; still serves every mock row above |

### 4. Tests

Last full run, 2026-10-28: **271 passed, 0 failed** (`cd backend && npm test`, about 80 seconds).

| Item | Status | Evidence | Notes |
|---|---|---|---|
| Backend unit tests | Real | 10 files, 201 tests in `backend/tests/unit/` | No database needed |
| Backend integration tests | Real | 7 files, 70 tests in `backend/tests/integration/` | Need PostgreSQL on port 5440 (`TEST_DATABASE_URL`). They skip silently without it, so a green run with no database proves little |
| Frontend tests | Missing | no test runner in `frontend/package.json` | Only `tsc --noEmit` |
| Linter | Missing | no lint script in either package | |
| End-to-end tests | Missing | `tests/e2e/README.md` is only a plan | `tests/unit` and `tests/integration` at the repo root are also README-only; the real tests live in `backend/tests/` |
| Browser check of the new screens | Not done | n/a | Dashboard, Follow-ups, sidebar and public form were tested through the API only |

### 5. Things found that look wrong

1. `frontend/src/App.tsx` header still says there is a "role switcher (demo only)". There is none now; real sign-in replaced it. Stale comment.
2. `frontend/src/services/api.ts` header says the backend "does not exist yet" and to flip `USE_MOCK` later. Half of it is now live. Stale comment.
3. Older docs (`PHASE0_STATUS.md`, `SESSION_HANDOFF.md`) mention 237 tests; the count is now 375 (24 files, 2026-10-29).
4. The admin "audit log" page looks real but is mock data. A client could believe it shows true history.
5. Integration tests pass by skipping when no database is set. Read "all passing" with that in mind.
6. The `abisheke02/salescrm` repository is public. No keys or client names were found in it (checked 2026-10-26).

### 6. What this means for the next step

Real and safe to build on: records, sign-in, roles, reports, dashboard, follow-ups, sidebar, public forms.
Needs a backend before it is more than a picture: forms console, broadcasts, integrations (WhatsApp and Meta), admin audit log.
Not started: Accounts, Orders, Calendar, Billing, Targets, user management, WhatsApp.

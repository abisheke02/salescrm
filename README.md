# VisionNex CRM

Standalone CRM / lead-management SaaS. Separate product from FitNex and PlotNex.
Targets the Indian SMB verticals VisionNex already serves: fitness, food and
restaurant, events, retail/fashion, real estate services.

> **Status: backend core and generic UI working.** Records CRUD, auth, RBAC
> and reports run against Postgres (375 tests passing). Public forms, user
> management, scheduling and website lead capture are real. Broadcasts,
> WhatsApp and import/export are still stubs or frontend mocks.
> See [docs/PHASE0_STATUS.md](docs/PHASE0_STATUS.md) and
> [docs/SESSION_HANDOFF.md](docs/SESSION_HANDOFF.md) for exactly where things
> stand.

## What makes it different

- **Native WhatsApp automation** on the Meta Cloud API directly — not resold
  through AiSensy or Interakt.
- **Config-driven entities.** A new lead type is a YAML file, not new code.
- **RBAC from day one** — a documented competitor weakness (Kylas).
- **Vertical templates** for gym, restaurant, real estate and events.

## Read these first

| Doc | What it is |
|---|---|
| [docs/SESSION_HANDOFF.md](docs/SESSION_HANDOFF.md) | Current state, known issues, next steps. **Start here every session** |
| [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md) | Phases, scope cut, stack decisions |
| [docs/SECURITY.md](docs/SECURITY.md) | Standing security reference. Non-optional |
| [docs/TEST_PLAN.md](docs/TEST_PLAN.md) | Test layers, bug workflow, pre-launch checklist |
| [CHANGELOG.md](CHANGELOG.md) | Dated log of what shipped |

## Structure

```
crm/
├── frontend/src/
│   ├── components/DynamicForm/   renders forms from entity config
│   ├── components/views/         generic list/kanban/detail
│   ├── pages/EntityListPage/     ONE generic page for any entity
│   ├── pages/RecordDetailPage/
│   ├── pages/admin/              config UI: entities, roles, workflows
│   ├── features/publicForms/     external lead-capture forms
│   ├── features/reports/
│   ├── services/                 API client layer
│   └── types/
├── backend/src/
│   ├── api/                      records, whatsapp/, workflows, approvals,
│   │                             publicForms, importExport, backup, adminConfig
│   ├── services/                 crud, leadRouting, workflowEngine,
│   │                             approvalEngine, fieldVersioning,
│   │                             notifications, scheduler
│   ├── models/Record.ts          generic — entity type from config
│   ├── config/entities/*.yaml    gym, restaurant, real-estate, general
│   └── middleware/rbac.ts        role permissions, config-driven
├── tests/{unit,integration,e2e}/
└── docs/
```

Every `.ts`/`.tsx` file currently holds a specification comment describing what
belongs in it, its security requirements, its phase and its tests.

## The core design rule

**A new lead type is added via config, not code.**

Adding a vertical means dropping a YAML file into
`backend/src/config/entities/`. It must not require a new table, a new route, a
new page component, or a migration. If a change requires code per entity type,
the design has drifted — fix the design, not the symptom.

## Database

**PostgreSQL only — not SQLite.** The product depends on Postgres JSONB to store
per-entity config and payloads alongside relational integrity for real client
data from day one.

## Getting started

Nothing to run yet. In order:

1. Decide the final repo home and `git init` there (see Known Issues in the
   handoff — this currently sits inside an unrelated project folder).
2. Initialize the toolchain for `frontend/` and `backend/`.
3. `cp .env.example .env` and fill in local values. **Never commit `.env`.**
4. Provision local Postgres; create the dev and sandbox databases.
5. Build the entity config loader (`backend/src/config/index.ts`) first —
   everything in Phase 1 depends on it.

## Security in one line

Real credentials never get committed, real client data never touches a dev or
sandbox environment, and every route checks permission server-side. The full set
is in [docs/SECURITY.md](docs/SECURITY.md) and is verified before every
production deploy.

## Note on client names

Client names appear in internal planning docs only. They must not go into any
public-facing artifact — site, marketing, public README — without written
confirmation from each client.

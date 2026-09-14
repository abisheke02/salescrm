# IMPLEMENTATION_PLAN.md

Living version of Section 3 of the End-to-End Plan. Update the **Status** column
as phases complete; this file — not the PDF — is the current truth.

## Scope

Standalone CRM / lead-management SaaS, separate from FitNex and PlotNex.
Target: Indian SMB verticals VisionNex already serves (fitness, food/restaurant,
events, retail/fashion, real estate services).

| Core capability | Approach |
|---|---|
| Native WhatsApp automation | Built directly on Meta Cloud API — **not** resold via AiSensy/Interakt |
| Multi-source lead capture | Social, web forms, manual entry — config-driven, not hardcoded per source |
| Bulk email | Standard from v1 |
| Lead scoring + routing | Rule-based v1 (round-robin / priority); AI scoring later |
| Role-based access control | Built in from day one — avoids the documented Kylas weakness |
| Vertical templates | Pre-built field/pipeline sets for gym, restaurant, real estate, events |

## Phases

| Phase | What | Effort | Status |
|---|---|---|---|
| 1 | Core config-driven entity engine + generic CRUD | 10–15 focused days | Not started |
| 2 | WhatsApp integration (Meta Cloud API) | 5–7 focused days **+ 1–2 weeks Meta verification wait** | Not started |
| 3 | Public lead forms + manual entry + bulk email | 5–7 focused days | Not started |
| 4 | Role-based access + lead routing/scoring | 4–6 focused days | Deferred to v2 |
| 5 | Vertical templates (gym, restaurant, real estate, events) | 5–8 focused days | Deferred to v2 |
| 6 | Rollout to existing 5 clients (config, testing, training) | 3–5 focused days | Not started |

### v1 scope cut (the decision on record)

Build **Phases 1–3 only** and launch to the 5 existing clients. Defer role
hierarchy (Phase 4) and vertical templates (Phase 5) to v2 based on real usage
feedback. This turns a 7–11 month full-scope timeline into a realistic **2–3
month v1**, matching what the schedule can support alongside Moneylix migration,
JARVIS, EnterpriseIQ and client work.

> Caveat worth tracking: Phase 4 is deferred, but RBAC *enforcement* is a
> day-one security control (SECURITY.md 4.4). What v2 defers is the configurable
> role **hierarchy** — not server-side permission checks, which ship in v1.

### Phase 2 scheduling note

Meta business verification is a 1–2 week external wait that does not consume
focused days. Start the verification submission during Phase 1 so it runs in
parallel and does not become the critical path.

## Phase detail

### Phase 1 — Core config-driven entity engine
- Postgres schema: `records` table, entity type from config, JSONB payload column.
- YAML entity configs loaded and validated at boot (`backend/src/config/entities/`).
- Generic CRUD API over any configured entity (`api/records.ts` → `services/crud.ts`).
- `DynamicForm` renders a form from an entity config; generic list/kanban/detail views.
- Field versioning so a config change does not orphan existing record data.
- **Exit criteria:** add a brand-new lead type by dropping in a YAML file and
  restarting — no code change, no migration, no frontend edit.

### Phase 2 — WhatsApp (Meta Cloud API)
- Webhook GET verification handshake + POST receipt.
- `X-Hub-Signature-256` verification on every inbound payload; reject unverified.
- Rate limiting on the webhook route.
- Outbound: template messages, session messages, delivery-status callbacks.
- **Exit criteria:** inbound message creates/updates a record and fires an
  auto-reply; a tampered payload is rejected with 401 and logged.

### Phase 3 — Public forms + manual entry + bulk email
- Public form renderer driven by the same entity config, no auth.
- Rate limiting + spam controls on submission.
- Bulk email send with batching, unsubscribe handling, bounce capture.
- CSV/Excel import/export.
- **Exit criteria:** a public submission creates a record end-to-end and a bulk
  send of a few hundred addresses completes without blocking the API.

### Phase 6 — Rollout
One client at a time, in order of whoever's config is ready first — never
simultaneously. Each client passes the full pre-launch checklist (TEST_PLAN.md
5.3) before the next begins, so one client's config problem cannot contaminate
another's.

## Stack decisions

| Area | Decision |
|---|---|
| Database | **PostgreSQL only — not SQLite.** JSONB stores per-entity config alongside relational integrity |
| Hosting | DigitalOcean droplet, Bangalore region |
| Object storage | Cloudflare R2 (free tier at current scale) |
| Transport | HTTPS/TLS everywhere, no plain HTTP in production |
| Monitoring | Basic uptime monitoring on webhook + public form endpoints |

## Open questions

- Meta business verification: submitted? under which business entity?
- Which client's vertical config is ready first (sets rollout order)?
- Managed Postgres vs self-managed on the same droplet — cost vs backup burden.
- Client names must not appear in any public-facing artifact (site, README,
  marketing) without written confirmation from each client. Internal docs only.

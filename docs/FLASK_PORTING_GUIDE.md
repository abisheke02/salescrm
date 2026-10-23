# Porting guide: Flask Pipeline Manager → VisionNex CRM (TypeScript)

**Date:** 2026-10-23 · Covers master-plan Phase 2 (Dashboard, Pipeline, Accounts, Orders).

> **Read first:** the Flask app belongs to the employer. This guide records *behaviour and ideas* to
> re-implement from scratch in the config-driven engine. It does not recommend copying code. Get the employer's
> written OK before reusing anything beyond general product concepts.

Rule that governs every item: **a new lead type or vertical is config only** (no new table, route, page or migration).

## 1. Stage probability and weighted value

| Flask | Behaviour |
|---|---|
| `Pipeline.stage_probability` (%), `weighted_value = value × prob/100` | Each sales stage has a default probability (from the `Sales Stage` picklist via `stage_prob_map()`). Changing stage resets the probability and recomputes weighted value. |
| `POST /api/records/<id>/stage` | Validates the new stage against the picklist, checks edit permission, updates probability + weighted value, writes an audit entry, returns the new numbers. |

**In the CRM:**
- Add `probability` per stage in the entity YAML (alongside the status options), not in a table.
- `formulaEngine.ts` (496 lines, tested) is the natural home for `weighted = value * probability / 100`.
- The Kanban drag should call the existing record update (`services/crud.ts` + `transitions.ts`), not a new endpoint. `transitions.ts` already validates stage changes.
- Keep: permission check, audit entry, return recomputed values.

## 2. Dashboard KPIs

| Flask (`helpers.dashboard_stats`, `monthly_trend`, `dashboard.py`) | Output |
|---|---|
| Open / weighted / closed-won pipeline, win rate | KPI cards |
| Grouped counts and sums by stage, service line, owner | 3 charts |
| 12-month trend | line chart |
| Top 6 open deals by value | table |
| Expected revenue by revenue type within a closure-date range | weighted vs unweighted |
| Per-widget visibility (`DashboardWidget`) | admin-configurable |
| All of it filterable, and **scoped to what the user may see** (`scope_pipeline`) | owner/team scoping |

**In the CRM:**
- New endpoint `GET /api/dashboard?entity=&from=&to=&owner=` running grouped SQL over the JSONB `Record` (`SUM((data->>'value')::numeric)` etc.). Reuse the scoping that `reports` already applies (the Reports fix on 2026-09-15 solved the same problem).
- Define KPI cards and charts in `views.yaml` or a new `dashboard.yaml` (entity, metric, groupBy, filter), so a vertical gets its own dashboard by config.
- Win rate = won / (won + lost); define "won" and "lost" statuses per entity in YAML instead of hard-coding `"Closed Won"`.
- Frontend: Chart.js there; use whatever chart lib the CRM frontend already has, or add one recharts-style dependency deliberately.

## 3. Views: Kanban, Calendar, client roll-ups

| Flask | CRM equivalent |
|---|---|
| Kanban by stage | exists via `views.yaml` (`type: kanban`, `groupBy: status`) |
| Calendar of follow-ups / expected closures | **new**: `type: calendar`, `dateField: next_follow_up` |
| `/clients/<name>` roll-up of all a client's records, plus comments | becomes the **Accounts** screen (below) |
| Saved views per user | `views.yaml` has shared saved views; per-user saved views are optional later |

## 4. Accounts and Orders (the "won deal" path)

Flask has `OrderDetail` (a closed-deal ledger) and derives "clients" by grouping pipeline rows on `account_name`. That grouping by free text is fragile; do not copy it.

**In the CRM (per master plan Section 5):**
- `account` entity (YAML). A lead that reaches the won status **converts** to an account (find-or-create by phone/email, not by name), keeping `source_lead_id`.
- `order` entity created on win: account, lead, amount, date, items.
- Do the conversion as a workflow action in `workflows.yaml` so it is config, with an audit entry.
- Account detail page = the Flask client page: all leads, orders, comments, documents for that account.

## 5. Behaviours worth keeping (small, high value)

| Flask behaviour | Why keep | CRM home |
|---|---|---|
| Mandatory-field rules per entity, editable in UI | Consistent data | `validation.ts` + YAML `required`; UI editor later (Phase 7) |
| Field-level permissions | Hide margin/value from agents | `rbac.ts` (add field allowlists per role) |
| Owner hierarchy (`reports_to`, `subordinate_ids`) | Managers see their team | `rbac.ts` scoping rule |
| Inline edit of safe fields with picklist enforcement | Fast data entry | records PATCH with the same validation |
| Audit log on every mutation | Accountability | `fieldVersioning.ts` / history (record history is live; global audit log is mock) |
| Daily digest email at a set time | Drives follow-up habit | `scheduler.ts` + `notifications.ts` (stubs). Flask runs this in-process, which is fine for one server, but the CRM should use a lock (e.g. a Postgres advisory lock) so two API instances don't both send |
| Import wizard: upload, map columns, dry-run, confirm | Onboarding clients | the CRM mock already defines this; port the mock to `importExport.ts` (handoff Next Step 2) |
| Backup / restore / reset | Admin safety | `backup.ts` (stub); for Postgres use `pg_dump`, and gate restore/reset behind admin + confirmation |

## 6. Do not port

- SQLite/ORM models and the `migrations/NNN_*.py` runner: the CRM uses Postgres JSONB + SQL migrations.
- The gateway-aware `url()` helper (`XTransformPort`), specific to the original hosting.
- Default demo credentials (`Admin@123`, `Welcome@123`).
- Hard-coded stage names ("Closed Won"); use per-entity config.
- Server-rendered Jinja templates: the CRM is a React SPA.

## 7. Suggested order (matches Phase 2)

1. Add `probability` to stage config + weighted formula; test in `formulaEngine.test.ts`.
2. `GET /api/dashboard` with scoped aggregates + unit/integration tests.
3. Dashboard page driven by YAML.
4. `account` + `order` entities; win → convert workflow; tests for the conversion (idempotent, no duplicate accounts).
5. Accounts detail page.
6. Calendar view type.

Each step: tests first for the service, RBAC check on the server route, CHANGELOG + SESSION_HANDOFF update.

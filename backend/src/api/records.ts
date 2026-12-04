/**
 * api/records.ts - Generic CRUD routes for ANY configured entity.
 *
 * There is one set of routes for every entity type; the entity is a path
 * parameter resolved against the config registry. If you ever find yourself
 * adding a route per entity type, the design has drifted.
 *
 * This file is routing, auth wiring and HTTP translation only — no business
 * logic, no SQL. Everything delegates to services/crud.ts.
 */

import { Router, type Request, type Response, type NextFunction } from 'express';
import { activeEntities, getEntity, getRegistry, listEntities } from '../config/index.js';
import { query } from '../db/index.js';
import { schemaForActor, type Actor } from '../middleware/rbac.js';
import * as crud from '../services/crud.js';
import { convert } from '../services/convert.js';
import * as importExport from '../services/importExport.js';
import { buildNavigation } from '../services/navigation.js';
import * as notes from '../services/notes.js';

export const recordsRouter: Router = Router();

/** The entity key from the URL, resolved through the registry. 404 if unknown. */
function requireEntity(req: Request, res: Response) {
  const config = getEntity(req.params.entity);
  if (!config) {
    res.status(404).json({ message: `Unknown entity "${req.params.entity}"` });
    return undefined;
  }
  return config;
}

function actorOf(req: Request): Actor & { name?: string } {
  return req.actor!;
}

/** `?link.account=<id>` → `{account: <id>}`. Field names are checked against config in crud. */
function linkFilters(req: Request): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(req.query)) {
    if (key.startsWith('link.') && typeof value === 'string' && value) out[key.slice(5)] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

/** `?kpi=2`: the records stat card 2 counts. A malformed value is refused, not ignored. */
function kpiOf(req: Request): number | undefined {
  const raw = req.query.kpi;
  if (typeof raw !== 'string' || raw === '') return undefined;
  return /^\d+$/.test(raw) ? Number(raw) : -1;
}

function stageGroupOf(req: Request): 'open' | 'won' | 'lost' | undefined {
  const g = req.query.stage_group;
  return g === 'open' || g === 'won' || g === 'lost' ? g : undefined;
}

/** `?f.offering=Billing CRM` -> `{offering: 'Billing CRM'}`. Checked against config in crud. */
function fieldFilters(req: Request): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(req.query)) {
    if (key.startsWith('f.') && typeof value === 'string' && value) out[key.slice(2)] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

recordsRouter.get('/entities', (req, res) => {
  const actor = actorOf(req);
  const readable = activeEntities()
    .filter((c) => c.permissions.read.includes(actor.role))
    .map((c) => schemaForActor(c, actor));
  res.json(readable);
});

/**
 * Dashboard numbers for every entity this role may read, plus the sum.
 * Each entity is counted in the caller's own row scope, so an agent's
 * dashboard is their own leads only.
 */
/**
 * The dashboard charts (dashboard.yaml): funnel, monthly trend, payments by age.
 * A chart over an entity this user cannot read, or that is hidden, is left out.
 */
recordsRouter.get('/dashboard/charts', async (req, res, next) => {
  try {
    const actor = actorOf(req);
    const d = getRegistry().dashboard ?? {};
    const active = new Map(activeEntities().map((c) => [c.key, c]));
    const readable = (key: string) => {
      const c = active.get(key);
      return c && c.permissions.read.includes(actor.role) ? c : undefined;
    };
    const out: Record<string, unknown> = {};

    if (d.funnel && d.funnel.steps.every((s) => readable(s.entity))) {
      const steps = [];
      for (const step of d.funnel.steps) {
        const [v] = await crud.kpis(readable(step.entity)!, actor, [step]);
        steps.push({ label: step.label, entity: step.entity, value: v.value });
      }
      out.funnel = { title: d.funnel.title, steps };
    }
    const trendOf = d.trend && readable(d.trend.entity);
    if (d.trend && trendOf) {
      out.trend = {
        title: d.trend.title,
        entity: d.trend.entity,
        months: await crud.monthlyTotals(trendOf, actor, {
          field: d.trend.field,
          dateField: d.trend.dateField,
          status: d.trend.status,
          months: Math.min(Math.max(d.trend.months ?? 12, 3), 24),
        }),
      };
    }
    const ageOf = d.ageing && readable(d.ageing.entity);
    if (d.ageing && ageOf) {
      out.ageing = {
        title: d.ageing.title,
        entity: d.ageing.entity,
        buckets: await crud.ageing(ageOf, actor, d.ageing),
      };
    }
    res.json(out);
  } catch (err) {
    next(err);
  }
});

recordsRouter.get('/dashboard', async (req, res, next) => {
  try {
    const actor = actorOf(req);
    const readable = activeEntities().filter(
      (c) => c.dashboard !== false && c.permissions.read.includes(actor.role),
    );
    const entities = await Promise.all(
      readable.map(async (c) => ({
        key: c.key,
        label: c.labelPlural,
        ...(await crud.dashboardSummary(c, actor)),
      })),
    );
    const sum = (pick: (e: crud.DashboardSummary) => number) =>
      entities.reduce((total, e) => total + pick(e), 0);
    res.json({
      totals: {
        total: sum((e) => e.total),
        open: sum((e) => e.open),
        won: sum((e) => e.won),
        lost: sum((e) => e.lost),
        newThisWeek: sum((e) => e.newThisWeek),
        overdue: sum((e) => e.overdue),
        dueToday: sum((e) => e.dueToday),
      },
      entities,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Today's work: open records due within a week (overdue included) across every
 * entity this role may read, soonest first, in the caller's row scope.
 */
recordsRouter.get('/followups', async (req, res, next) => {
  try {
    const actor = actorOf(req);
    const readable = activeEntities().filter(
      (c) => c.dashboard !== false && c.permissions.read.includes(actor.role),
    );
    const groups = await Promise.all(
      readable.map(async (c) =>
        (await crud.followUps(c, actor)).map((f) => ({ ...f, entityLabel: c.label })),
      ),
    );
    const rows = groups
      .flat()
      .sort((a, b) => a.next_follow_up.localeCompare(b.next_follow_up));
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

/** The sidebar for the signed-in role. Declared before /:entity routes. */
recordsRouter.get('/navigation', (req, res) => {
  const { navigation } = getRegistry();
  res.json(navigation ? buildNavigation(navigation, activeEntities(), actorOf(req).role) : []);
});

/**
 * Users, for owner dropdowns and for showing a name instead of a uuid.
 *
 * Deliberately minimal: id, name, role, active. No email, no last login, no
 * password metadata - an agent needs to know who Divya is, nothing more.
 */
recordsRouter.get('/users', async (_req, res, next) => {
  try {
    const result = await query<{ id: string; name: string; role: string; active: boolean }>(
      'SELECT id, name, role, active FROM users ORDER BY name',
    );
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

recordsRouter.get('/:entity/schema', (req, res) => {
  const config = requireEntity(req, res);
  if (!config) return;
  res.json(schemaForActor(config, actorOf(req)));
});

recordsRouter.get('/:entity', async (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;

    const page = await crud.list(config, actorOf(req), {
      search: req.query.search as string | undefined,
      status: req.query.status as string | undefined,
      stageGroup: stageGroupOf(req),
      kpi: kpiOf(req),
      source: req.query.source as string | undefined,
      ownerId: req.query.owner_id as string | undefined,
      sortField: req.query.sort as string | undefined,
      sortDirection: req.query.direction === 'asc' ? 'asc' : 'desc',
      dateField: req.query.date_field as string | undefined,
      from: req.query.from as string | undefined,
      to: req.query.to as string | undefined,
      links: linkFilters(req),
      fields: fieldFilters(req),
      page: req.query.page ? Number(req.query.page) : undefined,
      pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
    });
    res.json({ ...page, rows: await crud.withLinks(config, actorOf(req), page.rows) });
  } catch (err) {
    next(err);
  }
});

/**
 * CSV import and export. Declared before /:entity/:id so "export" and "import" are
 * never read as a record id. All of it runs as the signed-in user.
 */
recordsRouter.get('/:entity/export', async (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;
    res.json(
      await importExport.exportCsv(config, actorOf(req), {
        search: req.query.search as string | undefined,
        status: req.query.status as string | undefined,
        stageGroup: stageGroupOf(req),
        kpi: kpiOf(req),
        source: req.query.source as string | undefined,
        ownerId: req.query.owner_id as string | undefined,
        sortField: req.query.sort as string | undefined,
        sortDirection: req.query.direction === 'asc' ? 'asc' : 'desc',
        links: linkFilters(req),
        fields: fieldFilters(req),
      }),
    );
  } catch (err) {
    next(err);
  }
});

recordsRouter.get('/:entity/import/fields', (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;
    res.json(importExport.importableFields(config, actorOf(req)));
  } catch (err) {
    next(err);
  }
});

recordsRouter.get('/:entity/import/template', (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;
    res.json({ csv: importExport.templateCsv(config, actorOf(req)) });
  } catch (err) {
    next(err);
  }
});

recordsRouter.post('/:entity/import/plan', async (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;
    const { rows, mapping, assignTo } = req.body ?? {};
    res.json(await importExport.planImport(config, actorOf(req), rows, mapping, assignTo ?? null));
  } catch (err) {
    next(err);
  }
});

recordsRouter.post('/:entity/import/commit', async (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;
    res.json(await importExport.commitImport(config, actorOf(req), req.body?.plan));
  } catch (err) {
    next(err);
  }
});

/** Aggregated in SQL and scoped to the caller - never computed in the browser. */
recordsRouter.get('/:entity/reports/pipeline', async (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;
    res.json(await crud.pipelineCounts(config, actorOf(req)));
  } catch (err) {
    next(err);
  }
});

/** Open / won / lost per option of one dropdown: `?field=offering&f.offering_type=product`. */
recordsRouter.get('/:entity/reports/breakdown', async (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;
    res.json(
      await crud.breakdown(config, actorOf(req), String(req.query.field ?? ''), {
        fields: fieldFilters(req),
        from: req.query.from as string | undefined,
        to: req.query.to as string | undefined,
      }),
    );
  } catch (err) {
    next(err);
  }
});

/** The numbers for one list chart of kind stageValue / upcoming: `charts[index]`. */
recordsRouter.get('/:entity/reports/chart/:index', async (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;
    const chart = config.charts?.[Number(req.params.index)];
    if (!chart || !chart.kind || chart.kind === 'share') {
      res.status(404).json({ message: 'No such chart' });
      return;
    }
    res.json(await crud.chartSeries(config, actorOf(req), chart));
  } catch (err) {
    next(err);
  }
});

/** The entity's stat cards (`kpis` in its config). */
recordsRouter.get('/:entity/reports/kpis', async (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;
    res.json(await crud.kpis(config, actorOf(req)));
  } catch (err) {
    next(err);
  }
});

recordsRouter.get('/:entity/reports/sources', async (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;
    res.json(await crud.sourceCounts(config, actorOf(req)));
  } catch (err) {
    next(err);
  }
});

recordsRouter.get('/:entity/:id', async (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;
    const row = await crud.get(config, actorOf(req), req.params.id);
    res.json((await crud.withLinks(config, actorOf(req), [row]))[0]);
  } catch (err) {
    next(err);
  }
});

/** Calls, meetings, emails and notes on one record. Scoped through the record. */
recordsRouter.get('/:entity/:id/notes', async (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;
    res.json(await notes.listNotes(config, actorOf(req), req.params.id));
  } catch (err) {
    next(err);
  }
});

recordsRouter.post('/:entity/:id/notes', async (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;
    res.status(201).json(await notes.addNote(config, actorOf(req), req.params.id, req.body ?? {}));
  } catch (err) {
    next(err);
  }
});

/** Records of other entities that link to this one (an account's contacts, deals, orders). */
recordsRouter.get('/:entity/:id/related', async (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;
    const groups = await notes.related(config, actorOf(req), req.params.id, listEntities());
    res.json(groups);
  } catch (err) {
    next(err);
  }
});

/** Lead → account + contact + opportunity, as the entity's convert config says. */
recordsRouter.post('/:entity/:id/convert', async (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;
    res.json(await convert(config, actorOf(req), req.params.id));
  } catch (err) {
    next(err);
  }
});

/**
 * One record's history.
 *
 * Scoped through crud.get first, so a user who cannot see the record cannot
 * read its history either - and gets the same 404, not a 403.
 */
recordsRouter.get('/:entity/:id/history', async (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;

    await crud.get(config, actorOf(req), req.params.id);

    const result = await query(
      `SELECT id, at, actor_name AS actor, action, entity_key AS "entityKey",
              record_id AS "recordId", summary
       FROM audit_log WHERE record_id = $1 ORDER BY id DESC LIMIT 200`,
      [req.params.id],
    );
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

recordsRouter.post('/:entity', async (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;
    const row = await crud.create(config, actorOf(req), req.body ?? {});
    res.status(201).json(row);
  } catch (err) {
    next(err);
  }
});

recordsRouter.patch('/:entity/:id', async (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;
    res.json(await crud.update(config, actorOf(req), req.params.id, req.body ?? {}));
  } catch (err) {
    next(err);
  }
});

recordsRouter.delete('/:entity/:id', async (req, res, next) => {
  try {
    const config = requireEntity(req, res);
    if (!config) return;
    await crud.remove(config, actorOf(req), req.params.id);
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

/**
 * Error translation. Errors carry their own status; anything without one is a
 * 500 and its detail is logged, never returned — an internal message can leak
 * schema or query structure.
 */
export function errorHandler(
  err: Error & { status?: number; fields?: Record<string, string> },
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const status = err.status ?? 500;

  if (status >= 500) {
    console.error(err);
    res.status(500).json({ message: 'Something went wrong' });
    return;
  }

  res.status(status).json({
    message: err.message,
    ...(err.fields ? { fields: err.fields } : {}),
  });
}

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
import { getEntity, getRegistry, listEntities } from '../config/index.js';
import { query } from '../db/index.js';
import { schemaForActor, type Actor } from '../middleware/rbac.js';
import * as crud from '../services/crud.js';
import * as importExport from '../services/importExport.js';
import { buildNavigation } from '../services/navigation.js';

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

recordsRouter.get('/entities', (req, res) => {
  const actor = actorOf(req);
  const readable = listEntities()
    .filter((c) => c.permissions.read.includes(actor.role))
    .map((c) => schemaForActor(c, actor));
  res.json(readable);
});

/**
 * Dashboard numbers for every entity this role may read, plus the sum.
 * Each entity is counted in the caller's own row scope, so an agent's
 * dashboard is their own leads only.
 */
recordsRouter.get('/dashboard', async (req, res, next) => {
  try {
    const actor = actorOf(req);
    const readable = listEntities().filter(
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
    const readable = listEntities().filter(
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
  res.json(navigation ? buildNavigation(navigation, listEntities(), actorOf(req).role) : []);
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
      source: req.query.source as string | undefined,
      ownerId: req.query.owner_id as string | undefined,
      sortField: req.query.sort as string | undefined,
      sortDirection: req.query.direction === 'asc' ? 'asc' : 'desc',
      dateField: req.query.date_field as string | undefined,
      from: req.query.from as string | undefined,
      to: req.query.to as string | undefined,
      page: req.query.page ? Number(req.query.page) : undefined,
      pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
    });
    res.json(page);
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
        source: req.query.source as string | undefined,
        ownerId: req.query.owner_id as string | undefined,
        sortField: req.query.sort as string | undefined,
        sortDirection: req.query.direction === 'asc' ? 'asc' : 'desc',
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
    res.json(await crud.get(config, actorOf(req), req.params.id));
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

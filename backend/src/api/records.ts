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
import { getEntity, listEntities } from '../config/index.js';
import { schemaForActor, type Actor } from '../middleware/rbac.js';
import * as crud from '../services/crud.js';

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
      page: req.query.page ? Number(req.query.page) : undefined,
      pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
    });
    res.json(page);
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

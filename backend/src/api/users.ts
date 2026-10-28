/**
 * api/users.ts - Administrator-only account management.
 *
 *   GET   /api/admin/users
 *   POST  /api/admin/users
 *   PATCH /api/admin/users/:id
 *   POST  /api/admin/users/:id/reset-password
 *
 * Every route here requires role "admin". The check is on the router, so a new
 * route cannot forget it.
 */

import { Router, type NextFunction, type Request, type Response } from 'express';
import * as users from '../services/users.js';

export const usersRouter: Router = Router();

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (req.actor?.role !== 'admin') {
    res.status(403).json({ message: 'Administrators only' });
    return;
  }
  next();
}

usersRouter.use(requireAdmin);

const admin = (req: Request): users.AdminActor => ({
  id: req.actor!.id,
  name: req.actor!.name || req.actor!.email,
});

usersRouter.get('/users', async (_req, res, next) => {
  try {
    res.json(await users.listUsers());
  } catch (err) {
    next(err);
  }
});

usersRouter.post('/users', async (req, res, next) => {
  try {
    const created = await users.createUser(req.body ?? {}, admin(req));
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

usersRouter.patch('/users/:id', async (req, res, next) => {
  try {
    res.json(await users.updateUser(String(req.params.id), req.body ?? {}, admin(req)));
  } catch (err) {
    next(err);
  }
});

usersRouter.post('/users/:id/reset-password', async (req, res, next) => {
  try {
    res.json(await users.resetPassword(String(req.params.id), req.body?.password, admin(req)));
  } catch (err) {
    next(err);
  }
});

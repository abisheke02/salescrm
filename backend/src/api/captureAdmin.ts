/**
 * api/captureAdmin.ts - Administrator-only management of website-capture keys.
 *
 *   GET  /api/admin/capture/keys
 *   POST /api/admin/capture/keys              plaintext (and signing secret) returned ONCE
 *   POST /api/admin/capture/keys/:id/revoke
 *   POST /api/admin/capture/keys/:id/test     send a test lead through the real path
 *   GET  /api/admin/capture/deliveries
 */

import { Router } from 'express';
import * as keys from '../services/apiKeys.js';
import { listDeliveries, runTestLead } from '../services/leadCapture.js';
import { requireAdmin } from './users.js';

export const captureAdminRouter: Router = Router();

captureAdminRouter.use(requireAdmin);

const admin = (req: Express.Request): keys.AdminActor => ({
  id: req.actor!.id,
  name: req.actor!.name || req.actor!.email,
});

captureAdminRouter.get('/keys', async (_req, res, next) => {
  try {
    res.json(await keys.listKeys());
  } catch (err) {
    next(err);
  }
});

captureAdminRouter.post('/keys', async (req, res, next) => {
  try {
    res.status(201).json(await keys.createKey(req.body ?? {}, admin(req)));
  } catch (err) {
    next(err);
  }
});

captureAdminRouter.post('/keys/:id/revoke', async (req, res, next) => {
  try {
    res.json(await keys.revokeKey(String(req.params.id), admin(req)));
  } catch (err) {
    next(err);
  }
});

captureAdminRouter.post('/keys/:id/test', async (req, res, next) => {
  try {
    const row = await keys.getKeyRow(String(req.params.id));
    if (!row) throw new keys.KeyError(404, 'Key not found');
    res.json(await runTestLead(row, req.body, req.ip ?? ''));
  } catch (err) {
    next(err);
  }
});

captureAdminRouter.get('/deliveries', async (req, res, next) => {
  try {
    res.json(await listDeliveries(Number(req.query.limit) || 200));
  } catch (err) {
    next(err);
  }
});

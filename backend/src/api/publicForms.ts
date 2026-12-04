/**
 * api/publicForms.ts - External, UNAUTHENTICATED lead-capture endpoints.
 *
 * Internet-facing and abusable. Treat every request as hostile.
 *
 * Routes (mounted at /api/public/forms, outside requireAuth)
 *   GET  /:entity    the form's field schema (publicForm.writableFields only)
 *   POST /:entity    submit
 *
 * Controls (SECURITY.md 4.4):
 *   - Rate limit per IP and per form (config: rateLimitPerMinute). 429 over it.
 *   - Body capped at 16kb.
 *   - Only publicForm.writableFields are accepted; anything else is a 400 that
 *     names the fields. This is what stops a stranger setting status, owner_id
 *     or an internal field.
 *   - Validation runs through the one shared validator.
 *   - Honeypot: a hidden field real people leave empty. A filled one gets a
 *     normal-looking success and nothing is stored, so a bot learns nothing.
 *   - No enumeration: a phone that already exists gets the same success.
 *   - 5xx errors are generic to the caller and detailed in the server log.
 *
 * Not done yet (tracked in docs/SESSION_HANDOFF.md): minimum time-on-form,
 * CORS allowlist for forms embedded on client sites, notifyOnSubmit and
 * workflows. The form page is served from this origin, so CORS is not needed
 * for it.
 */

import express, { Router, type Request, type Response, type NextFunction } from 'express';
import { activeEntities } from '../config/index.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { createFromPublic } from '../services/crud.js';

/** The hidden field. Must never collide with a real field name. */
export const HONEYPOT_FIELD = 'website_url';

const DEFAULT_LIMIT_PER_MINUTE = 10;

export const publicFormsRouter: Router = Router();

let limiter = createRateLimiter();

/** For tests: forget every counter, as if the process had just started. */
export function resetPublicFormLimits(): void {
  limiter = createRateLimiter();
}

// Its own, much smaller body cap than the authenticated API's.
publicFormsRouter.use(express.json({ limit: '16kb' }));

function formFor(req: Request, res: Response) {
  // A hidden entity's form is closed too: its submissions would land in a list
  // nobody sees.
  const config = activeEntities().find((c) => c.key === String(req.params.entity));
  // hosted: false = API-only (a website key), no page and no anonymous submit.
  if (!config?.publicForm?.enabled || config.publicForm.hosted === false) {
    res.status(404).json({ message: 'No public form for this entity' });
    return undefined;
  }
  return config;
}

publicFormsRouter.get('/:entity', (req, res) => {
  const config = formFor(req, res);
  if (!config) return;

  const writable = new Set(config.publicForm!.writableFields);
  res.json({
    key: config.key,
    label: config.label,
    fields: config.fields.filter((f) => writable.has(f.name)),
    rateLimitPerMinute: config.publicForm!.onSubmit.rateLimitPerMinute ?? DEFAULT_LIMIT_PER_MINUTE,
  });
});

publicFormsRouter.post('/:entity', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const config = formFor(req, res);
    if (!config) return;

    const limit = config.publicForm!.onSubmit.rateLimitPerMinute ?? DEFAULT_LIMIT_PER_MINUTE;
    const verdict = limiter.hit(`${req.ip}:${config.key}`, limit);
    if (!verdict.allowed) {
      res.setHeader('Retry-After', String(verdict.retryAfterSeconds));
      res.status(429).json({ message: 'Too many submissions. Please try again shortly.' });
      return;
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ message: 'Expected a JSON object' });
      return;
    }
    const { [HONEYPOT_FIELD]: trap, ...payload } = body as Record<string, unknown>;

    const message =
      config.publicForm!.onSubmit.successMessage ?? 'Thank you. We will be in touch shortly.';

    if (typeof trap === 'string' && trap !== '') {
      // A bot. Look successful, store nothing.
      console.warn(`[public-form] honeypot tripped on ${config.key} from ${req.ip}`);
      res.status(201).json({ ok: true, message });
      return;
    }

    // Duplicate or new, the caller sees the same answer.
    await createFromPublic(config, payload);
    res.status(201).json({ ok: true, message });
  } catch (err) {
    next(err);
  }
});

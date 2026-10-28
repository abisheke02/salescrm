/**
 * api/leadCapture.ts - Public lead-capture API for client websites.
 *
 *   POST /api/capture/v1/leads
 *   Headers: Content-Type: application/json
 *            X-Api-Key: <key>
 *            X-Signature / X-Timestamp   (secret keys with signing enabled)
 *            Idempotency-Key: <string>   (optional; makes a retry safe)
 *
 * Internet-facing, called by code we do not control. Checks run in this order and
 * every outcome, pass or fail, is written to the delivery log:
 *   1. per-IP rate limit                          429
 *   2. key resolves and is active                 401
 *   3. publishable key: Origin on its allowlist   403
 *   4. per-key rate limit                         429
 *   5. secret key with signing: valid, fresh, not replayed   401
 *   6. field allowlist, then validation           400 / 422  (ingest)
 * The body is capped at 16kb before any of this (413).
 *
 * Responses are boring on purpose: 201 {ok: true}, or an error that says what to
 * fix. A phone that already exists gets the same 201, so the API never reveals who
 * is in the CRM, and the record id is never returned.
 *
 * CORS: a browser preflight carries no key, so it is allowed when the Origin is on
 * ANY active key's allowlist. The real POST is then checked against its own key's
 * list, and only an allowed origin gets Access-Control-Allow-Origin back.
 *
 * Replay protection and rate limits are in this process's memory (same limit as
 * middleware/rateLimit.ts): fine for one server, to be moved to a shared store
 * before running two.
 */

import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { resolveKey, signingSecretFor, touchLastUsed, verifySignature, type KeyRow } from '../services/apiKeys.js';
import {
  alreadyDelivered,
  ingest,
  logDelivery,
  originIsKnown,
  type DeliveryOutcome,
} from '../services/leadCapture.js';

export const leadCaptureRouter: Router = Router();

const IP_LIMIT_PER_MINUTE = 120;
const SIGNATURE_MEMORY_MS = 10 * 60_000;
const MAX_REMEMBERED_SIGNATURES = 10_000;
const ALLOWED_HEADERS = 'Content-Type, X-Api-Key, X-Signature, X-Timestamp, Idempotency-Key';

let limiter = createRateLimiter();
const seenSignatures = new Map<string, number>();

/** For tests: forget every counter and remembered signature. */
export function resetCaptureLimits(): void {
  limiter = createRateLimiter();
  seenSignatures.clear();
}

type RawRequest = Request & { rawBody?: Buffer };

// Capture the exact bytes: a signature is over the raw body, not a re-serialised one.
leadCaptureRouter.use(
  express.json({
    limit: '16kb',
    verify: (req, _res, buf) => {
      (req as RawRequest).rawBody = buf;
    },
  }),
);

function allowOrigin(res: Response, origin: string): void {
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
}

function wasReplayed(signature: string): boolean {
  const now = Date.now();
  if (seenSignatures.size >= MAX_REMEMBERED_SIGNATURES) {
    for (const [sig, expires] of seenSignatures) if (expires <= now) seenSignatures.delete(sig);
  }
  if ((seenSignatures.get(signature) ?? 0) > now) return true;
  seenSignatures.set(signature, now + SIGNATURE_MEMORY_MS);
  return false;
}

leadCaptureRouter.options('/leads', async (req, res, next) => {
  try {
    const origin = req.get('origin');
    if (!limiter.hit(`ip:${req.ip}`, IP_LIMIT_PER_MINUTE).allowed || !origin || !(await originIsKnown(origin))) {
      res.status(403).end();
      return;
    }
    allowOrigin(res, origin);
    res.setHeader('Access-Control-Allow-Methods', 'POST');
    res.setHeader('Access-Control-Allow-Headers', ALLOWED_HEADERS);
    res.setHeader('Access-Control-Max-Age', '600');
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

leadCaptureRouter.post('/leads', async (req: Request, res: Response, next: NextFunction) => {
  const ip = req.ip ?? '';
  const origin = req.get('origin') ?? '';
  const idempotencyKey = req.get('idempotency-key')?.trim() || null;
  let key: KeyRow | null = null;

  /** Log the attempt, then answer. `shown` is what the caller sees; `error` is what the admin log keeps. */
  async function finish(
    outcome: DeliveryOutcome,
    httpStatus: number,
    shown: string,
    error: string = shown,
    recordId?: string,
  ): Promise<void> {
    await logDelivery({
      keyId: key?.id ?? null,
      targetEntity: key?.target_entity ?? null,
      origin,
      ip,
      outcome,
      httpStatus,
      // An unknown key is not a client we can attribute anything to: keep no payload.
      payload: key ? req.body : {},
      error: outcome === 'accepted' ? undefined : error,
      recordId,
      idempotencyKey,
    });
    if (key?.kind === 'publishable' && origin && key.allowed_origins.includes(origin)) {
      allowOrigin(res, origin);
    }
    if (outcome === 'accepted' || outcome === 'duplicate') {
      res.status(httpStatus).json({ ok: true });
    } else {
      res.status(httpStatus).json({ message: shown });
    }
  }

  try {
    const ipVerdict = limiter.hit(`ip:${ip}`, IP_LIMIT_PER_MINUTE);
    if (!ipVerdict.allowed) {
      res.setHeader('Retry-After', String(ipVerdict.retryAfterSeconds));
      res.status(429).json({ message: 'Too many requests. Slow down and retry.' });
      return;
    }

    key = await resolveKey(req.get('x-api-key'));
    if (!key) {
      await finish('rejected_auth', 401, 'Missing, unknown or revoked API key.', 'Unknown or malformed API key.');
      return;
    }
    if (key.status === 'revoked') {
      await finish('rejected_auth', 401, 'Missing, unknown or revoked API key.', 'This key has been revoked.');
      return;
    }

    if (key.kind === 'publishable' && (!origin || !key.allowed_origins.includes(origin))) {
      await finish(
        'rejected_origin',
        403,
        'This origin is not allowed to use this key.',
        origin
          ? `Origin ${origin} is not on this key's allowlist.`
          : 'No Origin header. A publishable key is for browser use only.',
      );
      return;
    }

    const keyVerdict = limiter.hit(`key:${key.id}`, key.rate_limit_per_min);
    if (!keyVerdict.allowed) {
      res.setHeader('Retry-After', String(keyVerdict.retryAfterSeconds));
      await finish('rejected_rate_limit', 429, 'Rate limit exceeded for this key. Retry shortly.');
      return;
    }

    if (key.kind === 'secret' && key.require_signature) {
      const signature = req.get('x-signature');
      const verdict = verifySignature({
        secret: signingSecretFor(key.id),
        timestamp: req.get('x-timestamp'),
        signature,
        rawBody: (req as RawRequest).rawBody ?? Buffer.alloc(0),
      });
      if (verdict !== 'ok') {
        const detail = {
          missing: 'X-Signature and X-Timestamp are required for this key.',
          stale: 'X-Timestamp is missing, malformed or outside the 5 minute window.',
          mismatch: 'The signature does not match the body.',
        }[verdict];
        await finish('rejected_auth', 401, detail);
        return;
      }
      if (wasReplayed(signature!)) {
        await finish('rejected_auth', 401, 'This signed request was already used.');
        return;
      }
    }

    if (idempotencyKey && idempotencyKey.length > 128) {
      await finish('rejected_validation', 400, 'Idempotency-Key must be 128 characters or fewer.');
      return;
    }
    if (idempotencyKey && (await alreadyDelivered(key.id, idempotencyKey))) {
      await finish('duplicate', 201, 'ok', 'Repeat of an earlier request with the same Idempotency-Key.');
      return;
    }

    if (!req.is('application/json')) {
      await finish('rejected_validation', 400, 'Send the body as JSON with Content-Type: application/json.');
      return;
    }

    const result = await ingest(key, req.body);
    if (result.outcome === 'accepted' || result.outcome === 'duplicate') {
      await touchLastUsed(key.id);
    }
    await finish(result.outcome, result.httpStatus, result.error ?? 'ok', result.error, result.recordId);
  } catch (err) {
    next(err);
  }
});

// Body-parser failures (oversized, not JSON) land here so they are logged too.
leadCaptureRouter.use(
  async (
    err: Error & { type?: string; status?: number },
    req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    if (err.type !== 'entity.too.large' && err.type !== 'entity.parse.failed') return next(err);

    const tooLarge = err.type === 'entity.too.large';
    const message = tooLarge ? 'Body is larger than 16kb.' : 'Body is not valid JSON.';
    try {
      const key = await resolveKey(req.get('x-api-key'));
      await logDelivery({
        keyId: key?.id ?? null,
        targetEntity: key?.target_entity ?? null,
        origin: req.get('origin') ?? '',
        ip: req.ip ?? '',
        outcome: 'rejected_validation',
        httpStatus: tooLarge ? 413 : 400,
        error: message,
      });
    } catch (logErr) {
      console.error('[capture] could not log a refused request', logErr);
    }
    res.status(tooLarge ? 413 : 400).json({ message });
  },
);

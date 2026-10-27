/**
 * middleware/rateLimit.ts - A small in-memory fixed-window rate limiter.
 *
 * Used on the public, unauthenticated routes (SECURITY.md 4.4).
 *
 * LIMITATION, stated plainly: counters live in this process. That is correct
 * for the single droplet this runs on, and wrong the day a second instance is
 * added - each instance would allow the full limit. Move the counters to a
 * shared store (Postgres or Redis) before running more than one instance.
 *
 * Behind a reverse proxy, req.ip is the proxy's address unless Express is told
 * to trust it (`app.set('trust proxy', ...)`). Without that, every visitor
 * shares one bucket. Set TRUST_PROXY in production.
 */

export interface RateLimitResult {
  allowed: boolean;
  /** Seconds until the window resets; meaningful when not allowed. */
  retryAfterSeconds: number;
}

export interface RateLimiter {
  hit(key: string, limit: number): RateLimitResult;
}

export function createRateLimiter(
  windowMs = 60_000,
  now: () => number = Date.now,
  maxKeys = 10_000,
): RateLimiter {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  function sweep(at: number): void {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= at) buckets.delete(key);
    }
  }

  return {
    hit(key, limit) {
      const at = now();
      let bucket = buckets.get(key);

      if (!bucket || bucket.resetAt <= at) {
        // Bound memory: a flood of distinct keys must not grow the map forever.
        if (buckets.size >= maxKeys) sweep(at);
        if (buckets.size >= maxKeys) {
          return { allowed: false, retryAfterSeconds: Math.ceil(windowMs / 1000) };
        }
        bucket = { count: 0, resetAt: at + windowMs };
        buckets.set(key, bucket);
      }

      bucket.count += 1;
      return {
        allowed: bucket.count <= limit,
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - at) / 1000)),
      };
    },
  };
}

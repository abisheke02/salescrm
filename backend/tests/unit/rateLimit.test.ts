import { describe, expect, it } from 'vitest';
import { createRateLimiter } from '../../src/middleware/rateLimit.js';

describe('rate limiter', () => {
  it('allows up to the limit, then refuses', () => {
    const limiter = createRateLimiter(60_000, () => 0);
    for (let i = 0; i < 3; i += 1) expect(limiter.hit('a', 3).allowed).toBe(true);
    expect(limiter.hit('a', 3).allowed).toBe(false);
  });

  it('counts each key separately', () => {
    const limiter = createRateLimiter(60_000, () => 0);
    limiter.hit('a', 1);
    expect(limiter.hit('a', 1).allowed).toBe(false);
    expect(limiter.hit('b', 1).allowed).toBe(true);
  });

  it('opens a fresh window once the old one has passed', () => {
    let t = 0;
    const limiter = createRateLimiter(60_000, () => t);
    limiter.hit('a', 1);
    expect(limiter.hit('a', 1).allowed).toBe(false);
    t = 60_001;
    expect(limiter.hit('a', 1).allowed).toBe(true);
  });

  it('tells the caller how long to wait', () => {
    let t = 0;
    const limiter = createRateLimiter(60_000, () => t);
    limiter.hit('a', 1);
    t = 20_000;
    expect(limiter.hit('a', 1).retryAfterSeconds).toBe(40);
  });

  it('refuses new keys once the table is full instead of growing without bound', () => {
    const limiter = createRateLimiter(60_000, () => 0, 2);
    limiter.hit('a', 5);
    limiter.hit('b', 5);
    expect(limiter.hit('c', 5).allowed).toBe(false);
  });

  it('frees space by dropping expired entries', () => {
    let t = 0;
    const limiter = createRateLimiter(60_000, () => t, 2);
    limiter.hit('a', 5);
    limiter.hit('b', 5);
    t = 61_000;
    expect(limiter.hit('c', 5).allowed).toBe(true);
  });
});

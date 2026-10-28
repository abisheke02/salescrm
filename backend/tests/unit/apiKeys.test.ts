import { createHmac } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  SIGNATURE_WINDOW_SECONDS,
  generateKey,
  hashKey,
  isValidOrigin,
  signingSecretFor,
  toView,
  verifySignature,
  type KeyRow,
} from '../../src/services/apiKeys.js';

beforeAll(() => {
  process.env.JWT_SECRET = 'unit-test-secret';
});

const sign = (secret: string, timestamp: string, body: string) =>
  createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

describe('generateKey / hashKey', () => {
  it('uses the prefix for the kind and never repeats', () => {
    expect(generateKey('publishable')).toMatch(/^pk_live_[A-Za-z0-9_-]{32}$/);
    expect(generateKey('secret')).toMatch(/^sk_live_[A-Za-z0-9_-]{32}$/);
    expect(generateKey('secret')).not.toBe(generateKey('secret'));
  });

  it('hashes deterministically to 64 hex characters that do not contain the key', () => {
    const key = generateKey('secret');
    expect(hashKey(key)).toBe(hashKey(key));
    expect(hashKey(key)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashKey(key)).not.toContain(key.slice(8));
  });
});

describe('isValidOrigin', () => {
  it.each(['https://example.com', 'https://shop.example.co.in', 'https://example.com:8443', 'http://localhost:5173'])(
    'accepts %s',
    (origin) => expect(isValidOrigin(origin)).toBe(true),
  );

  it.each([
    'http://example.com',
    'https://example.com/',
    'https://example.com/path',
    'example.com',
    'https://',
    '*',
  ])('refuses %s', (origin) => expect(isValidOrigin(origin)).toBe(false));
});

describe('verifySignature', () => {
  const secret = 'signing-secret';
  const body = '{"full_name":"Asha","phone":"9876543210"}';
  const now = 1_800_000_000;
  const rawBody = Buffer.from(body);
  const ts = String(now);

  it('accepts a correct signature inside the window', () => {
    const signature = sign(secret, ts, body);
    expect(verifySignature({ secret, timestamp: ts, signature, rawBody, nowSeconds: now })).toBe('ok');
  });

  it('refuses a body that was changed after signing', () => {
    const signature = sign(secret, ts, body);
    expect(
      verifySignature({ secret, timestamp: ts, signature, rawBody: Buffer.from(body + ' '), nowSeconds: now }),
    ).toBe('mismatch');
  });

  it('refuses the wrong secret and a malformed signature', () => {
    const signature = sign('other', ts, body);
    expect(verifySignature({ secret, timestamp: ts, signature, rawBody, nowSeconds: now })).toBe('mismatch');
    expect(verifySignature({ secret, timestamp: ts, signature: 'zz', rawBody, nowSeconds: now })).toBe('mismatch');
  });

  it('refuses a timestamp outside the window, either side', () => {
    const old = String(now - SIGNATURE_WINDOW_SECONDS - 1);
    const future = String(now + SIGNATURE_WINDOW_SECONDS + 1);
    expect(
      verifySignature({ secret, timestamp: old, signature: sign(secret, old, body), rawBody, nowSeconds: now }),
    ).toBe('stale');
    expect(
      verifySignature({ secret, timestamp: future, signature: sign(secret, future, body), rawBody, nowSeconds: now }),
    ).toBe('stale');
  });

  it('reports missing headers and a non-numeric timestamp', () => {
    expect(verifySignature({ secret, timestamp: undefined, signature: 'ab', rawBody, nowSeconds: now })).toBe('missing');
    expect(verifySignature({ secret, timestamp: ts, signature: undefined, rawBody, nowSeconds: now })).toBe('missing');
    expect(verifySignature({ secret, timestamp: 'yesterday', signature: 'ab', rawBody, nowSeconds: now })).toBe('stale');
  });
});

describe('signingSecretFor', () => {
  it('is stable per key and different between keys', () => {
    expect(signingSecretFor('a')).toBe(signingSecretFor('a'));
    expect(signingSecretFor('a')).not.toBe(signingSecretFor('b'));
  });
});

describe('toView', () => {
  it('never exposes the hash and masks the key', () => {
    const row: KeyRow = {
      id: 'id-1',
      label: 'Site',
      kind: 'publishable',
      prefix: 'pk_live_abcd1234',
      key_hash: 'deadbeef',
      target_entity: 'general-lead',
      allowed_origins: ['https://example.com'],
      rate_limit_per_min: 10,
      require_signature: false,
      status: 'active',
      created_at: '2026-10-28T00:00:00Z',
      last_used_at: null,
    };
    const view = toView(row);
    expect(JSON.stringify(view)).not.toContain('deadbeef');
    expect(view.maskedKey.startsWith('pk_live_abcd1234')).toBe(true);
    expect(view.maskedKey.length).toBeGreaterThan(row.prefix.length);
    expect(view).not.toHaveProperty('lastUsedAt');
  });
});

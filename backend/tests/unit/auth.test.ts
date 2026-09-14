import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AuthError,
  minPasswordLength,
  bearerToken,
  generatePassword,
  hashPassword,
  issueToken,
  verifyPassword,
  verifyToken,
  type SessionUser,
} from '../../src/services/auth.js';

const user: SessionUser = {
  id: 'u1',
  role: 'admin',
  email: 'admin@example.in',
  name: 'Administrator',
  active: true,
};

const originalSecret = process.env.JWT_SECRET;

beforeEach(() => {
  process.env.JWT_SECRET = 'test-secret-not-a-real-one';
});

afterEach(() => {
  if (originalSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = originalSecret;
});

describe('password hashing', () => {
  it('verifies a correct password', async () => {
    const hash = await hashPassword('a-long-enough-password');
    expect(await verifyPassword('a-long-enough-password', hash)).toBe(true);
  });

  it('rejects a wrong password', async () => {
    const hash = await hashPassword('a-long-enough-password');
    expect(await verifyPassword('something-else-here', hash)).toBe(false);
  });

  it('never stores the plaintext in the hash', async () => {
    const hash = await hashPassword('correct-horse-battery');
    expect(hash).not.toContain('correct-horse-battery');
  });

  it('refuses a short password', async () => {
    await expect(hashPassword('short')).rejects.toThrow(/at least 12/);
  });

  it('allows a shorter password in development when configured', async () => {
    process.env.MIN_PASSWORD_LENGTH = '9';
    try {
      expect(minPasswordLength()).toBe(9);
      // A neutral 9-character fixture: never a password that is actually in use.
      await expect(hashPassword('ninechars')).resolves.toMatch(/^\$2[aby]\$/);
    } finally {
      delete process.env.MIN_PASSWORD_LENGTH;
    }
  });

  it('IGNORES a lower minimum in production — the floor is hard', () => {
    process.env.MIN_PASSWORD_LENGTH = '4';
    process.env.NODE_ENV = 'production';
    try {
      expect(minPasswordLength()).toBe(12);
    } finally {
      delete process.env.MIN_PASSWORD_LENGTH;
      process.env.NODE_ENV = 'test';
    }
  });

  it('defaults to 12 with nothing configured', () => {
    expect(minPasswordLength()).toBe(12);
  });

  it('produces a different hash each time (salted)', async () => {
    const a = await hashPassword('a-long-enough-password');
    const b = await hashPassword('a-long-enough-password');
    expect(a).not.toBe(b);
  });
});

describe('generated passwords', () => {
  it('is long and unpredictable — there is no default to leak', () => {
    const a = generatePassword();
    const b = generatePassword();
    expect(a.length).toBeGreaterThanOrEqual(24);
    expect(a).not.toBe(b);
  });
});

describe('tokens', () => {
  it('round-trips an actor', () => {
    const actor = verifyToken(issueToken(user));
    expect(actor.id).toBe('u1');
    expect(actor.role).toBe('admin');
  });

  it('rejects a tampered token', () => {
    const token = issueToken(user);
    const tampered = `${token.slice(0, -3)}xyz`;
    expect(() => verifyToken(tampered)).toThrow(AuthError);
  });

  it('rejects a token signed with a different secret', () => {
    const token = issueToken(user);
    process.env.JWT_SECRET = 'a-completely-different-secret';
    expect(() => verifyToken(token)).toThrow(AuthError);
  });

  it('REFUSES to sign when no secret is configured', () => {
    delete process.env.JWT_SECRET;
    expect(() => issueToken(user)).toThrow(/JWT_SECRET is not set/);
  });

  it('refuses the placeholder secret from .env.example', () => {
    process.env.JWT_SECRET = 'CHANGE_ME_GENERATE_A_RANDOM_SECRET';
    expect(() => issueToken(user)).toThrow(/Refusing to start/);
  });
});

describe('bearerToken', () => {
  it('extracts a bearer token', () => {
    expect(bearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi');
  });

  it('is case-insensitive on the scheme', () => {
    expect(bearerToken('bearer abc')).toBe('abc');
  });

  it('ignores another scheme', () => {
    expect(bearerToken('Basic abc')).toBeUndefined();
  });

  it('handles a missing header', () => {
    expect(bearerToken(undefined)).toBeUndefined();
  });
});

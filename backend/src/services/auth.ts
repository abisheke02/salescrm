/**
 * services/auth.ts - Password hashing and session tokens.
 *
 * This closes the gap flagged in SESSION_HANDOFF: every "server-side permission
 * check" in the specs assumed an identity that had no design behind it.
 *
 * Rules
 *   - Passwords are hashed with bcrypt. Never stored, logged, or returned.
 *   - NO DEFAULT PASSWORDS ANYWHERE (SECURITY.md 4.1). The first admin gets a
 *     randomly generated password printed once at first boot. There is no
 *     `admin123` to leak into staging.
 *   - JWT secret comes from env and has no fallback. A missing secret is a
 *     startup failure, not a silent default — a hardcoded fallback secret means
 *     anyone can mint a valid admin token.
 *   - Login failures are indistinguishable: same message and similar timing for
 *     unknown user and wrong password, so the endpoint is not a user-enumeration
 *     oracle.
 */

import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import type { Actor } from '../middleware/rbac.js';

const BCRYPT_ROUNDS = 12;

/**
 * Minimum password length: 12 by default.
 *
 * MIN_PASSWORD_LENGTH can lower it for local development, where a memorable
 * password beats entropy nobody will type. In PRODUCTION the 12 floor is hard
 * and the variable can only raise it - otherwise the knob that made local life
 * easy quietly becomes the knob that made production weak.
 */
export function minPasswordLength(): number {
  const FLOOR = 12;
  const configured = Number(process.env.MIN_PASSWORD_LENGTH);
  if (!Number.isFinite(configured) || configured <= 0) return FLOOR;
  if (process.env.NODE_ENV === 'production') return Math.max(FLOOR, configured);
  return configured;
}

export class AuthError extends Error {
  readonly status = 401;
  constructor(message = 'Invalid email or password') {
    super(message);
    this.name = 'AuthError';
  }
}

export interface SessionUser extends Actor {
  email: string;
  name: string;
  active: boolean;
}

export async function hashPassword(plain: string): Promise<string> {
  // async, so a caller awaiting this gets a rejection rather than a synchronous
  // throw. A Promise-returning function that sometimes throws before returning
  // is a trap for every caller that wraps it in .catch().
  const min = minPasswordLength();
  if (plain.length < min) {
    throw new Error(`Password must be at least ${min} characters`);
  }
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/**
 * A password for a seeded account. Printed once, never stored in a file.
 * Base64url of 24 random bytes — long enough that nobody is tempted to reuse it.
 */
export function generatePassword(): string {
  return randomBytes(24).toString('base64url');
}

function requireSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret === 'CHANGE_ME_GENERATE_A_RANDOM_SECRET') {
    throw new Error(
      'JWT_SECRET is not set. Refusing to start with a default or missing signing secret.',
    );
  }
  return secret;
}

export function issueToken(user: SessionUser): string {
  return jwt.sign(
    { sub: user.id, role: user.role, email: user.email, name: user.name },
    requireSecret(),
    { expiresIn: process.env.JWT_EXPIRES_IN ?? '8h' },
  );
}

/**
 * Verify a token and return the actor.
 *
 * The role is taken from the token, which is signed by us — but the caller must
 * still confirm the user is active on sensitive operations, since a token
 * issued before an offboarding is otherwise valid until it expires.
 */
export function verifyToken(token: string): SessionUser {
  try {
    const payload = jwt.verify(token, requireSecret()) as jwt.JwtPayload;
    return {
      id: String(payload.sub),
      role: String(payload.role),
      email: String(payload.email ?? ''),
      name: String(payload.name ?? ''),
      active: true,
    };
  } catch {
    throw new AuthError('Session expired or invalid');
  }
}

/** Extract a bearer token from an Authorization header. */
export function bearerToken(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const [scheme, value] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !value) return undefined;
  return value;
}

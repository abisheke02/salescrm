/**
 * api/auth.ts - Login and the session middleware every protected route uses.
 *
 * Closes the gap flagged in SESSION_HANDOFF: RBAC assumed an identity nothing
 * actually produced.
 *
 * Login is deliberately boring and slow to probe:
 *   - Same error message for unknown email and wrong password.
 *   - A password comparison runs even when the user does not exist, so response
 *     time does not reveal which case it was.
 *   - Inactive accounts fail the same way. An offboarded person learns nothing.
 */

import { Router, type NextFunction, type Request, type Response } from 'express';
import { query } from '../db/index.js';
import {
  AuthError,
  bearerToken,
  issueToken,
  verifyPassword,
  verifyToken,
  type SessionUser,
} from '../services/auth.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      actor?: SessionUser;
    }
  }
}

export const authRouter: Router = Router();

/** A bcrypt hash of a value nobody knows, to equalise timing on unknown users. */
const DUMMY_HASH = '$2a$12$C6UzMDM.H6dfI/f/IKcEe.uBpVZ.wUlU6ZDlvEPZ8Uu0jFAcHW7Km';

authRouter.post('/login', async (req, res, next) => {
  try {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');

    if (!email || !password) throw new AuthError();

    const result = await query<{
      id: string;
      email: string;
      name: string;
      role: string;
      password_hash: string;
      active: boolean;
    }>('SELECT id, email, name, role, password_hash, active FROM users WHERE email = $1', [
      email,
    ]);

    const user = result.rows[0];

    // Always run a comparison, even with no user, so timing does not leak.
    const ok = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);

    if (!user || !ok || !user.active) throw new AuthError();

    await query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
    await query(
      `INSERT INTO audit_log (actor_id, actor_name, action, summary)
       VALUES ($1, $2, 'login', $3)`,
      [user.id, user.name, `${user.email} signed in`],
    );

    const session: SessionUser = {
      id: user.id,
      role: user.role,
      email: user.email,
      name: user.name,
      active: user.active,
    };

    res.json({ token: issueToken(session), user: session });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json(req.actor);
});

/**
 * Session middleware. Applied at the router so a new route cannot forget to
 * opt in — the failure mode of per-route auth is a route that silently has none.
 */
export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = bearerToken(req.headers.authorization);
    if (!token) throw new AuthError('Authentication required');
    const claims = verifyToken(token);

    // The token proves who they are; the database says what they may do NOW.
    // Without this re-read, a deactivated user or a changed role keeps the old
    // access until the token expires (up to 8 hours).
    const row = await query<{ role: string; name: string; email: string; active: boolean }>(
      'SELECT role, name, email, active FROM users WHERE id = $1',
      [claims.id],
    );
    const user = row.rows[0];
    if (!user || !user.active) throw new AuthError('Session expired or invalid');

    req.actor = { id: claims.id, role: user.role, email: user.email, name: user.name, active: true };
    next();
  } catch (err) {
    next(err);
  }
}

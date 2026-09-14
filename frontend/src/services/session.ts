/**
 * services/session.ts - Who is signed in.
 *
 * Replaces the "Acting as" dropdown, which was a demo prop: it let anyone
 * become an admin by choosing it from a menu. The role now comes from a signed
 * token the server issued, and the server checks it on every request regardless
 * of what the browser believes.
 *
 * The token lives in localStorage. That is a deliberate, known trade-off: it
 * survives a refresh, but any script running on this origin can read it. The
 * safer option is an httpOnly cookie, which needs CSRF protection and a
 * same-site deployment to be worth it. Revisit before production - it is
 * written up in docs/SESSION_HANDOFF.md.
 */

export interface SessionUser {
  id: string;
  role: string;
  name: string;
  email: string;
}

const KEY = 'crm.session';

interface StoredSession {
  token: string;
  user: SessionUser;
}

function read(): StoredSession | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as StoredSession) : null;
  } catch {
    return null;
  }
}

export function saveSession(token: string, user: SessionUser): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ token, user }));
  } catch {
    /* a private window still works for this tab */
  }
}

export function clearSession(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

export function getToken(): string | null {
  return read()?.token ?? null;
}

export function getUser(): SessionUser | null {
  return read()?.user ?? null;
}

export function isSignedIn(): boolean {
  return getToken() !== null;
}

/**
 * The acting user, for the UI's own permission checks.
 *
 * These checks only decide what to SHOW. Every one of them is enforced again
 * on the server, which is the half that counts.
 */
export function getActor(): SessionUser {
  return (
    getUser() ?? { id: '', role: 'viewer', name: 'Signed out', email: '' }
  );
}

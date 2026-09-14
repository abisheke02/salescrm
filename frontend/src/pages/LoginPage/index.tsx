/**
 * pages/LoginPage/ - Sign in.
 *
 * Replaces the "Acting as" dropdown that let anyone pick a role from a menu.
 *
 * The error message is deliberately the same whether the email is unknown or
 * the password is wrong. The server already refuses to distinguish the two, and
 * echoing a more helpful message here would undo that.
 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessage } from '../../services/api';
import { request } from '../../services/http';
import { saveSession, type SessionUser } from '../../services/session';

export default function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await request<{ token: string; user: SessionUser }>('/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      saveSession(result.token, result.user);
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={handleSubmit}>
        <div className="login-brand">
          <strong>VisionNex CRM</strong>
          <span>Sign in to continue</span>
        </div>

        {error && <div className="banner error">{error}</div>}

        <div className="form-field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            value={email}
            autoComplete="username"
            autoFocus
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>

        <div className="form-field">
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            value={password}
            autoComplete="current-password"
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>

        <button
          className="btn btn-primary"
          type="submit"
          disabled={busy || !email || !password}
          style={{ width: '100%', justifyContent: 'center', marginTop: 4 }}
        >
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}

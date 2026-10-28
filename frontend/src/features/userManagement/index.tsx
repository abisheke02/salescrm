/**
 * features/userManagement/ - Add users, change roles, deactivate, reset passwords.
 *
 * Administrators only (the server enforces it; the sidebar link is a courtesy).
 * A password the SERVER generated is shown once, here, and not kept anywhere.
 */

import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, isApiError, session } from '../../services/api';
import type { ManagedUser } from '../../types';

const ROLES = ['admin', 'manager', 'agent'];

export default function UserManagementPage() {
  const me = session.getActor();
  const [rows, setRows] = useState<ManagedUser[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [secret, setSecret] = useState<{ who: string; password: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState({ name: '', email: '', role: 'agent', password: '' });

  const load = useCallback(() => {
    api
      .listManagedUsers()
      .then(setRows)
      .catch((err) => setError(errorMessage(err)));
  }, []);

  useEffect(load, [load]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    setFieldErrors({});
    try {
      await action();
      load();
    } catch (err) {
      if (isApiError(err) && err.fields) setFieldErrors(err.fields);
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const result = await api.createManagedUser({
        name: form.name,
        email: form.email,
        role: form.role,
        ...(form.password ? { password: form.password } : {}),
      });
      if (result.generatedPassword) {
        setSecret({ who: result.user.email, password: result.generatedPassword });
      } else {
        setNotice(`Added ${result.user.email}.`);
      }
      setForm({ name: '', email: '', role: 'agent', password: '' });
      setAdding(false);
    });
  };

  const change = (user: ManagedUser, patch: { role?: string; active?: boolean }) =>
    run(async () => {
      await api.updateManagedUser(user.id, patch);
      setNotice(`Updated ${user.email}.`);
    });

  const reset = (user: ManagedUser) => {
    if (!window.confirm(`Reset the password for ${user.email}? Their current password stops working.`)) return;
    void run(async () => {
      const result = await api.resetManagedPassword(user.id);
      if (result.generatedPassword) setSecret({ who: user.email, password: result.generatedPassword });
    });
  };

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>Users</h1>
          <p>Who can sign in, and what they can do. Changes apply on their next click.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setAdding((v) => !v)}>
          {adding ? 'Cancel' : 'Add user'}
        </button>
      </div>

      {error && <div className="banner error">{error}</div>}
      {notice && <div className="banner info">{notice}</div>}
      {secret && (
        <div className="banner info">
          <strong>Password for {secret.who}:</strong> <code>{secret.password}</code>
          <div style={{ marginTop: 4 }}>
            Copy it now and send it to them. It is not stored and cannot be shown again.{' '}
            <button className="btn btn-sm" onClick={() => setSecret(null)}>
              Done
            </button>
          </div>
        </div>
      )}

      {adding && (
        <form className="card card-pad" onSubmit={add} style={{ marginBottom: 16 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <label>
              Name
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
              {fieldErrors.name && <small className="error-text">{fieldErrors.name}</small>}
            </label>
            <label>
              Email
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                required
              />
              {fieldErrors.email && <small className="error-text">{fieldErrors.email}</small>}
            </label>
            <label>
              Role
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
              {fieldErrors.role && <small className="error-text">{fieldErrors.role}</small>}
            </label>
            <label>
              Password (leave empty to generate one)
              <input
                type="text"
                autoComplete="off"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
              {fieldErrors.password && <small className="error-text">{fieldErrors.password}</small>}
            </label>
          </div>
          <div style={{ marginTop: 12 }}>
            <button className="btn btn-primary" disabled={busy}>
              Create user
            </button>
          </div>
        </form>
      )}

      <div className="card card-pad">
        {rows === null && !error && <div className="muted">Loading...</div>}
        {rows !== null && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Last sign-in</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => {
                  const self = u.id === me.id;
                  return (
                    <tr key={u.id} style={u.active ? undefined : { opacity: 0.6 }}>
                      <td>
                        {u.name}
                        {self && (
                          <span className="chip" style={{ marginLeft: 6 }}>
                            you
                          </span>
                        )}
                      </td>
                      <td>{u.email}</td>
                      <td>
                        <select
                          value={u.role}
                          disabled={busy || self}
                          title={self ? 'You cannot change your own role' : undefined}
                          onChange={(e) => void change(u, { role: e.target.value })}
                        >
                          {ROLES.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>{u.active ? 'Active' : 'Deactivated'}</td>
                      <td>{u.last_login_at ? new Date(u.last_login_at).toLocaleString() : 'Never'}</td>
                      <td>
                        <span style={{ display: 'inline-flex', gap: 4 }}>
                          <button className="btn btn-sm" disabled={busy} onClick={() => reset(u)}>
                            Reset password
                          </button>
                          <button
                            className="btn btn-sm"
                            disabled={busy || self}
                            title={self ? 'You cannot deactivate yourself' : undefined}
                            onClick={() => void change(u, { active: !u.active })}
                          >
                            {u.active ? 'Deactivate' : 'Reactivate'}
                          </button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

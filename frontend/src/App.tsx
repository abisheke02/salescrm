/**
 * App.tsx - Application shell.
 *
 * The sidebar is built from the loaded entity configs. Adding a YAML file adds
 * a nav item, a list page, a kanban, a detail page and a public form with no
 * change to this file.
 *
 * The role switcher is DEMO ONLY - it stands in for real auth so RBAC behaviour
 * is visible. It is replaced in Phase 1; a client must never be able to change
 * their own role from the UI.
 */

import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AppearanceMenu } from './components/AppearanceMenu';
import { api, session } from './services/api';
import type { EntityConfig } from './types';

export default function App() {
  const [entities, setEntities] = useState<EntityConfig[]>([]);
  const location = useLocation();
  const navigate = useNavigate();

  const actor = session.getActor();

  useEffect(() => {
    // Which entities a role may even see is decided by the server.
    api.listEntities().then(setEntities).catch(() => setEntities([]));
  }, []);

  function signOut() {
    session.signOut();
    navigate('/login', { replace: true });
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <strong>VisionNex CRM</strong>
          <span>Config-driven · v0.1 scaffold</span>
        </div>

        <nav className="nav-group">
          <div className="nav-label">Entities</div>
          {entities.map((entity) => (
            <NavLink
              key={entity.key}
              to={`/${entity.key}`}
              className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
            >
              <span>{entity.labelPlural}</span>
              <span className="count">v{entity.version}</span>
            </NavLink>
          ))}
          {entities.length === 0 && (
            <div className="nav-item muted">No entities readable by this role</div>
          )}
        </nav>

        <nav className="nav-group">
          <div className="nav-label">Workspace</div>
          <NavLink
            to="/reports"
            className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
          >
            Reports
          </NavLink>
          <NavLink
            to="/forms"
            className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
          >
            Forms
          </NavLink>
          <NavLink
            to="/broadcasts"
            className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
          >
            Broadcasts
          </NavLink>
          <NavLink
            to="/integrations"
            className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
          >
            Integrations
          </NavLink>
          <NavLink
            to="/admin"
            className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
          >
            Admin
          </NavLink>
        </nav>

        <nav className="nav-group">
          <div className="nav-label">Live public forms</div>
          {entities
            .filter((entity) => entity.publicForm?.enabled)
            .map((entity) => (
              // Opens in a new tab: this is the customer-facing page, outside the
              // CRM layout, so opening it in place would strand you with no way back.
              <Link
                key={entity.key}
                to={`/f/${entity.key}`}
                target="_blank"
                rel="noopener noreferrer"
                className="nav-item"
                title={`Open the public ${entity.label} form in a new tab`}
              >
                <span>{entity.label}</span>
                <span className="count" aria-label="opens in a new tab">↗</span>
              </Link>
            ))}
        </nav>

        <div style={{ marginTop: 'auto', padding: '0 8px', fontSize: 11, color: 'var(--text-3)' }}>
          Mock API · sandbox data only
        </div>
      </aside>

      <div className="main">
        <div className="topbar">
          <div className="muted" style={{ fontSize: 12.5 }}>
            {location.pathname}
          </div>
          <div className="who">
            <AppearanceMenu />
            <span>
              {actor.name} · <strong>{actor.role}</strong>
            </span>
            {actor.role === 'agent' && <span className="chip">sees only their own</span>}
            <button className="btn btn-sm" onClick={signOut}>
              Sign out
            </button>
          </div>
        </div>

        <Outlet />
      </div>
    </div>
  );
}

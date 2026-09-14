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
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { AppearanceMenu } from './components/AppearanceMenu';
import { api, session } from './services/api';
import type { EntityConfig, User } from './types';

export default function App() {
  const [entities, setEntities] = useState<EntityConfig[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [actorId, setActorId] = useState(session.getActor().id);
  const location = useLocation();

  useEffect(() => {
    api.listUsers().then(setUsers);
  }, []);

  // Re-read the entity list when the acting role changes: `read` permission
  // decides which entities are even visible.
  useEffect(() => {
    api.listEntities().then(setEntities);
  }, [actorId]);

  function switchActor(id: string) {
    session.setActor(id);
    setActorId(id);
    // Force the current page to refetch under the new role.
    window.dispatchEvent(new Event('actor-changed'));
  }

  const actor = users.find((u) => u.id === actorId);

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
            <span>Acting as</span>
            <select
              value={actorId}
              onChange={(e) => switchActor(e.target.value)}
              style={{ width: 'auto' }}
            >
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.name} — {user.role}
                </option>
              ))}
            </select>
            {actor?.role === 'agent' && <span className="chip">scope: own</span>}
          </div>
        </div>

        <Outlet key={actorId} />
      </div>
    </div>
  );
}

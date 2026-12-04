/**
 * App.tsx - Application shell.
 *
 * The sidebar comes from the server (backend/src/config/navigation.yaml),
 * already filtered for the signed-in role. Adding an entity YAML adds a nav
 * item, a list page, a kanban, a detail page and a public form with no change
 * to this file.
 *
 * The role switcher is DEMO ONLY - it stands in for real auth so RBAC behaviour
 * is visible. It is replaced in Phase 1; a client must never be able to change
 * their own role from the UI.
 */

import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AppearanceMenu } from './components/AppearanceMenu';
import { InstallButton } from './components/InstallButton';
import { api, session } from './services/api';
import type { NavGroup } from './types';

export default function App() {
  const [groups, setGroups] = useState<NavGroup[]>([]);
  // Phones: the sidebar is a slide-out menu, closed until the ☰ button opens it.
  const [navOpen, setNavOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setNavOpen(false), [location.pathname, location.search]);
  const navigate = useNavigate();

  const actor = session.getActor();

  useEffect(() => {
    // Which links a role sees is decided by the server.
    api.getNavigation().then(setGroups).catch(() => setGroups([]));
  }, []);

  function signOut() {
    session.signOut();
    navigate('/login', { replace: true });
  }

  return (
    <div className={`app${navOpen ? ' nav-open' : ''}`}>
      {navOpen && <div className="nav-backdrop" onClick={() => setNavOpen(false)} aria-hidden="true" />}
      <aside className="sidebar" id="app-sidebar">
        <div className="brand">
          <strong>VisionNex CRM</strong>
        </div>

        {groups.map((group) => (
          <nav className="nav-group" key={group.label}>
            <div className="nav-label">{group.label}</div>
            {group.links.map((link) =>
              link.external ? (
                // Opens in a new tab: this is the customer-facing page, outside the
                // CRM layout, so opening it in place would strand you with no way back.
                <Link
                  key={link.path}
                  to={link.path}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="nav-item"
                  title={`Open ${link.label} in a new tab`}
                >
                  <span>{link.label}</span>
                  <span className="count" aria-label="opens in a new tab">↗</span>
                </Link>
              ) : (
                <NavLink
                  key={link.path}
                  to={link.path}
                  className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
                >
                  {link.label}
                </NavLink>
              ),
            )}
          </nav>
        ))}
        {groups.length === 0 && <div className="nav-item muted">Nothing available to this role</div>}

        <div style={{ marginTop: 'auto', padding: '0 8px', fontSize: 11, color: 'var(--text-3)' }}>
          Mock API · sandbox data only
        </div>
      </aside>

      <div className="main">
        <div className="topbar">
          <button
            type="button"
            className="btn btn-sm nav-toggle"
            aria-label={navOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={navOpen}
            aria-controls="app-sidebar"
            onClick={() => setNavOpen((o) => !o)}
          >
            ☰
          </button>
          {/* A page can put its title here (components/TopbarTitle). */}
          <div id="topbar-title" className="topbar-title" />
          <div className="who">
            <InstallButton />
            <AppearanceMenu />
            <span className="who-name">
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

/**
 * main.tsx - Entry point and routes.
 *
 * Note there is exactly ONE record route pair for every entity type:
 * /:entityKey and /:entityKey/:id. No per-entity route, ever.
 */

import React from 'react';
import ReactDOM from 'react-dom/client';
import {
  createBrowserRouter,
  Navigate,
  RouterProvider,
} from 'react-router-dom';
import App from './App';
import { ThemeProvider } from './hooks/useTheme';
import { ToastProvider } from './components/Toast';
import EntityListPage from './pages/EntityListPage';
import RecordDetailPage from './pages/RecordDetailPage';
import AdminPage from './pages/admin';
import ReportsPage from './features/reports';
import IntegrationsPage from './features/integrations';
import FormsPage from './features/forms';
import BroadcastsPage from './features/broadcasts';
import WebsiteApiPage from './features/websiteApi';
import PublicFormPage from './features/publicForms';
import DashboardPage from './features/dashboard';
import FollowUpsPage from './features/followups';
import ConnectionsPage from './features/connections';
import WebsiteLeadsPage from './features/websiteLeads';
import UserManagementPage from './features/userManagement';
import LoginPage from './pages/LoginPage';
import { RequireAuth } from './components/RequireAuth';
import './index.css';

const router = createBrowserRouter([
  {
    // Public forms sit OUTSIDE the authenticated shell - no nav, no session,
    // no CRM data reachable from that bundle.
    path: '/f/:entityKey',
    element: <PublicFormPage />,
  },
  {
    // Signing in is public; everything inside the shell is not.
    path: '/login',
    element: <LoginPage />,
  },
  {
    path: '/',
    element: (
      <RequireAuth>
        <App />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <Navigate to="/dashboard" replace /> },
      { path: 'dashboard', element: <DashboardPage /> },
      { path: 'followups', element: <FollowUpsPage /> },
      { path: 'website-leads', element: <WebsiteLeadsPage /> },
      { path: 'user-management', element: <UserManagementPage /> },
      { path: 'reports', element: <ReportsPage /> },
      { path: 'admin', element: <AdminPage /> },
      { path: 'integrations', element: <IntegrationsPage /> },
      { path: 'forms', element: <FormsPage /> },
      { path: 'broadcasts', element: <BroadcastsPage /> },
      { path: 'integrations/website', element: <WebsiteApiPage /> },
      { path: 'connections', element: <ConnectionsPage /> },
      { path: ':entityKey', element: <EntityListPage /> },
      { path: ':entityKey/:id', element: <RecordDetailPage /> },
    ],
  },
]);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </ThemeProvider>
  </React.StrictMode>,
);

// Installable app: register the service worker (public/sw.js) in the built app
// only - in development it would serve stale files over Vite's hot reload.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* not https, or blocked: the CRM still works as a website */
    });
  });
}

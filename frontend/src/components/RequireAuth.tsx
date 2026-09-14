/**
 * components/RequireAuth.tsx - Keeps the app behind a sign-in.
 *
 * This is a convenience, not a security control. It decides what to RENDER;
 * every request is authorised again by the server, which is the half that
 * counts. Someone who deletes the token check in their browser gets an empty
 * app and a string of 401s, not data.
 */

import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { isSignedIn } from '../services/session';

export function RequireAuth({ children }: { children: ReactNode }) {
  const location = useLocation();

  if (!isSignedIn()) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  return <>{children}</>;
}

/**
 * services/http.ts - The real API client.
 *
 * Every network call goes through here: one place for the bearer token, one
 * place for error shape, one place for the 401 handling.
 *
 * Requests go to a relative /api path and Vite proxies them to the backend in
 * development (see vite.config.ts). That keeps the browser on one origin, so
 * there is no CORS configuration to get wrong in dev and none to forget in
 * production.
 */

import type { ApiError, CrmRecord } from '../types';
import { clearSession, getToken } from './session';

const BASE = '/api';

/** Raised for any non-2xx. Carries the server's own message and field errors. */
function toApiError(status: number, body: unknown): ApiError {
  const payload = (body ?? {}) as { message?: string; fields?: Record<string, string> };
  return {
    status,
    message: payload.message ?? `Request failed (${status})`,
    fields: payload.fields,
  };
}

export async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; query?: Record<string, unknown> } = {},
): Promise<T> {
  const url = new URL(`${BASE}${path}`, window.location.origin);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    url.searchParams.set(key, String(value));
  }

  const token = getToken();
  const response = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  // A 401 from the sign-in call itself means wrong credentials, not an expired
  // session: let it fall through and show the server's own message.
  if (response.status === 401 && path !== '/auth/login') {
    // The token is gone or expired. Clear it and send them back to sign in,
    // rather than leaving the app in a half-authenticated state.
    clearSession();
    if (!window.location.pathname.startsWith('/login')) {
      window.location.assign('/login');
    }
    throw toApiError(401, { message: 'Your session has expired. Please sign in again.' });
  }

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  const body = text ? JSON.parse(text) : null;

  if (!response.ok) throw toApiError(response.status, body);
  return body as T;
}

/**
 * The server returns snake_case columns; the UI's CrmRecord is camelCase for
 * the two engine fields. Translating in one place beats renaming either side.
 */
interface ServerRecord {
  id: string;
  entity_key: string;
  entity_version: number;
  full_name: string | null;
  phone: string | null;
  email: string | null;
  source: string | null;
  status: string | null;
  owner_id: string | null;
  next_follow_up: string | null;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  links?: CrmRecord['links'];
}

export function toRecord(row: ServerRecord): CrmRecord {
  return {
    id: row.id,
    entityKey: row.entity_key,
    entityVersion: row.entity_version,
    full_name: row.full_name ?? '',
    phone: row.phone ?? '',
    email: row.email ?? undefined,
    source: row.source ?? '',
    status: row.status ?? '',
    owner_id: row.owner_id,
    next_follow_up: row.next_follow_up,
    data: row.data ?? {},
    created_at: row.created_at,
    updated_at: row.updated_at,
    links: row.links ?? {},
  };
}

export type { ServerRecord };

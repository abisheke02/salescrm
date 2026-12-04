/**
 * services/adLeads.ts - Leads filled inside an ad (Google lead forms, Meta Instant
 * Forms) turned into the same Enquiry fields a website lead uses.
 *
 * Each platform names its answers its own way, and custom questions are free text.
 * The standard ones (name, phone, email, company, city) map to fields; every other
 * answer is kept, question and answer, in the notes, so nothing the person typed
 * is lost. The result goes through leadCapture.ingest() like a website lead: same
 * validation, duplicate check, routing, delivery log, and the Ads channel.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { resolveKey, touchLastUsed, type KeyRow } from './apiKeys.js';
import { alreadyDelivered, ingest, logDelivery, type IngestResult } from './leadCapture.js';

/** Indian numbers arrive as +91 98765 43210, 098765 43210, 9876543210...: keep +91XXXXXXXXXX or the digits. */
export function adPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return digits;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return raw.trim().startsWith('+') ? `+${digits}` : digits;
}

interface Answers {
  name?: string;
  first?: string;
  last?: string;
  phone?: string;
  email?: string;
  company?: string;
  city?: string;
  other: [string, string][];
}

function toLead(a: Answers, form: 'google_form' | 'meta_form', extra: string[], campaign: string): Record<string, string> {
  const fullName = (a.name || [a.first, a.last].filter(Boolean).join(' ')).trim();
  const notes = [
    ...a.other.map(([q, v]) => `${q}: ${v}`),
    ...extra,
  ].filter(Boolean).join('\n');
  const p: Record<string, string> = {
    full_name: fullName.slice(0, 120),
    phone: a.phone ? adPhone(a.phone) : '',
    email: (a.email ?? '').trim().slice(0, 150),
    company: (a.company ?? '').trim().slice(0, 150),
    city: (a.city ?? '').trim().slice(0, 80),
    website_form: form,
    ad_click: form === 'google_form' ? 'google' : 'meta',
    utm_campaign: campaign.slice(0, 300),
    notes: notes.slice(0, 5000),
  };
  for (const k of Object.keys(p)) if (!p[k]) delete p[k];
  return p;
}

// --- Google Ads lead form extensions -------------------------------------------

export interface GoogleLead {
  lead_id?: string;
  form_id?: number | string;
  campaign_id?: number | string;
  adgroup_id?: number | string;
  google_key?: string;
  is_test?: boolean;
  user_column_data?: { column_id?: string; column_name?: string; string_value?: string }[];
}

const GOOGLE_COLUMNS: Record<string, keyof Omit<Answers, 'other'>> = {
  FULL_NAME: 'name',
  FIRST_NAME: 'first',
  LAST_NAME: 'last',
  PHONE_NUMBER: 'phone',
  EMAIL: 'email',
  WORK_EMAIL: 'email',
  COMPANY_NAME: 'company',
  CITY: 'city',
};

export function googleToLead(body: GoogleLead): Record<string, string> {
  const a: Answers = { other: [] };
  for (const col of body.user_column_data ?? []) {
    const value = (col.string_value ?? '').trim();
    if (!value) continue;
    const slot = GOOGLE_COLUMNS[(col.column_id ?? '').toUpperCase()];
    if (slot && !a[slot]) a[slot] = value;
    else a.other.push([col.column_name || col.column_id || 'Answer', value]);
  }
  return toLead(
    a,
    'google_form',
    [
      body.is_test ? 'TEST lead sent from Google Ads.' : '',
      `Google lead form ${body.form_id ?? ''}, campaign ${body.campaign_id ?? ''}, lead ${body.lead_id ?? ''}`,
    ],
    body.campaign_id ? `google-${body.campaign_id}` : '',
  );
}

// --- Meta Instant Forms ----------------------------------------------------------

export interface MetaLead {
  id?: string;
  form_id?: string;
  ad_id?: string;
  campaign_id?: string;
  campaign_name?: string;
  is_organic?: boolean;
  field_data?: { name?: string; values?: string[] }[];
}

const META_FIELDS: Record<string, keyof Omit<Answers, 'other'>> = {
  full_name: 'name',
  first_name: 'first',
  last_name: 'last',
  phone_number: 'phone',
  phone: 'phone',
  email: 'email',
  work_email: 'email',
  company_name: 'company',
  company: 'company',
  city: 'city',
};

export function metaToLead(lead: MetaLead): Record<string, string> {
  const a: Answers = { other: [] };
  for (const f of lead.field_data ?? []) {
    const value = (f.values ?? []).join(', ').trim();
    if (!value) continue;
    const slot = META_FIELDS[(f.name ?? '').toLowerCase()];
    if (slot && !a[slot]) a[slot] = value;
    else a.other.push([(f.name ?? 'Answer').replace(/_/g, ' '), value]);
  }
  return toLead(
    a,
    'meta_form',
    [
      lead.is_organic ? 'Filled without an ad (organic).' : '',
      `Meta lead form ${lead.form_id ?? ''}, ad ${lead.ad_id ?? ''}, lead ${lead.id ?? ''}`,
    ],
    lead.campaign_name || (lead.campaign_id ? `meta-${lead.campaign_id}` : ''),
  );
}

// --- Shared: one ad lead into the CRM -------------------------------------------


/**
 * The capture key an ad platform delivers under. It must be a secret key without
 * signing: Google and Meta cannot add our X-Signature header.
 */
export async function adKey(presented: unknown): Promise<{ key: KeyRow } | { error: string }> {
  const key = typeof presented === 'string' ? await resolveKey(presented) : null;
  if (!key || key.status === 'revoked') return { error: 'Missing, unknown or revoked key.' };
  if (key.kind !== 'secret') return { error: 'Use a secret key (sk_live_...), not a publishable one.' };
  if (key.require_signature) {
    return { error: 'This key requires a signature, which Google and Meta cannot send. Create a secret key with signing off for ad lead forms.' };
  }
  return { key };
}

/** Store one ad lead (once per platform lead id) and log it. */
export async function deliverAdLead(
  key: KeyRow,
  leadId: string,
  payload: Record<string, string>,
  origin: string,
  ip: string,
): Promise<IngestResult> {
  const idempotencyKey = leadId ? leadId.slice(0, 128) : null;
  const base = { keyId: key.id, targetEntity: key.target_entity, origin, ip, payload, idempotencyKey };
  if (idempotencyKey && (await alreadyDelivered(key.id, idempotencyKey))) {
    const error = 'This ad lead was already received.';
    await logDelivery({ ...base, outcome: 'duplicate', httpStatus: 200, error });
    return { outcome: 'duplicate', httpStatus: 200, error };
  }
  const result = await ingest(key, payload);
  if (result.outcome === 'accepted' || result.outcome === 'duplicate') await touchLastUsed(key.id);
  await logDelivery({ ...base, ...result, recordId: result.recordId ?? null });
  return result;
}

// --- Meta: webhook signature and fetching the lead -------------------------------

export const metaSettings = () => ({
  appSecret: process.env.META_APP_SECRET?.trim() ?? '',
  verifyToken: process.env.META_VERIFY_TOKEN?.trim() ?? '',
  pageToken: process.env.META_PAGE_TOKEN?.trim() ?? '',
  captureKey: process.env.META_CAPTURE_KEY?.trim() ?? '',
  graphUrl: (process.env.META_GRAPH_URL?.trim() || 'https://graph.facebook.com/v21.0').replace(/\/$/, ''),
});

/** X-Hub-Signature-256: "sha256=" + hex HMAC of the exact body bytes with the app secret. */
export function metaSignatureOk(appSecret: string, header: string | undefined, rawBody: Buffer): boolean {
  if (!appSecret || !header?.startsWith('sha256=')) return false;
  const given = Buffer.from(header.slice(7), 'hex');
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** The webhook only carries the lead id; the answers are fetched with the Page token. */
export async function fetchMetaLead(leadgenId: string): Promise<MetaLead> {
  const s = metaSettings();
  const url = `${s.graphUrl}/${encodeURIComponent(leadgenId)}?fields=id,created_time,field_data,form_id,ad_id,campaign_id,is_organic&access_token=${encodeURIComponent(s.pageToken)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  const body = (await res.json().catch(() => ({}))) as MetaLead & { error?: { message?: string } };
  if (!res.ok) throw new Error(body.error?.message ?? `Meta answered ${res.status}`);
  return body;
}

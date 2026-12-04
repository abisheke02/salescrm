/**
 * services/hqSync.ts - Sends every deal (opportunity) to VisionNex HQ.
 *
 * HQ is the company overview: it hears about a client once there is a deal - a
 * converted enquiry, or a deal entered here for an offline client - and then about
 * every change to that deal (stage, value, dates), until it is won or lost. Open
 * enquiries never leave the CRM.
 *
 * How
 *   - crud.ts calls queueForHq() after each create / update / delete. An opportunity
 *     queues itself; an account or contact queues the deals linked to it (a renamed
 *     company must not stay misspelt in HQ).
 *   - The hq_outbox row is sent at once and, if that fails, by the worker every
 *     minute: after 1, 5, 30 minutes, then 1, 2, 4, 8, 12 hours, then it stops and
 *     the admin sees why (GET /api/admin/connections).
 *   - HQ upserts by the CRM deal id, so a resend never makes a second deal.
 *   - A refusal a retry cannot fix (bad key, 4xx) stops at once, with HQ's reason.
 *
 * Settings (backend/.env); either unset = sync off and nothing is queued:
 *   HQ_DEALS_URL=https://<hq>/api/integrations/<slug>/deals
 *   HQ_API_KEY=<key from HQ Admin → Integrations>
 */

import { query } from '../db/index.js';

const SYNCED_ENTITY = 'opportunity';
const LINKED_ENTITIES = new Set(['account', 'contact']);
const RETRY_MINUTES = [1, 5, 30, 60, 120, 240, 480, 720];
const TIMEOUT_MS = 8000;

function settings(): { url: string; key: string } | null {
  const url = process.env.HQ_DEALS_URL?.trim();
  const key = process.env.HQ_API_KEY?.trim();
  return url && key ? { url, key } : null;
}

export const hqSyncEnabled = (): boolean => settings() !== null;

/**
 * Called by crud.ts after a write. Never throws: a deal must save even when the
 * outbox cannot be written (HQ sync is a copy, not the record).
 */
export async function queueForHq(entityKey: string, recordId: string): Promise<void> {
  if (!hqSyncEnabled()) return;
  try {
    let ids: string[] = [];
    if (entityKey === SYNCED_ENTITY) {
      ids = [recordId];
    } else if (LINKED_ENTITIES.has(entityKey)) {
      const linked = await query<{ id: string }>(
        `SELECT id FROM records WHERE entity_key = $1 AND (data->>$2) = $3`,
        [SYNCED_ENTITY, entityKey, recordId],
      );
      ids = linked.rows.map((r) => r.id);
    }
    for (const id of ids) {
      await query(
        `INSERT INTO hq_outbox (record_id, entity_key, queued_at, attempts, next_try_at)
         VALUES ($1, $2, now(), 0, now())
         ON CONFLICT (record_id) DO UPDATE
           SET queued_at = now(), attempts = 0, next_try_at = now(), sent_at = NULL, last_error = NULL`,
        [id, SYNCED_ENTITY],
      );
      void sendOne(id);
    }
  } catch (err) {
    console.error(`[hq-sync] could not queue ${entityKey} ${recordId}:`, (err as Error).message);
  }
}

interface Row {
  id: string;
  full_name: string | null;
  phone: string | null;
  email: string | null;
  status: string | null;
  owner_id: string | null;
  data: Record<string, unknown>;
  deleted_at: string | null;
}

const str = (v: unknown): string => (v == null ? '' : String(v));
const amount = (v: unknown): number => {
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object' && 'amount' in v) return Number((v as { amount: unknown }).amount) || 0;
  return Number(v) || 0;
};

async function recordById(id: unknown): Promise<Row | null> {
  if (typeof id !== 'string' || !id) return null;
  const r = await query<Row>(
    `SELECT id, full_name, phone, email, status, owner_id, data, deleted_at FROM records WHERE id = $1`,
    [id],
  );
  return r.rows[0] ?? null;
}

/** The deal as HQ's POST /integrations/{slug}/deals expects it. */
export async function dealPayload(id: string): Promise<Record<string, unknown> | null> {
  const deal = await recordById(id);
  if (!deal) return null;
  const d = deal.data ?? {};
  const account = await recordById(d.account);
  const contact = await recordById(d.contact);
  const owner = deal.owner_id
    ? (await query<{ name: string }>(`SELECT name FROM users WHERE id = $1`, [deal.owner_id])).rows[0]?.name ?? ''
    : '';
  const live = (r: Row | null) => (r && !r.deleted_at ? r : null);
  const acc = live(account);
  const con = live(contact);

  return {
    crm_deal_id: deal.id,
    crm_account_id: acc?.id ?? '',
    removed: !!deal.deleted_at,
    deal_name: str(deal.full_name),
    company_name: str(acc?.full_name) || str(d.account_name) || str(con?.full_name) || str(deal.full_name),
    contact_person: str(con?.full_name),
    email: str(con?.email) || str(acc?.email),
    phone: str(con?.phone) || str(acc?.phone),
    city: str(d.city) || str(acc?.data?.city),
    industry: str(d.industry_vertical) || str(acc?.data?.industry_vertical),
    stage: str(deal.status),
    value: amount(d.value),
    currency: str(d.currency) || 'INR',
    probability: d.probability == null || d.probability === '' ? null : Number(d.probability),
    revenue_type: str(d.revenue_type),
    mrr: amount(d.mrr),
    offering: [str(d.service_line), str(d.sub_service)].filter(Boolean).join(' · '),
    source: str(d.source),
    owner_name: owner,
    expected_close_date: str(d.expected_closure_date),
    actual_close_date: str(d.actual_close_date),
    notes: str(d.notes).slice(0, 3000),
  };
}

const passing = (status: number) => status === 408 || status === 429 || status >= 500;
const inFlight = new Set<string>();

/** Send one queued deal now and record the outcome. Never throws. */
export async function sendOne(id: string): Promise<void> {
  const cfg = settings();
  if (!cfg || inFlight.has(id)) return;
  inFlight.add(id);
  let editedMeanwhile = false;
  try {
    const row = (
      await query<{ queued_at: string; attempts: number; sent_at: string | null }>(
        // As text: a JS Date drops the microseconds, and the compare below would never match.
        `SELECT queued_at::text AS queued_at, attempts, sent_at FROM hq_outbox WHERE record_id = $1`,
        [id],
      )
    ).rows[0];
    if (!row || row.sent_at) return;
    const attempts = row.attempts + 1;

    const payload = await dealPayload(id);
    if (!payload) {
      await query(`UPDATE hq_outbox SET sent_at = now(), last_error = 'Deal no longer exists' WHERE record_id = $1`, [id]);
      return;
    }

    let error = '';
    let retry = false;
    let hqId = '';
    try {
      const res = await fetch(cfg.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': cfg.key },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body = (await res.json().catch(() => ({}))) as { deal_id?: string; detail?: unknown };
      if (res.ok) hqId = str(body.deal_id);
      else {
        const detail = typeof body.detail === 'string' ? body.detail : '';
        error = `HQ answered ${res.status}${detail ? `: ${detail}` : ''}`;
        retry = passing(res.status);
      }
    } catch (err) {
      error = (err as Error).name === 'TimeoutError' ? 'HQ did not answer in time' : `Could not reach HQ: ${(err as Error).message}`;
      retry = true;
    }

    if (!error) {
      // Only done if nobody edited the deal while this send was in flight.
      const done = await query(
        `UPDATE hq_outbox SET sent_at = now(), attempts = $2, last_error = NULL, next_try_at = NULL, hq_deal_id = $3
          WHERE record_id = $1 AND queued_at = $4::timestamptz`,
        [id, attempts, hqId || null, row.queued_at],
      );
      editedMeanwhile = done.rowCount === 0;
      return;
    }
    const wait = retry ? RETRY_MINUTES[attempts - 1] : undefined;
    const shown = wait ? error : retry ? `${error} (gave up after ${attempts} tries)` : error;
    console.warn(`[hq-sync] deal ${id}: ${shown}`);
    await query(
      `UPDATE hq_outbox SET attempts = $2, last_error = $3,
         next_try_at = CASE WHEN $4::int IS NULL THEN NULL ELSE now() + make_interval(mins => $4::int) END
       WHERE record_id = $1`,
      [id, attempts, shown.slice(0, 500), wait ?? null],
    );
  } catch (err) {
    console.error(`[hq-sync] deal ${id}:`, (err as Error).message);
  } finally {
    inFlight.delete(id);
    // An edit arrived while this send was out: send the newer version now, not in a minute.
    if (editedMeanwhile) void sendOne(id);
  }
}

/** Every deal there is, queued again: for the first connection, or after fixing the key. */
export async function queueAllDeals(): Promise<number> {
  if (!hqSyncEnabled()) return 0;
  const r = await query(
    `INSERT INTO hq_outbox (record_id, entity_key, queued_at, attempts, next_try_at)
     SELECT id, entity_key, now(), 0, now() FROM records WHERE entity_key = $1 AND deleted_at IS NULL
     ON CONFLICT (record_id) DO UPDATE
       SET queued_at = now(), attempts = 0, next_try_at = now(), sent_at = NULL, last_error = NULL`,
    [SYNCED_ENTITY],
  );
  return r.rowCount ?? 0;
}

export interface OutboxState {
  enabled: boolean;
  sent: number;
  waiting: number;
  failed: number;
  lastSentAt?: string;
  problems: { recordId: string; dealName: string; error: string; nextTryAt: string | null }[];
}

/** For the Connections page: how the HQ link is doing. */
export async function outboxState(): Promise<OutboxState> {
  if (!hqSyncEnabled()) return { enabled: false, sent: 0, waiting: 0, failed: 0, problems: [] };
  const counts = (
    await query<{ sent: string; waiting: string; failed: string; last: string | null }>(
      `SELECT count(*) FILTER (WHERE sent_at IS NOT NULL)::text AS sent,
              count(*) FILTER (WHERE sent_at IS NULL AND next_try_at IS NOT NULL)::text AS waiting,
              count(*) FILTER (WHERE sent_at IS NULL AND next_try_at IS NULL)::text AS failed,
              max(sent_at)::text AS last
         FROM hq_outbox`,
    )
  ).rows[0];
  const problems = await query<{ record_id: string; full_name: string | null; last_error: string; next_try_at: string | null }>(
    `SELECT o.record_id, r.full_name, o.last_error, o.next_try_at::text
       FROM hq_outbox o LEFT JOIN records r ON r.id = o.record_id
      WHERE o.sent_at IS NULL AND o.last_error IS NOT NULL
      ORDER BY o.queued_at DESC LIMIT 20`,
  );
  return {
    enabled: true,
    sent: Number(counts.sent),
    waiting: Number(counts.waiting),
    failed: Number(counts.failed),
    ...(counts.last ? { lastSentAt: counts.last } : {}),
    problems: problems.rows.map((p) => ({
      recordId: p.record_id,
      dealName: p.full_name ?? '(deleted)',
      error: p.last_error,
      nextTryAt: p.next_try_at,
    })),
  };
}

let ticking = false;

/** Every minute: send the deals whose retry time has come. Started by server.ts main(). */
export function startHqSyncWorker(): void {
  if (!hqSyncEnabled()) return;
  setInterval(async () => {
    if (ticking) return;
    ticking = true;
    try {
      const due = await query<{ record_id: string }>(
        `SELECT record_id FROM hq_outbox WHERE sent_at IS NULL AND next_try_at IS NOT NULL AND next_try_at <= now()
          ORDER BY next_try_at LIMIT 50`,
      );
      for (const { record_id } of due.rows) await sendOne(record_id);
    } catch (err) {
      console.error('[hq-sync] worker:', (err as Error).message);
    } finally {
      ticking = false;
    }
  }, 60_000).unref();
}

/**
 * services/consent.ts - Per-contact, per-channel messaging consent.
 *
 * Consent is not a preference field. It is the legal and platform-policy basis
 * for contacting someone at all, and you may have to evidence it to Meta or to
 * a regulator. Record WHEN and HOW, not just a boolean.
 *
 * THE RULE THAT OUTRANKS EVERYTHING: an unsubscribe is permanent. It is checked
 * FIRST, before any opt-in flag. We never clear it; only the contact can opt
 * back in themselves. An import must never resurrect an unsubscribed contact —
 * that is the most common way a business gets reported.
 *
 * The decision logic here is pure so it can be tested without a database. See
 * api/broadcasts.ts for how it is applied at send time.
 */

export type Channel = 'whatsapp' | 'email';

export interface ConsentRecord {
  recordId: string;
  whatsappOptIn: boolean;
  whatsappOptInAt?: string;
  whatsappOptInSource?: string;
  emailOptIn: boolean;
  emailOptInAt?: string;
  unsubscribedAt?: string;
  unsubscribeReason?: string;
}

export interface Contact {
  id: string;
  phone?: string | null;
  email?: string | null;
}

export type ExclusionReason =
  | 'unsubscribed'
  | 'noConsent'
  | 'missingChannel'
  | 'invalidFormat';

export interface SendDecision {
  sendable: boolean;
  reason?: ExclusionReason;
  /** Written for a human reading the delivery log. */
  detail?: string;
}

const PHONE_RE = /^\+?[0-9]{10,15}$/;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * May we message this contact on this channel, right now?
 *
 * Order matters and is deliberate: unsubscribe first, then channel presence,
 * then format, then opt-in. An unsubscribed contact reports as unsubscribed
 * even if their opt-in flag was left true by a bad import.
 */
export function canMessage(
  contact: Contact,
  consent: ConsentRecord | undefined,
  channel: Channel,
): SendDecision {
  if (consent?.unsubscribedAt) {
    return {
      sendable: false,
      reason: 'unsubscribed',
      detail: `Unsubscribed on ${consent.unsubscribedAt.slice(0, 10)}. Never re-included automatically.`,
    };
  }

  const address = channel === 'whatsapp' ? contact.phone : contact.email;
  if (!address) {
    return {
      sendable: false,
      reason: 'missingChannel',
      detail: channel === 'whatsapp' ? 'No phone number on this record.' : 'No email address on this record.',
    };
  }

  const pattern = channel === 'whatsapp' ? PHONE_RE : EMAIL_RE;
  if (!pattern.test(address)) {
    return {
      sendable: false,
      reason: 'invalidFormat',
      detail: `"${address}" is not a valid ${channel === 'whatsapp' ? 'phone number' : 'email address'}.`,
    };
  }

  const optedIn = channel === 'whatsapp' ? consent?.whatsappOptIn : consent?.emailOptIn;
  if (!optedIn) {
    return {
      sendable: false,
      reason: 'noConsent',
      detail:
        channel === 'whatsapp'
          ? 'No WhatsApp opt-in. Meta policy requires opt-in before messaging.'
          : 'No email opt-in.',
    };
  }

  return { sendable: true };
}

export interface AudienceBreakdown {
  matched: number;
  sendable: number;
  excluded: Record<ExclusionReason, number>;
  sendableIds: string[];
}

/** Resolve a contact list against consent for one channel. */
export function resolveAudience(
  contacts: Contact[],
  consent: Map<string, ConsentRecord>,
  channel: Channel,
): AudienceBreakdown {
  const excluded: Record<ExclusionReason, number> = {
    unsubscribed: 0,
    noConsent: 0,
    missingChannel: 0,
    invalidFormat: 0,
  };
  const sendableIds: string[] = [];

  for (const contact of contacts) {
    const decision = canMessage(contact, consent.get(contact.id), channel);
    if (decision.sendable) sendableIds.push(contact.id);
    else excluded[decision.reason!] += 1;
  }

  return {
    matched: contacts.length,
    sendable: sendableIds.length,
    excluded,
    sendableIds,
  };
}

/**
 * Record an opt-in. The SOURCE is stored because what someone agreed to matters
 * as much as that they agreed.
 *
 * An unsubscribed contact is NOT re-opted-in by this. Only an explicit
 * `resubscribe` clears an unsubscribe, and only on the contact's own action.
 */
export function applyOptIn(
  current: ConsentRecord | undefined,
  recordId: string,
  channel: Channel,
  source: string,
  at = new Date().toISOString(),
): ConsentRecord {
  const base: ConsentRecord = current ?? {
    recordId,
    whatsappOptIn: false,
    emailOptIn: false,
  };

  if (base.unsubscribedAt) return base;

  return channel === 'whatsapp'
    ? { ...base, whatsappOptIn: true, whatsappOptInAt: at, whatsappOptInSource: source }
    : { ...base, emailOptIn: true, emailOptInAt: at };
}

/** Record an unsubscribe. Clears every opt-in and is permanent. */
export function applyUnsubscribe(
  current: ConsentRecord | undefined,
  recordId: string,
  reason: string,
  at = new Date().toISOString(),
): ConsentRecord {
  const base: ConsentRecord = current ?? {
    recordId,
    whatsappOptIn: false,
    emailOptIn: false,
  };

  return {
    ...base,
    whatsappOptIn: false,
    emailOptIn: false,
    unsubscribedAt: base.unsubscribedAt ?? at,
    unsubscribeReason: base.unsubscribeReason ?? reason,
  };
}

/**
 * Inbound keywords that mean "stop messaging me".
 *
 * Checked on the whole trimmed message, case-insensitively — not as a substring,
 * or "stop by the gym tomorrow" would unsubscribe a customer.
 */
const STOP_WORDS = new Set(['stop', 'unsubscribe', 'optout', 'opt out', 'cancel', 'quit']);

export function isStopKeyword(message: string): boolean {
  const normalized = message.trim().toLowerCase().replace(/[.!]+$/, '');
  return STOP_WORDS.has(normalized);
}

/**
 * A CSV import may NOT assert consent by default. The importer must ask
 * explicitly and record the basis; absent that, everyone arrives without
 * consent rather than silently opted in.
 */
export function consentFromImport(
  recordId: string,
  claimed: { whatsapp?: boolean; email?: boolean; basis?: string } | undefined,
): ConsentRecord {
  if (!claimed?.basis) {
    return { recordId, whatsappOptIn: false, emailOptIn: false };
  }
  const at = new Date().toISOString();
  return {
    recordId,
    whatsappOptIn: Boolean(claimed.whatsapp),
    whatsappOptInAt: claimed.whatsapp ? at : undefined,
    whatsappOptInSource: claimed.whatsapp ? `import: ${claimed.basis}` : undefined,
    emailOptIn: Boolean(claimed.email),
    emailOptInAt: claimed.email ? at : undefined,
  };
}

/**
 * types/broadcasts.ts - Bulk messaging: WhatsApp broadcasts and bulk email.
 *
 * WHERE THIS SITS. Broadcasts are a separate MODULE inside the same CRM, over
 * the same contact records. Not a separate product, and not part of the lead
 * pipeline:
 *
 *   Pipeline  = one person, over time. Stages, owner, follow-ups.
 *   Broadcast = many people, at once. A batch job with its own lifecycle.
 *
 * They share contacts deliberately. Split the databases and you get two contact
 * lists that drift, unsubscribes that do not sync (a legal problem, not a
 * cosmetic one), and no way to attribute a lead back to the broadcast that
 * produced it.
 *
 * WHATSAPP IS NOT EMAIL. The single most important thing this module has to get
 * right. On the Meta Cloud API you cannot simply blast 1,000 people:
 *
 *   - Outside the 24-hour customer service window, ONLY pre-approved template
 *     messages may be sent. Each template is approved individually by Meta.
 *   - A phone number has a MESSAGING TIER capping unique recipients per rolling
 *     24 hours. New numbers start low and earn their way up.
 *   - Opt-in is required by Meta policy before you message anyone.
 *   - Blocks and reports lower the number's QUALITY RATING, which can cut the
 *     tier or get the number restricted. That is the client's business phone
 *     number, so this is an existential risk to them, not a nuisance to us.
 *
 * Therefore the composer must show the audience against the tier limit, the
 * opt-in count, and the template's approval state BEFORE anyone presses send.
 * A bulk sender that hides these gets the client's number banned.
 *
 * Meta changes these rules and thresholds; treat the numbers here as the shape,
 * and verify current limits against Meta's docs before launch.
 */

export type BroadcastChannel = 'whatsapp' | 'email';

export type BroadcastStatus =
  | 'draft'
  | 'scheduled'
  | 'sending'
  | 'paused'
  | 'sent'
  | 'failed'
  | 'blocked';

// --- templates -------------------------------------------------------------

/** Meta's review outcome for a WhatsApp template. Ours is not the authority. */
export type TemplateApproval = 'approved' | 'pending' | 'rejected' | 'paused';

export interface MessageTemplate {
  id: string;
  channel: BroadcastChannel;
  /** Must match the name approved in Meta Business Manager, exactly. */
  name: string;
  label: string;
  category: 'marketing' | 'utility' | 'authentication';
  language: string;
  approval: TemplateApproval;
  /** Why Meta rejected or paused it. Shown verbatim - it is actionable. */
  approvalDetail?: string;
  /** Body with {{1}}, {{2}} placeholders (WhatsApp) or {{field}} (email). */
  body: string;
  /** Ordered variables; each maps to an entity field at send time. */
  variables: string[];
  /** Email only. */
  subject?: string;
}

// --- audience --------------------------------------------------------------

/** How the recipient list is built. Always a live query, never a frozen list. */
export interface AudienceRule {
  entityKey: string;
  /** Reuse the same filter clauses the list views use. */
  filters: { field: string; operator: string; value?: unknown }[];
  /** Optional saved view to start from. */
  fromView?: string;
}

/**
 * What the audience actually resolves to, computed server-side.
 *
 * The gap between `matched` and `sendable` is the number that matters, and it
 * is the one a naive tool never shows.
 */
export interface AudiencePreview {
  /** Records matching the filters. */
  matched: number;
  /** Of those, how many can legally and technically be messaged. */
  sendable: number;
  /** Why the rest were excluded. Each is a real, separate reason. */
  excluded: {
    noConsent: number;
    unsubscribed: number;
    missingChannel: number;
    invalidFormat: number;
    recentlyMessaged: number;
  };
  /** Sample of who would receive it, for a sanity check before sending. */
  sample: { id: string; name: string; to: string }[];
}

// --- sending limits --------------------------------------------------------

export type QualityRating = 'high' | 'medium' | 'low' | 'unknown';

/**
 * The sending capacity of a channel right now.
 *
 * For WhatsApp this comes from Meta and is not negotiable. Surfacing it is the
 * difference between "your send will take 4 days" and a client wondering why
 * nothing arrived.
 */
export interface SendingLimits {
  channel: BroadcastChannel;
  /** Unique recipients allowed per rolling 24h. null = no hard cap (email). */
  tierLimit: number | null;
  /** Already used in the current window. */
  usedInWindow: number;
  qualityRating: QualityRating;
  /** Set when the number is flagged or restricted by Meta. */
  restriction?: string;
  /** Email only: is the sending domain authenticated. */
  domainAuthenticated?: boolean;
}

// --- broadcast -------------------------------------------------------------

export interface Broadcast {
  id: string;
  name: string;
  channel: BroadcastChannel;
  status: BroadcastStatus;
  templateId: string;
  audience: AudienceRule;
  /** Snapshot of the preview at the time of scheduling. */
  audienceSnapshot?: AudiencePreview;
  scheduledFor?: string;
  startedAt?: string;
  completedAt?: string;
  createdAt: string;
  createdBy: string;
  stats: BroadcastStats;
  /** Present when status is 'blocked' - what must be fixed before sending. */
  blockers?: string[];
  /** How many 24h windows the send will span, given the tier limit. */
  estimatedWindows?: number;
}

export interface BroadcastStats {
  queued: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  /** WhatsApp: blocked/reported by recipient. Email: unsubscribed. */
  optedOut: number;
  bounced?: number;
}

/** One recipient's outcome, for the delivery report. */
export interface DeliveryRow {
  id: string;
  broadcastId: string;
  recordId: string;
  name: string;
  to: string;
  status: 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'skipped';
  at?: string;
  /** Written for a human: what went wrong and what to do. */
  error?: string;
}

// --- consent ---------------------------------------------------------------

/**
 * Consent is per channel, per contact, and it is not a preference - it is the
 * legal and platform-policy basis for contacting someone at all.
 *
 * Recorded with WHEN and HOW, because "we had consent" is a claim you may have
 * to evidence to Meta or to a regulator.
 */
export interface ConsentState {
  recordId: string;
  whatsappOptIn: boolean;
  whatsappOptInAt?: string;
  whatsappOptInSource?: string;
  emailOptIn: boolean;
  emailOptInAt?: string;
  /** Set once and never cleared by us. An opt-out is permanent unless the
   *  contact themselves opts back in. */
  unsubscribedAt?: string;
  unsubscribeReason?: string;
}

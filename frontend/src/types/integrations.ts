/**
 * types/integrations.ts - Third-party connections and form definitions.
 *
 * Two things live here that are easy to conflate, and must not be:
 *
 *   1. NATIVE FORMS - forms we build and host ourselves at /f/:slug. We own the
 *      definition, the rendering and the submission endpoint.
 *
 *   2. EXTERNAL FORMS - forms built inside someone else's product, most
 *      importantly Meta Instant Forms (Lead Ads), which are authored in Meta
 *      Ads Manager. We do NOT create these. We discover them over the Graph
 *      API, import their field definitions, and map those fields onto our
 *      entity fields so a submission on Meta becomes a record here.
 *
 * Anything that tries to "create a Meta form" from our UI is a design error -
 * the Marketing API does not offer that to us, and pretending otherwise builds
 * a button that cannot work.
 */

import type { FieldType } from './index';

// --- providers -------------------------------------------------------------

export type ProviderKey =
  | 'meta-whatsapp'
  | 'meta-lead-ads'
  | 'native-forms'
  | 'incoming-webhook'
  | 'website-api'
  | 'smtp-email'
  | 'google-sheets';

export type ProviderCategory = 'messaging' | 'lead-source' | 'email' | 'data';

export type ConnectionStatus =
  | 'connected'
  | 'disconnected'
  | 'pending_verification'
  | 'error'
  | 'token_expiring';

export type CredentialKind = 'oauth' | 'api_key' | 'webhook_secret' | 'smtp';

/** One field of connection configuration, as declared by a provider manifest. */
export interface ProviderConfigField {
  name: string;
  label: string;
  /** `secret` never leaves the server unmasked. */
  kind: 'text' | 'secret' | 'select' | 'readonly';
  help?: string;
  options?: string[];
  required?: boolean;
}

export interface ProviderManifest {
  key: ProviderKey;
  name: string;
  vendor: string;
  category: ProviderCategory;
  summary: string;
  /** What this connection is allowed to do once live. */
  capabilities: string[];
  credentialKind: CredentialKind;
  configFields: ProviderConfigField[];
  /** True when the provider pushes to us and we must expose a webhook URL. */
  hasWebhook: boolean;
  /** True when this provider can bring leads in and therefore needs mapping. */
  isLeadSource: boolean;
  /** Steps a human must complete outside our product. Honest about the wait. */
  externalSteps?: string[];
  docsUrl?: string;
}

/** A configured connection to a provider. Secrets are stored server-side only. */
export interface Connection {
  id: string;
  provider: ProviderKey;
  label: string;
  status: ConnectionStatus;
  /** Non-secret config values. Secrets appear here MASKED, never in full. */
  config: Record<string, string>;
  webhookUrl?: string;
  scopes?: string[];
  connectedAt?: string;
  lastSyncAt?: string;
  tokenExpiresAt?: string;
  /** Set when status is 'error' or 'pending_verification'. */
  statusDetail?: string;
  recordsIngested?: number;
}

// --- field mapping ---------------------------------------------------------

/**
 * Maps one field on the external side to one field on ours. The CRM side must
 * name a field that actually exists in the target entity config, and that the
 * form is permitted to write.
 */
export interface FieldMapping {
  externalName: string;
  externalLabel: string;
  externalType: string;
  /** Empty string means "not mapped" - the value is dropped, deliberately. */
  crmField: string;
  required?: boolean;
}

/** A form that exists on the external platform, imported read-only. */
export interface ExternalForm {
  id: string;
  provider: ProviderKey;
  connectionId: string;
  name: string;
  /** e.g. the Facebook Page or Instagram account it runs under. */
  context: string;
  status: 'active' | 'archived' | 'draft';
  /** Which CRM entity submissions land in. */
  targetEntity: string;
  mappings: FieldMapping[];
  createdAt: string;
  leadsLast30d: number;
  /** True once every required target field has a mapping. */
  mappingComplete: boolean;
}

// --- native forms ----------------------------------------------------------

/**
 * A field on a native form. It always POINTS AT an entity config field - a form
 * cannot invent a field. If you need a new field, you add it to the entity
 * config in Admin, which is where field definitions belong.
 */
export interface FormField {
  /** Must be a field name in the target entity config. */
  entityField: string;
  /** Optional override of the config's label, for public-facing wording. */
  label?: string;
  placeholder?: string;
  help?: string;
  /** A form may tighten `required`, never loosen what the config demands. */
  required?: boolean;
}

export interface FormDefinition {
  id: string;
  slug: string;
  name: string;
  targetEntity: string;
  status: 'draft' | 'published';
  fields: FormField[];
  settings: FormSettings;
  createdAt: string;
  updatedAt: string;
  submissionsLast30d: number;
  /** Set when the form was started from a template. */
  fromTemplate?: string;
}

export interface FormSettings {
  headline: string;
  description?: string;
  submitLabel: string;
  thankYouMessage: string;
  redirectUrl?: string;
  rateLimitPerMinute: number;
  /** Domains allowed to embed this form. Empty = hosted page only. */
  allowedDomains: string[];
}

/** A starting point for a native form. Pure config; no code per template. */
export interface FormTemplate {
  key: string;
  name: string;
  description: string;
  targetEntity: string;
  vertical: string;
  fields: FormField[];
  settings: Omit<FormSettings, 'allowedDomains'>;
}

/** A field the form COULD add, with the reason if it cannot. */
export interface AvailableFormField {
  name: string;
  label: string;
  type: FieldType;
  requiredByConfig: boolean;
  /** Undefined when the field is addable; otherwise why it is blocked. */
  blockedReason?: string;
}


// --- website lead-capture API ----------------------------------------------

/**
 * A key a client's website uses to POST leads to us.
 *
 * Two kinds, and the difference is not cosmetic:
 *
 *   publishable - safe to put in browser JavaScript, because it is visible to
 *                 anyone who views source. It can ONLY create a lead on one
 *                 entity, is restricted to an origin allowlist, and is rate
 *                 limited. It can never read anything.
 *
 *   secret      - server-side only. Never in frontend code. Optionally requires
 *                 an HMAC signature over the body, which a browser cannot keep
 *                 safe anyway.
 *
 * The full key value is shown exactly ONCE, at creation. After that we store a
 * hash and can only ever show the prefix again. If it is lost, it is rotated,
 * not recovered.
 */
export interface ApiKey {
  id: string;
  label: string;
  kind: 'publishable' | 'secret';
  /** Display form: live prefix + mask. Never the whole key after creation. */
  maskedKey: string;
  targetEntity: string;
  /** Browser-facing keys must name the origins allowed to use them. */
  allowedOrigins: string[];
  rateLimitPerMinute: number;
  requireSignature: boolean;
  createdAt: string;
  lastUsedAt?: string;
  status: 'active' | 'revoked';
}

export type DeliveryOutcome =
  | 'accepted'
  /** Phone already on file: the caller saw a success, nothing was created. */
  | 'duplicate'
  | 'rejected_validation'
  | 'rejected_unknown_field'
  | 'rejected_auth'
  | 'rejected_origin'
  | 'rejected_rate_limit';

/**
 * One inbound HTTP request, logged.
 *
 * This is the single most useful thing when integrating someone else's website.
 * "We sent it and nothing arrived" is unanswerable without a log of what
 * actually hit the endpoint and why it was refused.
 */
export interface Delivery {
  id: string;
  at: string;
  keyId: string;
  targetEntity: string;
  origin: string;
  ip: string;
  outcome: DeliveryOutcome;
  httpStatus: number;
  /** Payload as received. Redacted where it would store something sensitive. */
  payload: Record<string, unknown>;
  /** Present when the request was refused. Written for their developer. */
  error?: string;
  recordId?: string;
}

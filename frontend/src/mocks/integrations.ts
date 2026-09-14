/**
 * mocks/integrations.ts - Provider catalog, seeded connections, external forms,
 * native form definitions and form templates.
 *
 * TEMPORARY, like the rest of mocks/. The provider manifests here mirror what
 * will live in backend/src/config/integrations/*.yaml - providers are config,
 * not code, for the same reason entities are: adding one must not mean writing
 * a new page.
 *
 * Secrets shown below are MASKED strings, not credentials. A real secret never
 * reaches the browser - the server returns the last four characters at most.
 */

import type {
  ApiKey,
  Connection,
  Delivery,
  ExternalForm,
  FormDefinition,
  FormTemplate,
  ProviderManifest,
} from '../types';

const WEBHOOK_BASE = 'https://crm.example.in/api/webhooks';

// --- provider catalog ------------------------------------------------------

export const providers: ProviderManifest[] = [
  {
    key: 'meta-whatsapp',
    name: 'WhatsApp Cloud API',
    vendor: 'Meta',
    category: 'messaging',
    summary:
      'Send and receive WhatsApp messages on your own business number. Built directly on the Meta Cloud API, not resold through a BSP.',
    capabilities: [
      'Receive inbound messages as leads',
      'Send approved template messages',
      'Send session messages within the 24-hour window',
      'Delivery and read receipts',
    ],
    credentialKind: 'oauth',
    hasWebhook: true,
    isLeadSource: true,
    configFields: [
      { name: 'business_account_id', label: 'WhatsApp Business Account ID', kind: 'text', required: true },
      { name: 'phone_number_id', label: 'Phone Number ID', kind: 'text', required: true },
      { name: 'display_number', label: 'Display number', kind: 'readonly' },
      { name: 'access_token', label: 'Access token', kind: 'secret', required: true, help: 'System user token. Rotate on any team change.' },
      { name: 'app_secret', label: 'App secret', kind: 'secret', required: true, help: 'Used to verify X-Hub-Signature-256 on every inbound payload.' },
      { name: 'verify_token', label: 'Webhook verify token', kind: 'secret', required: true, help: 'Echoed back on Meta GET verification. Any random string you also paste into Meta.' },
      { name: 'api_version', label: 'Graph API version', kind: 'select', options: ['v21.0', 'v20.0', 'v19.0'] },
    ],
    externalSteps: [
      'Create a Meta app and add the WhatsApp product',
      'Complete Meta Business verification — 1–2 weeks, outside our control',
      'Add and verify the business phone number',
      'Submit message templates for approval before they can be sent',
      'Paste the callback URL and verify token below into the app webhook settings',
    ],
    docsUrl: 'https://developers.facebook.com/docs/whatsapp/cloud-api',
  },
  {
    key: 'meta-lead-ads',
    name: 'Lead Ads — Instant Forms',
    vendor: 'Meta',
    category: 'lead-source',
    summary:
      'Pull leads from Facebook and Instagram Instant Forms. The forms themselves are built in Meta Ads Manager; we import their fields and map them onto CRM fields.',
    capabilities: [
      'Discover Instant Forms on connected Pages',
      'Import form field definitions',
      'Receive each submission in real time via webhook',
      'Backfill recent leads on first connect',
    ],
    credentialKind: 'oauth',
    hasWebhook: true,
    isLeadSource: true,
    configFields: [
      { name: 'page_id', label: 'Facebook Page ID', kind: 'text', required: true },
      { name: 'page_name', label: 'Page', kind: 'readonly' },
      { name: 'instagram_account', label: 'Linked Instagram account', kind: 'readonly' },
      { name: 'page_access_token', label: 'Page access token', kind: 'secret', required: true },
      { name: 'app_secret', label: 'App secret', kind: 'secret', required: true },
      { name: 'verify_token', label: 'Webhook verify token', kind: 'secret', required: true },
    ],
    externalSteps: [
      'Connect the Facebook Page that runs the ads',
      'Grant leads_retrieval and pages_manage_ads permissions',
      'Subscribe the app to the Page leadgen webhook field',
      'Build the Instant Form in Meta Ads Manager — it cannot be created from here',
      'Map its fields to CRM fields below before the first lead arrives',
    ],
    docsUrl: 'https://developers.facebook.com/docs/marketing-api/guides/lead-ads',
  },
  {
    key: 'native-forms',
    name: 'Hosted forms',
    vendor: 'VisionNex CRM',
    category: 'lead-source',
    summary:
      'Forms we build and host ourselves at /f/:slug, embeddable on any client site. Always available — no external account needed.',
    capabilities: [
      'Build from a template or from scratch',
      'Hosted public page per form',
      'Embed on a client website',
      'Rate limiting and bot filtering built in',
    ],
    credentialKind: 'api_key',
    hasWebhook: false,
    isLeadSource: true,
    configFields: [],
  },
  {
    key: 'website-api',
    name: 'Website lead capture API',
    vendor: 'VisionNex CRM',
    category: 'lead-source',
    summary:
      'The client keeps their own website and their own form design. Their site POSTs each submission to our endpoint over HTTPS and it becomes a record here.',
    capabilities: [
      'Accept leads by HTTPS POST from any website or backend',
      'Publishable keys for browser JavaScript, origin-restricted',
      'Secret keys for server-to-server, with optional HMAC signature',
      'Per-key rate limiting and a full delivery log',
    ],
    credentialKind: 'api_key',
    hasWebhook: false,
    isLeadSource: true,
    configFields: [],
    externalSteps: [
      'Their web developer adds a POST to our endpoint on form submit',
      'Give them the endpoint URL, a key, and the field list from this page',
      'Add their domain to the key allowlist if the call runs in the browser',
      'Fire a test request and confirm it appears in the delivery log',
    ],
  },
  {
    key: 'incoming-webhook',
    name: 'Incoming webhook',
    vendor: 'Generic',
    category: 'lead-source',
    summary:
      'A signed endpoint any third-party tool can POST a lead to — Zapier, Make, a partner site, or a client’s own backend.',
    capabilities: ['Accept JSON lead payloads', 'HMAC signature verification', 'Per-source field mapping'],
    credentialKind: 'webhook_secret',
    hasWebhook: true,
    isLeadSource: true,
    configFields: [
      { name: 'source_label', label: 'Source label', kind: 'text', required: true, help: 'Recorded as the lead source on every record from this endpoint.' },
      { name: 'signing_secret', label: 'Signing secret', kind: 'secret', required: true, help: 'Sender must HMAC the raw body with this and send it as X-Signature.' },
    ],
  },
  {
    key: 'smtp-email',
    name: 'Email (SMTP)',
    vendor: 'Any provider',
    category: 'email',
    summary: 'Transactional notifications and Phase 3 bulk email.',
    capabilities: ['Send transactional email', 'Bulk email with batching', 'Bounce and unsubscribe capture'],
    credentialKind: 'smtp',
    hasWebhook: false,
    isLeadSource: false,
    configFields: [
      { name: 'host', label: 'SMTP host', kind: 'text', required: true },
      { name: 'port', label: 'Port', kind: 'select', options: ['587', '465', '25'] },
      { name: 'username', label: 'Username', kind: 'text', required: true },
      { name: 'password', label: 'Password', kind: 'secret', required: true },
      { name: 'from_email', label: 'From address', kind: 'text', required: true },
    ],
  },
  {
    key: 'google-sheets',
    name: 'Google Sheets',
    vendor: 'Google',
    category: 'data',
    summary: 'Mirror records to a sheet for clients who want to keep working in a spreadsheet.',
    capabilities: ['One-way export to a sheet', 'Scheduled refresh'],
    credentialKind: 'oauth',
    hasWebhook: false,
    isLeadSource: false,
    configFields: [
      { name: 'spreadsheet_id', label: 'Spreadsheet ID', kind: 'text', required: true },
      { name: 'worksheet', label: 'Worksheet name', kind: 'text' },
      { name: 'refresh_token', label: 'OAuth refresh token', kind: 'secret', required: true },
    ],
  },
];

// --- seeded connections ----------------------------------------------------

export const seedConnections: Connection[] = [
  {
    id: 'c1',
    provider: 'meta-whatsapp',
    label: 'Primary business number',
    status: 'pending_verification',
    statusDetail:
      'Meta business verification submitted 4 days ago. Templates cannot be sent until it clears — typically 1–2 weeks.',
    config: {
      business_account_id: '1044783922100xxx',
      phone_number_id: '109482716355xxx',
      display_number: '+91 90000 11111',
      access_token: '••••••••••••••••7f3a',
      app_secret: '••••••••••••••••b21e',
      verify_token: '••••••••••••4d90',
      api_version: 'v21.0',
    },
    webhookUrl: `${WEBHOOK_BASE}/whatsapp`,
    scopes: ['whatsapp_business_messaging', 'whatsapp_business_management'],
    connectedAt: '2026-09-04T09:12:00.000Z',
    tokenExpiresAt: '2026-12-03T09:12:00.000Z',
    recordsIngested: 0,
  },
  {
    id: 'c2',
    provider: 'meta-lead-ads',
    label: 'Fitness campaigns page',
    status: 'connected',
    config: {
      page_id: '10228847362xxx',
      page_name: 'Demo Fitness Studio',
      instagram_account: '@demo.fitness.studio',
      page_access_token: '••••••••••••••••c40b',
      app_secret: '••••••••••••••••b21e',
      verify_token: '••••••••••••8ac1',
    },
    webhookUrl: `${WEBHOOK_BASE}/leadgen`,
    scopes: ['leads_retrieval', 'pages_show_list', 'pages_manage_ads'],
    connectedAt: '2026-08-29T11:40:00.000Z',
    lastSyncAt: new Date(Date.now() - 1000 * 60 * 12).toISOString(),
    tokenExpiresAt: '2026-10-01T11:40:00.000Z',
    recordsIngested: 47,
  },
  {
    id: 'c3',
    provider: 'native-forms',
    label: 'Hosted forms',
    status: 'connected',
    config: {},
    connectedAt: '2026-09-08T06:00:00.000Z',
    recordsIngested: 12,
  },
  {
    id: 'c5',
    provider: 'website-api',
    label: 'Client websites',
    status: 'connected',
    config: {},
    connectedAt: '2026-09-01T10:00:00.000Z',
    lastSyncAt: new Date(Date.now() - 1000 * 60 * 41).toISOString(),
    recordsIngested: 23,
  },
  {
    id: 'c4',
    provider: 'smtp-email',
    label: 'Transactional sender',
    status: 'error',
    statusDetail: 'Authentication failed on last send (535). Credentials likely rotated at the provider.',
    config: {
      host: 'smtp.example.com',
      port: '587',
      username: 'crm@example.in',
      password: '••••••••••••2f11',
      from_email: 'noreply@example.in',
    },
    connectedAt: '2026-08-20T08:00:00.000Z',
    lastSyncAt: '2026-09-07T19:22:00.000Z',
  },
];

// --- external (Meta) forms, imported read-only -----------------------------

export const seedExternalForms: ExternalForm[] = [
  {
    id: 'x1',
    provider: 'meta-lead-ads',
    connectionId: 'c2',
    name: 'Free Trial — Sept Promo',
    context: 'Demo Fitness Studio · Instagram + Facebook',
    status: 'active',
    targetEntity: 'gym-lead',
    createdAt: '2026-08-30T10:00:00.000Z',
    leadsLast30d: 31,
    mappingComplete: true,
    mappings: [
      { externalName: 'full_name', externalLabel: 'Full name', externalType: 'FULL_NAME', crmField: 'full_name', required: true },
      { externalName: 'phone_number', externalLabel: 'Phone number', externalType: 'PHONE', crmField: 'phone', required: true },
      { externalName: 'email', externalLabel: 'Email', externalType: 'EMAIL', crmField: 'email' },
      { externalName: 'which_plan', externalLabel: 'Which plan interests you?', externalType: 'CUSTOM', crmField: 'interested_in' },
      { externalName: 'preferred_time', externalLabel: 'Preferred workout time', externalType: 'CUSTOM', crmField: 'preferred_timing' },
    ],
  },
  {
    id: 'x2',
    provider: 'meta-lead-ads',
    connectionId: 'c2',
    name: 'PT Consultation Request',
    context: 'Demo Fitness Studio · Facebook',
    status: 'active',
    targetEntity: 'gym-lead',
    createdAt: '2026-09-02T14:30:00.000Z',
    leadsLast30d: 16,
    mappingComplete: false,
    mappings: [
      { externalName: 'full_name', externalLabel: 'Full name', externalType: 'FULL_NAME', crmField: 'full_name', required: true },
      { externalName: 'phone_number', externalLabel: 'Phone number', externalType: 'PHONE', crmField: 'phone', required: true },
      { externalName: 'goal_text', externalLabel: 'What is your main goal?', externalType: 'CUSTOM', crmField: 'goal' },
      // Deliberately unmapped, to show the state honestly in the UI.
      { externalName: 'budget_range', externalLabel: 'Monthly budget range', externalType: 'CUSTOM', crmField: '' },
      { externalName: 'consent_marketing', externalLabel: 'Marketing consent', externalType: 'CUSTOM', crmField: '' },
    ],
  },
];

// --- native form definitions ----------------------------------------------

export const seedForms: FormDefinition[] = [
  {
    id: 'f1',
    slug: 'gym-lead',
    name: 'Gym membership enquiry',
    targetEntity: 'gym-lead',
    status: 'published',
    fromTemplate: 'gym-membership',
    createdAt: '2026-09-05T07:00:00.000Z',
    updatedAt: '2026-09-06T09:30:00.000Z',
    submissionsLast30d: 9,
    fields: [
      { entityField: 'full_name' },
      { entityField: 'phone', help: 'We will send your trial details on WhatsApp' },
      { entityField: 'email' },
      { entityField: 'interested_in', label: 'What are you looking for?' },
      { entityField: 'preferred_timing' },
      { entityField: 'goal' },
    ],
    settings: {
      headline: 'Start your fitness journey',
      description: 'Tell us what you are looking for and we will call you back today.',
      submitLabel: 'Book my free trial',
      thankYouMessage: 'Thanks! Our team will call you within a few hours.',
      rateLimitPerMinute: 10,
      allowedDomains: ['demofitness.example.in'],
    },
  },
  {
    id: 'f2',
    slug: 'restaurant-lead',
    name: 'Catering enquiry',
    targetEntity: 'restaurant-lead',
    status: 'published',
    fromTemplate: 'restaurant-catering',
    createdAt: '2026-09-06T11:15:00.000Z',
    updatedAt: '2026-09-06T11:15:00.000Z',
    submissionsLast30d: 3,
    fields: [
      { entityField: 'full_name' },
      { entityField: 'phone' },
      { entityField: 'email' },
      { entityField: 'enquiry_type' },
      { entityField: 'event_date' },
      { entityField: 'party_size' },
      { entityField: 'cuisine_preference' },
      { entityField: 'dietary_notes', label: 'Any dietary requirements?' },
    ],
    settings: {
      headline: 'Catering enquiry',
      description: 'Share a few details and we will send a quote.',
      submitLabel: 'Request a quote',
      thankYouMessage: 'Thank you — we will send your quote shortly.',
      rateLimitPerMinute: 10,
      allowedDomains: [],
    },
  },
  {
    id: 'f3',
    slug: 'real-estate-lead',
    name: 'Property site visit',
    targetEntity: 'real-estate-lead',
    status: 'draft',
    createdAt: '2026-09-08T05:00:00.000Z',
    updatedAt: '2026-09-08T05:00:00.000Z',
    submissionsLast30d: 0,
    fields: [
      { entityField: 'full_name' },
      { entityField: 'phone' },
      { entityField: 'intent' },
      { entityField: 'property_type' },
      { entityField: 'locality' },
    ],
    settings: {
      headline: 'Book a site visit',
      submitLabel: 'Request a visit',
      thankYouMessage: 'Thanks — our advisor will confirm your slot.',
      rateLimitPerMinute: 10,
      allowedDomains: [],
    },
  },
];

// --- templates -------------------------------------------------------------

/**
 * Starting points, not code. A template is a field selection plus copy; the
 * builder produces the same FormDefinition either way, so "from template" and
 * "from scratch" are the same feature with a different seed.
 */
export const formTemplates: FormTemplate[] = [
  {
    key: 'gym-membership',
    name: 'Gym membership enquiry',
    description: 'Standard membership interest capture with timing and goal.',
    targetEntity: 'gym-lead',
    vertical: 'Fitness',
    fields: [
      { entityField: 'full_name' },
      { entityField: 'phone' },
      { entityField: 'email' },
      { entityField: 'interested_in' },
      { entityField: 'preferred_timing' },
      { entityField: 'goal' },
    ],
    settings: {
      headline: 'Start your fitness journey',
      description: 'Tell us what you are looking for and we will call you back.',
      submitLabel: 'Book my free trial',
      thankYouMessage: 'Thanks! Our team will call you shortly.',
      rateLimitPerMinute: 10,
    },
  },
  {
    key: 'gym-trial',
    name: 'Free trial signup (short)',
    description: 'Three fields only. Highest completion rate for paid ads.',
    targetEntity: 'gym-lead',
    vertical: 'Fitness',
    fields: [
      { entityField: 'full_name' },
      { entityField: 'phone' },
      { entityField: 'interested_in' },
    ],
    settings: {
      headline: 'Claim your free trial',
      submitLabel: 'Claim trial',
      thankYouMessage: 'Done — we will call you to fix a time.',
      rateLimitPerMinute: 15,
    },
  },
  {
    key: 'restaurant-catering',
    name: 'Catering / bulk order enquiry',
    description: 'Event date, party size and dietary needs.',
    targetEntity: 'restaurant-lead',
    vertical: 'Food & restaurant',
    fields: [
      { entityField: 'full_name' },
      { entityField: 'phone' },
      { entityField: 'email' },
      { entityField: 'enquiry_type' },
      { entityField: 'event_date' },
      { entityField: 'party_size' },
      { entityField: 'cuisine_preference' },
      { entityField: 'dietary_notes' },
    ],
    settings: {
      headline: 'Catering enquiry',
      description: 'Share a few details and we will send a quote.',
      submitLabel: 'Request a quote',
      thankYouMessage: 'Thank you — your quote is on the way.',
      rateLimitPerMinute: 10,
    },
  },
  {
    key: 'restaurant-booking',
    name: 'Table booking',
    description: 'Date, party size, contact. Nothing else.',
    targetEntity: 'restaurant-lead',
    vertical: 'Food & restaurant',
    fields: [
      { entityField: 'full_name' },
      { entityField: 'phone' },
      { entityField: 'event_date', label: 'Date' },
      { entityField: 'party_size' },
    ],
    settings: {
      headline: 'Book a table',
      submitLabel: 'Request booking',
      thankYouMessage: 'Thanks — we will confirm your table by WhatsApp.',
      rateLimitPerMinute: 15,
    },
  },
  {
    key: 'property-site-visit',
    name: 'Property site visit',
    description: 'Intent, property type, locality and budget band.',
    targetEntity: 'real-estate-lead',
    vertical: 'Real estate',
    fields: [
      { entityField: 'full_name' },
      { entityField: 'phone' },
      { entityField: 'email' },
      { entityField: 'intent' },
      { entityField: 'property_type' },
      { entityField: 'locality' },
      { entityField: 'budget_min' },
      { entityField: 'budget_max' },
    ],
    settings: {
      headline: 'Book a site visit',
      description: 'Tell us what you are looking for.',
      submitLabel: 'Request a visit',
      thankYouMessage: 'Thanks — our advisor will confirm your slot.',
      rateLimitPerMinute: 10,
    },
  },
  {
    key: 'general-contact',
    name: 'General contact form',
    description: 'Name, phone, email, message. Works for any vertical.',
    targetEntity: 'general-lead',
    vertical: 'Any',
    fields: [
      { entityField: 'full_name' },
      { entityField: 'phone' },
      { entityField: 'email' },
      { entityField: 'notes', label: 'How can we help?' },
    ],
    settings: {
      headline: 'Get in touch',
      submitLabel: 'Send enquiry',
      thankYouMessage: 'Thanks for getting in touch — we will reply soon.',
      rateLimitPerMinute: 10,
    },
  },
];


// --- website lead-capture API ----------------------------------------------

/** The endpoint a client's website POSTs to. */
export const CAPTURE_ENDPOINT = 'https://crm.example.in/api/capture/v1/leads';

export const seedApiKeys: ApiKey[] = [
  {
    id: 'k1',
    label: 'Demo Fitness — website form',
    kind: 'publishable',
    // Prefix is deliberately readable: it tells a developer at a glance which
    // key kind they are holding, and it is safe to show because a publishable
    // key is visible in their page source anyway.
    maskedKey: 'pk_live_7fa2' + '\u2022'.repeat(12),
    targetEntity: 'gym-lead',
    allowedOrigins: ['https://demofitness.example.in', 'https://www.demofitness.example.in'],
    rateLimitPerMinute: 10,
    requireSignature: false,
    createdAt: '2026-09-01T10:05:00.000Z',
    lastUsedAt: new Date(Date.now() - 1000 * 60 * 41).toISOString(),
    status: 'active',
  },
  {
    id: 'k2',
    label: 'Demo Restaurant — server-side',
    kind: 'secret',
    maskedKey: 'sk_live_c19b' + '\u2022'.repeat(12),
    targetEntity: 'restaurant-lead',
    allowedOrigins: [],
    rateLimitPerMinute: 60,
    requireSignature: true,
    createdAt: '2026-09-03T08:20:00.000Z',
    lastUsedAt: new Date(Date.now() - 1000 * 60 * 60 * 5).toISOString(),
    status: 'active',
  },
  {
    id: 'k3',
    label: 'Old agency key',
    kind: 'publishable',
    maskedKey: 'pk_live_31de' + '\u2022'.repeat(12),
    targetEntity: 'general-lead',
    allowedOrigins: ['https://old-agency.example.in'],
    rateLimitPerMinute: 10,
    requireSignature: false,
    createdAt: '2026-07-14T12:00:00.000Z',
    status: 'revoked',
  },
];

const ago = (mins: number) => new Date(Date.now() - 1000 * 60 * mins).toISOString();

/**
 * A realistic delivery log, including the failures.
 *
 * The rejections are the point. When a client's developer says "we sent it and
 * nothing arrived", this is the only thing that answers the question - and each
 * error message is written for them, not for us.
 */
export const seedDeliveries: Delivery[] = [
  {
    id: 'd1',
    at: ago(41),
    keyId: 'k1',
    targetEntity: 'gym-lead',
    origin: 'https://demofitness.example.in',
    ip: '103.21.244.18',
    outcome: 'accepted',
    httpStatus: 201,
    payload: {
      full_name: 'Anita George',
      phone: '+919000005511',
      email: 'anita.g@example.com',
      interested_in: 'membership',
    },
    recordId: 'r9001',
  },
  {
    id: 'd2',
    at: ago(96),
    keyId: 'k1',
    targetEntity: 'gym-lead',
    origin: 'https://demofitness.example.in',
    ip: '103.21.244.18',
    outcome: 'rejected_unknown_field',
    httpStatus: 400,
    payload: {
      full_name: 'Rakesh V',
      phone: '+919000005522',
      utm_source: 'google',
      owner_id: 'u2',
    },
    error:
      'Fields not accepted by this key: utm_source, owner_id. "owner_id" is assigned by the CRM and can never be set from outside.',
  },
  {
    id: 'd3',
    at: ago(140),
    keyId: 'k2',
    targetEntity: 'restaurant-lead',
    origin: 'server-to-server',
    ip: '52.66.14.203',
    outcome: 'accepted',
    httpStatus: 201,
    payload: {
      full_name: 'Priyanka Shetty',
      phone: '+919000006040',
      enquiry_type: 'catering',
      party_size: 80,
    },
    recordId: 'r9002',
  },
  {
    id: 'd4',
    at: ago(212),
    keyId: 'k1',
    targetEntity: 'gym-lead',
    origin: 'https://demofitness.example.in',
    ip: '103.21.244.18',
    outcome: 'rejected_validation',
    httpStatus: 422,
    payload: { full_name: 'T', phone: '98765' },
    error:
      'Full name must be at least 2 characters. Phone is not in a valid format (expected 10-15 digits, optionally starting with +).',
  },
  {
    id: 'd5',
    at: ago(305),
    keyId: 'k1',
    targetEntity: 'gym-lead',
    origin: 'https://staging.demofitness.example.in',
    ip: '103.21.244.44',
    outcome: 'rejected_origin',
    httpStatus: 403,
    payload: { full_name: 'Test Lead', phone: '+919000005599' },
    error:
      'Origin "https://staging.demofitness.example.in" is not on this key allowlist. Add it, or use a secret key server-side.',
  },
  {
    id: 'd6',
    at: ago(480),
    keyId: 'k1',
    targetEntity: 'gym-lead',
    origin: 'https://demofitness.example.in',
    ip: '45.118.22.9',
    outcome: 'rejected_rate_limit',
    httpStatus: 429,
    payload: { full_name: 'aaaa', phone: '+919000000000' },
    error: 'Rate limit of 10/min exceeded for this key. 38 requests in the last minute.',
  },
  {
    id: 'd7',
    at: ago(610),
    keyId: 'k3',
    targetEntity: 'general-lead',
    origin: 'https://old-agency.example.in',
    ip: '182.75.13.7',
    outcome: 'rejected_auth',
    httpStatus: 401,
    payload: { full_name: 'Someone', phone: '+919000007777' },
    error: 'This key was revoked on 2026-09-05 and is no longer accepted.',
  },
];

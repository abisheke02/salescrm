/**
 * mocks/broadcasts.ts - Templates, broadcasts, sending limits, consent.
 *
 * TEMPORARY, like the rest of mocks/.
 *
 * The seeded state is deliberately awkward rather than tidy: a pending
 * template, a rejected one, a WhatsApp tier that is far smaller than a typical
 * audience, and a consent rate well under 100%. Those are the normal conditions
 * of this feature, and a demo that hides them teaches the wrong expectations.
 */

import type {
  Broadcast,
  ConsentState,
  DeliveryRow,
  MessageTemplate,
  SendingLimits,
} from '../types';

const ago = (mins: number) => new Date(Date.now() - 1000 * 60 * mins).toISOString();
const ahead = (mins: number) => new Date(Date.now() + 1000 * 60 * mins).toISOString();

// --- templates -------------------------------------------------------------

export const seedTemplates: MessageTemplate[] = [
  {
    id: 't1',
    channel: 'whatsapp',
    name: 'gym_offer_september',
    label: 'September membership offer',
    category: 'marketing',
    language: 'en',
    approval: 'approved',
    body: 'Hi {{1}}, our September offer is live — {{2}} off annual membership. Reply STOP to opt out.',
    variables: ['full_name', 'offer_percent'],
  },
  {
    id: 't2',
    channel: 'whatsapp',
    name: 'gym_trial_reminder',
    label: 'Trial reminder',
    category: 'utility',
    language: 'en',
    approval: 'approved',
    body: 'Hi {{1}}, reminder about your trial session on {{2}}. See you then!',
    variables: ['full_name', 'trial_date'],
  },
  {
    id: 't3',
    channel: 'whatsapp',
    name: 'festive_greeting_offer',
    label: 'Festive greeting + offer',
    category: 'marketing',
    language: 'en',
    approval: 'pending',
    approvalDetail:
      'Submitted to Meta 2 days ago. Marketing templates typically take longer than utility ones. Cannot be sent until approved.',
    body: 'Wishing you and your family a happy festive season, {{1}}! Enjoy {{2}} off this week.',
    variables: ['full_name', 'offer_percent'],
  },
  {
    id: 't4',
    channel: 'whatsapp',
    name: 'reengage_cold_leads',
    label: 'Re-engage cold leads',
    category: 'marketing',
    language: 'en',
    approval: 'rejected',
    approvalDetail:
      'Rejected by Meta: template content is too generic / reads as unsolicited promotion. Rewrite with a specific, expected reason for contact and resubmit.',
    body: 'Hi {{1}}, we noticed you were interested. Want to know more?',
    variables: ['full_name'],
  },
  {
    id: 't5',
    channel: 'email',
    label: 'Monthly newsletter',
    name: 'monthly_newsletter',
    category: 'marketing',
    language: 'en',
    approval: 'approved',
    subject: 'What is new at {{business_name}} this month',
    body:
      'Hi {{full_name}},\n\nHere is what is happening this month.\n\n— The team\n\n' +
      '[Unsubscribe]({{unsubscribe_url}})',
    variables: ['full_name', 'business_name', 'unsubscribe_url'],
  },
  {
    id: 't6',
    channel: 'email',
    name: 'catering_offer',
    label: 'Catering enquiry follow-up',
    category: 'marketing',
    language: 'en',
    approval: 'approved',
    subject: '{{full_name}}, your catering quote',
    body:
      'Hi {{full_name}},\n\nFollowing up on your enquiry for {{party_size}} guests.\n\n' +
      '[Unsubscribe]({{unsubscribe_url}})',
    variables: ['full_name', 'party_size', 'unsubscribe_url'],
  },
];

// --- sending limits --------------------------------------------------------

/**
 * WhatsApp tier is set by Meta, not by us. Seeded at 1,000/24h with a medium
 * quality rating - a realistic mid-position where a 1,000-contact send is right
 * at the edge and a quality drop would cut it.
 */
export const seedLimits: SendingLimits[] = [
  {
    channel: 'whatsapp',
    tierLimit: 1000,
    usedInWindow: 240,
    qualityRating: 'medium',
    restriction: undefined,
  },
  {
    channel: 'email',
    tierLimit: null,
    usedInWindow: 1840,
    qualityRating: 'high',
    domainAuthenticated: true,
  },
];

// --- broadcasts ------------------------------------------------------------

export const seedBroadcasts: Broadcast[] = [
  {
    id: 'b1',
    name: 'September offer — active gym leads',
    channel: 'whatsapp',
    status: 'sent',
    templateId: 't1',
    audience: {
      entityKey: 'gym-lead',
      filters: [{ field: 'status', operator: 'in', value: ['contacted', 'negotiating'] }],
    },
    createdAt: ago(4320),
    createdBy: 'Priya R.',
    startedAt: ago(4300),
    completedAt: ago(4180),
    stats: { queued: 0, sent: 412, delivered: 398, read: 291, failed: 14, optedOut: 6 },
  },
  {
    id: 'b2',
    name: 'Trial reminders — this week',
    channel: 'whatsapp',
    status: 'scheduled',
    templateId: 't2',
    audience: {
      entityKey: 'gym-lead',
      filters: [{ field: 'status', operator: 'eq', value: 'trial_booked' }],
    },
    scheduledFor: ahead(180),
    createdAt: ago(120),
    createdBy: 'Priya R.',
    stats: { queued: 38, sent: 0, delivered: 0, read: 0, failed: 0, optedOut: 0 },
  },
  {
    id: 'b3',
    name: 'Festive campaign — all leads',
    channel: 'whatsapp',
    status: 'blocked',
    templateId: 't3',
    audience: {
      entityKey: 'gym-lead',
      filters: [],
    },
    createdAt: ago(60),
    createdBy: 'Priya R.',
    stats: { queued: 0, sent: 0, delivered: 0, read: 0, failed: 0, optedOut: 0 },
    blockers: [
      'Template "festive_greeting_offer" is still pending Meta approval.',
      'Audience of 1,240 exceeds the remaining 24-hour tier capacity of 760.',
    ],
    estimatedWindows: 2,
  },
  {
    id: 'b4',
    name: 'Monthly newsletter — September',
    channel: 'email',
    status: 'sent',
    templateId: 't5',
    audience: {
      entityKey: 'general-lead',
      filters: [{ field: 'status', operator: 'not_in', value: ['lost'] }],
    },
    createdAt: ago(10080),
    createdBy: 'Priya R.',
    startedAt: ago(10020),
    completedAt: ago(9960),
    stats: {
      queued: 0,
      sent: 1840,
      delivered: 1782,
      read: 604,
      failed: 12,
      optedOut: 23,
      bounced: 46,
    },
  },
  {
    id: 'b5',
    name: 'Catering follow-up — draft',
    channel: 'email',
    status: 'draft',
    templateId: 't6',
    audience: {
      entityKey: 'restaurant-lead',
      filters: [{ field: 'enquiry_type', operator: 'eq', value: 'catering' }],
    },
    createdAt: ago(30),
    createdBy: 'Priya R.',
    stats: { queued: 0, sent: 0, delivered: 0, read: 0, failed: 0, optedOut: 0 },
  },
];

// --- delivery rows ---------------------------------------------------------

export const seedDeliveryRows: DeliveryRow[] = [
  { id: 'dr1', broadcastId: 'b1', recordId: 'r1', name: 'Meera Nataraj', to: '+919000001042', status: 'read', at: ago(4290) },
  { id: 'dr2', broadcastId: 'b1', recordId: 'r4', name: 'Rahul Menon', to: '+919000001233', status: 'delivered', at: ago(4288) },
  {
    id: 'dr3',
    broadcastId: 'b1',
    recordId: 'r5',
    name: 'Fathima Noor',
    to: '+919000001390',
    status: 'failed',
    at: ago(4287),
    error: 'Recipient has not opted in to receive messages from this business.',
  },
  {
    id: 'dr4',
    broadcastId: 'b1',
    recordId: 'r6',
    name: 'Joseph Antony',
    to: '+919000001455',
    status: 'skipped',
    error: 'Unsubscribed on 12 Aug 2026. Never re-included automatically.',
  },
  {
    id: 'dr5',
    broadcastId: 'b1',
    recordId: 'r3',
    name: 'Sandhya Prakash',
    to: '+919000001108',
    status: 'failed',
    at: ago(4285),
    error: 'Number is not registered on WhatsApp.',
  },
];

// --- consent ---------------------------------------------------------------

/**
 * Consent is deliberately incomplete here. A real contact list is never 100%
 * opted in, and the composer has to show that honestly.
 */
export const seedConsent: ConsentState[] = [
  { recordId: 'r1', whatsappOptIn: true, whatsappOptInAt: ago(8600), whatsappOptInSource: 'web_form', emailOptIn: true, emailOptInAt: ago(8600) },
  { recordId: 'r2', whatsappOptIn: true, whatsappOptInAt: ago(60), whatsappOptInSource: 'web_form', emailOptIn: false },
  { recordId: 'r3', whatsappOptIn: true, whatsappOptInAt: ago(30000), whatsappOptInSource: 'walk_in', emailOptIn: false },
  { recordId: 'r4', whatsappOptIn: true, whatsappOptInAt: ago(4400), whatsappOptInSource: 'referral', emailOptIn: true },
  { recordId: 'r5', whatsappOptIn: false, emailOptIn: false },
  {
    recordId: 'r6',
    whatsappOptIn: false,
    emailOptIn: false,
    unsubscribedAt: ago(38000),
    unsubscribeReason: 'Replied STOP',
  },
  { recordId: 'r7', whatsappOptIn: true, whatsappOptInAt: ago(7000), whatsappOptInSource: 'web_form', emailOptIn: true },
  { recordId: 'r8', whatsappOptIn: true, whatsappOptInAt: ago(90), whatsappOptInSource: 'whatsapp', emailOptIn: false },
  { recordId: 'r9', whatsappOptIn: true, whatsappOptInAt: ago(20000), whatsappOptInSource: 'referral', emailOptIn: true },
  { recordId: 'r10', whatsappOptIn: false, emailOptIn: true, emailOptInAt: ago(2800) },
  { recordId: 'r11', whatsappOptIn: true, whatsappOptInAt: ago(12000), whatsappOptInSource: 'web_form', emailOptIn: true },
  { recordId: 'r12', whatsappOptIn: true, whatsappOptInAt: ago(22000), whatsappOptInSource: 'referral', emailOptIn: false },
  { recordId: 'r13', whatsappOptIn: false, emailOptIn: false },
  { recordId: 'r14', whatsappOptIn: true, whatsappOptInAt: ago(56000), whatsappOptInSource: 'walk_in', emailOptIn: true },
  { recordId: 'r15', whatsappOptIn: true, whatsappOptInAt: ago(5000), whatsappOptInSource: 'web_form', emailOptIn: true },
  { recordId: 'r16', whatsappOptIn: false, emailOptIn: false },
];

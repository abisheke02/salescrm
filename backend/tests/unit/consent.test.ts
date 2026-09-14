import { describe, expect, it } from 'vitest';
import {
  applyOptIn,
  applyUnsubscribe,
  canMessage,
  consentFromImport,
  isStopKeyword,
  resolveAudience,
  type ConsentRecord,
  type Contact,
} from '../../src/services/consent.js';

const contact: Contact = { id: 'r1', phone: '+919000001042', email: 'a@example.com' };

const optedIn: ConsentRecord = {
  recordId: 'r1',
  whatsappOptIn: true,
  emailOptIn: true,
};

describe('canMessage — happy path', () => {
  it('allows a WhatsApp message to an opted-in contact', () => {
    expect(canMessage(contact, optedIn, 'whatsapp').sendable).toBe(true);
  });

  it('allows an email to an opted-in contact', () => {
    expect(canMessage(contact, optedIn, 'email').sendable).toBe(true);
  });
});

describe('UNSUBSCRIBE OUTRANKS EVERYTHING', () => {
  const contradictory: ConsentRecord = {
    recordId: 'r1',
    whatsappOptIn: true,
    emailOptIn: true,
    unsubscribedAt: '2026-08-12T00:00:00.000Z',
    unsubscribeReason: 'Replied STOP',
  };

  it('blocks WhatsApp even when the opt-in flag is true', () => {
    const decision = canMessage(contact, contradictory, 'whatsapp');
    expect(decision.sendable).toBe(false);
    expect(decision.reason).toBe('unsubscribed');
  });

  it('blocks email even when the opt-in flag is true', () => {
    expect(canMessage(contact, contradictory, 'email').reason).toBe('unsubscribed');
  });

  it('is checked BEFORE missing channel — reports the real reason', () => {
    const noPhone: Contact = { id: 'r1', phone: null, email: null };
    expect(canMessage(noPhone, contradictory, 'whatsapp').reason).toBe('unsubscribed');
  });

  it('says when they unsubscribed, for the delivery log', () => {
    expect(canMessage(contact, contradictory, 'whatsapp').detail).toMatch(/2026-08-12/);
  });
});

describe('canMessage — exclusions', () => {
  it('blocks with no consent record at all', () => {
    expect(canMessage(contact, undefined, 'whatsapp').reason).toBe('noConsent');
  });

  it('is per channel: email opt-in does not grant WhatsApp', () => {
    const emailOnly: ConsentRecord = { recordId: 'r1', whatsappOptIn: false, emailOptIn: true };
    expect(canMessage(contact, emailOnly, 'whatsapp').reason).toBe('noConsent');
    expect(canMessage(contact, emailOnly, 'email').sendable).toBe(true);
  });

  it('blocks a missing phone', () => {
    expect(canMessage({ id: 'r1', phone: null }, optedIn, 'whatsapp').reason).toBe(
      'missingChannel',
    );
  });

  it('blocks a missing email', () => {
    expect(canMessage({ id: 'r1', email: null }, optedIn, 'email').reason).toBe(
      'missingChannel',
    );
  });

  it('blocks a malformed phone', () => {
    expect(canMessage({ id: 'r1', phone: '98765' }, optedIn, 'whatsapp').reason).toBe(
      'invalidFormat',
    );
  });

  it('blocks a malformed email', () => {
    expect(canMessage({ id: 'r1', email: 'not-an-email' }, optedIn, 'email').reason).toBe(
      'invalidFormat',
    );
  });

  it('explains WHY, citing Meta policy for WhatsApp', () => {
    expect(canMessage(contact, undefined, 'whatsapp').detail).toMatch(/Meta policy/);
  });
});

describe('resolveAudience', () => {
  const contacts: Contact[] = [
    { id: 'a', phone: '+919000000001', email: 'a@example.com' },
    { id: 'b', phone: '+919000000002', email: 'b@example.com' },
    { id: 'c', phone: '+919000000003', email: 'c@example.com' },
    { id: 'd', phone: null, email: 'd@example.com' },
    { id: 'e', phone: 'bad', email: 'e@example.com' },
  ];

  const consent = new Map<string, ConsentRecord>([
    ['a', { recordId: 'a', whatsappOptIn: true, emailOptIn: true }],
    ['b', { recordId: 'b', whatsappOptIn: false, emailOptIn: true }],
    ['c', { recordId: 'c', whatsappOptIn: true, emailOptIn: true, unsubscribedAt: '2026-08-01' }],
    ['d', { recordId: 'd', whatsappOptIn: true, emailOptIn: true }],
    ['e', { recordId: 'e', whatsappOptIn: true, emailOptIn: true }],
  ]);

  it('reports the gap between matched and sendable', () => {
    const result = resolveAudience(contacts, consent, 'whatsapp');
    expect(result.matched).toBe(5);
    expect(result.sendable).toBe(1);
    expect(result.sendableIds).toEqual(['a']);
  });

  it('itemises every exclusion reason separately', () => {
    const result = resolveAudience(contacts, consent, 'whatsapp');
    expect(result.excluded).toEqual({
      unsubscribed: 1,
      noConsent: 1,
      missingChannel: 1,
      invalidFormat: 1,
    });
  });

  it('gives a different answer per channel', () => {
    const email = resolveAudience(contacts, consent, 'email');
    expect(email.sendable).toBe(4);
    expect(email.excluded.unsubscribed).toBe(1);
  });

  it('excludes everyone when there is no consent data', () => {
    const result = resolveAudience(contacts, new Map(), 'whatsapp');
    expect(result.sendable).toBe(0);
  });
});

describe('applyOptIn', () => {
  it('records when and how', () => {
    const next = applyOptIn(undefined, 'r1', 'whatsapp', 'web_form', '2026-09-09T00:00:00.000Z');
    expect(next.whatsappOptIn).toBe(true);
    expect(next.whatsappOptInAt).toBe('2026-09-09T00:00:00.000Z');
    expect(next.whatsappOptInSource).toBe('web_form');
  });

  it('does not grant the other channel', () => {
    const next = applyOptIn(undefined, 'r1', 'whatsapp', 'web_form');
    expect(next.emailOptIn).toBe(false);
  });

  it('CANNOT re-opt-in an unsubscribed contact', () => {
    const unsubbed = applyUnsubscribe(undefined, 'r1', 'Replied STOP');
    const attempted = applyOptIn(unsubbed, 'r1', 'whatsapp', 'import');
    expect(attempted.whatsappOptIn).toBe(false);
    expect(attempted.unsubscribedAt).toBeDefined();
  });
});

describe('applyUnsubscribe', () => {
  it('clears every opt-in', () => {
    const next = applyUnsubscribe(optedIn, 'r1', 'Replied STOP');
    expect(next.whatsappOptIn).toBe(false);
    expect(next.emailOptIn).toBe(false);
    expect(next.unsubscribedAt).toBeDefined();
  });

  it('keeps the ORIGINAL unsubscribe date on a repeat', () => {
    const first = applyUnsubscribe(undefined, 'r1', 'Replied STOP', '2026-01-01T00:00:00.000Z');
    const second = applyUnsubscribe(first, 'r1', 'Clicked link', '2026-06-01T00:00:00.000Z');
    expect(second.unsubscribedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(second.unsubscribeReason).toBe('Replied STOP');
  });
});

describe('isStopKeyword', () => {
  it('recognises the common opt-out words', () => {
    for (const word of ['STOP', 'stop', ' Stop ', 'unsubscribe', 'CANCEL', 'quit']) {
      expect(isStopKeyword(word)).toBe(true);
    }
  });

  it('tolerates trailing punctuation', () => {
    expect(isStopKeyword('STOP.')).toBe(true);
  });

  it('does NOT match a substring — "stop by the gym" is not an opt-out', () => {
    expect(isStopKeyword('stop by the gym tomorrow')).toBe(false);
    expect(isStopKeyword('please do not stop my membership')).toBe(false);
  });

  it('ignores unrelated messages', () => {
    expect(isStopKeyword('what are your timings?')).toBe(false);
  });
});

describe('consentFromImport', () => {
  it('grants NOTHING when the importer states no basis', () => {
    const result = consentFromImport('r1', { whatsapp: true, email: true });
    expect(result.whatsappOptIn).toBe(false);
    expect(result.emailOptIn).toBe(false);
  });

  it('grants nothing for a bare import with no claim at all', () => {
    expect(consentFromImport('r1', undefined).whatsappOptIn).toBe(false);
  });

  it('records the basis when the importer states one', () => {
    const result = consentFromImport('r1', {
      whatsapp: true,
      basis: 'signed gym membership form',
    });
    expect(result.whatsappOptIn).toBe(true);
    expect(result.whatsappOptInSource).toMatch(/signed gym membership form/);
  });
});

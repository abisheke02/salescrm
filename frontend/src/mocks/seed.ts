/**
 * mocks/seed.ts - Fake sandbox data.
 *
 * SECURITY.md 4.3: fake business names, fake leads, plausible-but-NOT-real
 * phone numbers. Real client data never touches a dev or sandbox environment.
 *
 * Phone numbers use the +91 90000 0xxxx block deliberately - they look right in
 * the UI but are not allocated, so a stray WhatsApp send in dev cannot reach a
 * real person.
 */

import type { CrmRecord, User } from '../types';

export const users: User[] = [
  { id: 'u1', name: 'Priya R.', role: 'manager', active: true },
  { id: 'u2', name: 'Karthik S.', role: 'agent', active: true },
  { id: 'u3', name: 'Divya M.', role: 'agent', active: true },
  { id: 'u4', name: 'Anand V.', role: 'agent', active: false },
];

/** The signed-in user for this demo. Switchable from the header. */
export const currentUserId = 'u1';

let counter = 0;
const id = () => `r${++counter}`;

const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
};

const ts = (daysAgo: number) => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString();
};

function make(
  entityKey: string,
  version: number,
  base: Omit<
    CrmRecord,
    'id' | 'entityKey' | 'entityVersion' | 'created_at' | 'updated_at'
  >,
  daysAgo: number,
): CrmRecord {
  return {
    id: id(),
    entityKey,
    entityVersion: version,
    created_at: ts(daysAgo),
    updated_at: ts(Math.max(0, daysAgo - 1)),
    ...base,
  };
}

export const seedRecords: CrmRecord[] = [
  // --- gym-lead ------------------------------------------------------------
  make(
    'gym-lead',
    1,
    {
      full_name: 'Meera Nataraj',
      phone: '+919000001042',
      email: 'meera.n@example.com',
      source: 'instagram',
      status: 'trial_booked',
      owner_id: 'u2',
      next_follow_up: day(2),
      data: {
        interested_in: 'membership',
        preferred_timing: 'early_morning',
        goal: 'weight_loss',
        trial_date: day(2),
        budget_monthly: 2500,
        notes: 'Asked about couple membership discount.',
      },
    },
    6,
  ),
  make(
    'gym-lead',
    1,
    {
      full_name: 'Vignesh Kumar',
      phone: '+919000001077',
      email: 'vignesh.k@example.com',
      source: 'web_form',
      status: 'new',
      owner_id: null,
      next_follow_up: day(0),
      data: {
        interested_in: 'personal_training',
        preferred_timing: 'evening',
        goal: 'muscle_gain',
        budget_monthly: 6000,
      },
    },
    0,
  ),
  make(
    'gym-lead',
    1,
    {
      full_name: 'Sandhya Prakash',
      phone: '+919000001108',
      source: 'walk_in',
      status: 'joined',
      owner_id: 'u3',
      next_follow_up: null,
      data: {
        interested_in: 'membership',
        preferred_timing: 'morning',
        goal: 'general_fitness',
        trial_date: day(-9),
        budget_monthly: 2000,
        notes: 'Joined annual plan.',
      },
    },
    21,
  ),
  make(
    'gym-lead',
    1,
    {
      full_name: 'Rahul Menon',
      phone: '+919000001233',
      email: 'rahul.menon@example.com',
      source: 'referral',
      status: 'contacted',
      owner_id: 'u2',
      next_follow_up: day(1),
      data: {
        interested_in: 'group_class',
        preferred_timing: 'night',
        goal: 'general_fitness',
      },
    },
    3,
  ),
  make(
    'gym-lead',
    1,
    {
      full_name: 'Fathima Noor',
      phone: '+919000001390',
      source: 'whatsapp',
      status: 'negotiating',
      owner_id: 'u3',
      next_follow_up: day(3),
      data: {
        interested_in: 'personal_training',
        preferred_timing: 'afternoon',
        goal: 'rehab',
        trial_date: day(-2),
        budget_monthly: 4500,
        notes: 'Post-injury; wants a physio-aware trainer.',
      },
    },
    11,
  ),
  make(
    'gym-lead',
    1,
    {
      full_name: 'Joseph Antony',
      phone: '+919000001455',
      source: 'facebook',
      status: 'lost',
      owner_id: 'u2',
      next_follow_up: null,
      data: {
        interested_in: 'day_pass',
        goal: 'general_fitness',
        notes: 'Moved out of the area.',
      },
    },
    30,
  ),

  // --- restaurant-lead -----------------------------------------------------
  make(
    'restaurant-lead',
    1,
    {
      full_name: 'Lakshmi Iyer',
      phone: '+919000002014',
      email: 'lakshmi.iyer@example.com',
      source: 'web_form',
      status: 'quoted',
      owner_id: 'u3',
      next_follow_up: day(1),
      data: {
        enquiry_type: 'catering',
        event_date: day(18),
        party_size: 240,
        cuisine_preference: 'south_indian',
        dietary_notes: 'Pure vegetarian, no onion or garlic for 40 guests.',
        estimated_value: 185000,
      },
    },
    5,
  ),
  make(
    'restaurant-lead',
    1,
    {
      full_name: 'Arjun Dev',
      phone: '+919000002088',
      source: 'whatsapp',
      status: 'new',
      owner_id: null,
      next_follow_up: day(0),
      data: {
        enquiry_type: 'table_booking',
        event_date: day(4),
        party_size: 8,
        cuisine_preference: 'mixed',
      },
    },
    0,
  ),
  make(
    'restaurant-lead',
    1,
    {
      full_name: 'Nithya Balan',
      phone: '+919000002153',
      email: 'nithya.b@example.com',
      source: 'referral',
      status: 'confirmed',
      owner_id: 'u3',
      next_follow_up: null,
      data: {
        enquiry_type: 'private_event',
        event_date: day(9),
        party_size: 60,
        cuisine_preference: 'north_indian',
        estimated_value: 96000,
        notes: 'Advance received.',
      },
    },
    14,
  ),
  make(
    'restaurant-lead',
    1,
    {
      full_name: 'Suresh Pillai',
      phone: '+919000002201',
      source: 'manual',
      status: 'contacted',
      owner_id: 'u2',
      next_follow_up: day(2),
      data: {
        enquiry_type: 'bulk_order',
        event_date: day(6),
        party_size: 120,
        cuisine_preference: 'south_indian',
        estimated_value: 42000,
      },
    },
    2,
  ),

  // --- real-estate-lead ----------------------------------------------------
  make(
    'real-estate-lead',
    1,
    {
      full_name: 'Deepa Krishnan',
      phone: '+919000003011',
      email: 'deepa.k@example.com',
      source: 'web_form',
      status: 'site_visit',
      owner_id: 'u2',
      next_follow_up: day(3),
      data: {
        intent: 'buy',
        property_type: 'apartment',
        locality: 'Thiruvanmiyur',
        budget_min: 7500000,
        budget_max: 9500000,
        configuration: '3bhk',
        possession_timeline: 'within_6_months',
        site_visit_date: day(3),
        financing_needed: true,
      },
    },
    9,
  ),
  make(
    'real-estate-lead',
    1,
    {
      full_name: 'Mohan Raj',
      phone: '+919000003056',
      source: 'referral',
      status: 'qualified',
      owner_id: 'u3',
      next_follow_up: day(5),
      data: {
        intent: 'investment',
        property_type: 'plot',
        locality: 'Sriperumbudur',
        budget_min: 2500000,
        budget_max: 4000000,
        configuration: 'not_applicable',
        possession_timeline: 'flexible',
        financing_needed: false,
      },
    },
    16,
  ),
  make(
    'real-estate-lead',
    1,
    {
      full_name: 'Aishwarya Sundar',
      phone: '+919000003094',
      email: 'aishwarya.s@example.com',
      source: 'instagram',
      status: 'new',
      owner_id: null,
      next_follow_up: day(1),
      data: {
        intent: 'rent',
        property_type: 'independent_house',
        locality: 'Adyar',
        budget_min: 35000,
        budget_max: 55000,
        configuration: '2bhk',
        possession_timeline: 'immediate',
        financing_needed: false,
      },
    },
    1,
  ),
  make(
    'real-estate-lead',
    1,
    {
      full_name: 'Ganesh Subramanian',
      phone: '+919000003177',
      source: 'walk_in',
      status: 'booked',
      owner_id: 'u2',
      next_follow_up: null,
      data: {
        intent: 'buy',
        property_type: 'villa',
        locality: 'ECR',
        budget_min: 18000000,
        budget_max: 22000000,
        configuration: '4bhk',
        possession_timeline: 'within_1_year',
        site_visit_date: day(-12),
        financing_needed: true,
        notes: 'Booking amount paid; loan in process.',
      },
    },
    40,
  ),

  // --- general-lead --------------------------------------------------------
  make(
    'general-lead',
    1,
    {
      full_name: 'Kavitha Ramesh',
      phone: '+919000004022',
      email: 'kavitha.r@example.com',
      source: 'web_form',
      status: 'qualified',
      owner_id: 'u3',
      next_follow_up: day(2),
      data: { notes: 'Enquiry from the contact form on the main site.' },
    },
    4,
  ),
  make(
    'general-lead',
    1,
    {
      full_name: 'Imran Sheikh',
      phone: '+919000004067',
      source: 'manual',
      status: 'new',
      owner_id: null,
      next_follow_up: day(0),
      data: {},
    },
    0,
  ),
];

// --- the multi-user scenario -----------------------------------------------
// Two working agents with deliberately unequal books, so own-only visibility is
// checkable at a glance. Switch "Acting as" in the header and the lead totals
// across all four lead types should read:
//
//   Karthik S. (agent)     8   only his own
//   Divya M.   (agent)    20   only her own
//   Priya R.   (manager)  32   everyone's, plus the 4 unassigned
//
// Generated from fake names and the unallocated +91 90000 07xxx block
// (SECURITY.md 4.3). Ids continue after the hand-written records, so consent
// and broadcast seed data that reference r1-r16 stay valid.

const SCENARIO_FIRST = [
  'Aarav', 'Bhavya', 'Charan', 'Deepika', 'Eshwar', 'Farah', 'Gokul', 'Harini',
  'Ishaan', 'Janani', 'Kiran', 'Lavanya', 'Manoj', 'Nandini', 'Omkar', 'Pooja',
  'Ravi', 'Swathi', 'Tarun', 'Uma',
];
const SCENARIO_LAST = [
  'Raman', 'Iyer', 'Nair', 'Reddy', 'Pillai', 'Shetty', 'Menon', 'Rao', 'Das', 'Krishnan',
];

/** Spreads each agent's book across all four lead types. */
const SCENARIO_ROTATION: { entity: string; data: Record<string, unknown> }[] = [
  { entity: 'gym-lead', data: { interested_in: 'membership', preferred_timing: 'evening' } },
  { entity: 'restaurant-lead', data: { enquiry_type: 'table_booking', party_size: 4 } },
  {
    entity: 'real-estate-lead',
    data: { intent: 'buy', property_type: 'apartment', locality: 'Velachery' },
  },
  { entity: 'general-lead', data: {} },
];

function scenarioLeads(
  ownerId: string,
  count: number,
  phoneBase: number,
  nameOffset: number,
): CrmRecord[] {
  return Array.from({ length: count }, (_, i) => {
    const slot = SCENARIO_ROTATION[i % SCENARIO_ROTATION.length];
    const n = nameOffset + i;
    return make(
      slot.entity,
      1,
      {
        full_name: `${SCENARIO_FIRST[n % SCENARIO_FIRST.length]} ${SCENARIO_LAST[(n * 3) % SCENARIO_LAST.length]}`,
        phone: `+91900000${phoneBase + i}`,
        source: ['web_form', 'whatsapp', 'referral'][i % 3],
        status: i % 2 === 0 ? 'new' : 'contacted',
        owner_id: ownerId,
        next_follow_up: day(i % 5),
        data: { ...slot.data },
      },
      (i % 20) + 1,
    );
  });
}

// The hand-written records above already give Karthik 6 and Divya 6.
seedRecords.push(...scenarioLeads('u2', 2, 7001, 0), ...scenarioLeads('u3', 14, 7101, 5));

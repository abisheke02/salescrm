/**
 * mocks/entityConfigs.ts
 *
 * TEMPORARY. A faithful mirror of backend/src/config/entities/*.yaml so the
 * frontend can be developed and demonstrated before the backend exists.
 *
 * Delete this the moment GET /api/:entity/schema is live. It is the second copy
 * of the entity configs, and a second copy always drifts - if you change a YAML
 * file, change it here too until this file is gone.
 */

import type { EntityConfig, FieldConfig } from '../types';

const generalFields: FieldConfig[] = [
  {
    name: 'full_name',
    label: 'Full name',
    type: 'text',
    required: true,
    validation: { minLength: 2, maxLength: 120 },
    showInList: true,
  },
  {
    name: 'phone',
    label: 'Phone',
    type: 'phone',
    required: true,
    validation: { pattern: '^\\+?[0-9]{10,15}$' },
    showInList: true,
    whatsappIdentity: true,
  },
  {
    name: 'email',
    label: 'Email',
    type: 'email',
    validation: { maxLength: 200 },
    showInList: true,
  },
  {
    name: 'source',
    label: 'Source',
    type: 'select',
    required: true,
    default: 'manual',
    options: [
      'manual',
      'web_form',
      'whatsapp',
      'instagram',
      'facebook',
      'referral',
      'walk_in',
      'import',
    ],
    showInList: true,
  },
  {
    name: 'status',
    label: 'Status',
    type: 'select',
    required: true,
    default: 'new',
    options: ['new', 'contacted', 'qualified', 'proposal', 'won', 'lost'],
    showInList: true,
    pipelineStage: true,
  },
  { name: 'owner_id', label: 'Owner', type: 'user', showInList: true },
  {
    name: 'lead_score',
    label: 'Lead score',
    type: 'number',
    calculated: true,
    formula: "IF(email != '', 20, 0) + IF(source == 'referral', 30, 0)",
  },
  {
    name: 'notes',
    label: 'Notes',
    type: 'textarea',
    validation: { maxLength: 5000 },
  },
  {
    name: 'next_follow_up',
    label: 'Next follow-up',
    type: 'date',
    showInList: true,
  },
];

const generalLead: EntityConfig = {
  key: 'general-lead',
  version: 1,
  label: 'Lead',
  labelPlural: 'Leads',
  icon: 'user-plus',
  description: 'Generic lead type used when no vertical template applies.',
  fields: generalFields,
  pipeline: {
    field: 'status',
    stages: [
      { value: 'new', label: 'New', color: 'slate' },
      { value: 'contacted', label: 'Contacted', color: 'blue' },
      { value: 'qualified', label: 'Qualified', color: 'indigo' },
      { value: 'proposal', label: 'Proposal', color: 'amber' },
      { value: 'won', label: 'Won', color: 'green', terminal: true },
      { value: 'lost', label: 'Lost', color: 'red', terminal: true },
    ],
    transitions: {
      enforce: true,
      rules: {
        new: { allowedNext: ['contacted', 'lost'] },
        contacted: { allowedNext: ['qualified', 'lost'] },
        qualified: { allowedNext: ['proposal', 'lost'] },
        proposal: { allowedNext: ['won', 'lost'] },
        won: { allowedNext: [] },
        lost: { allowedNext: [] },
      },
    },
  },
  publicForm: {
    enabled: true,
    writableFields: ['full_name', 'phone', 'email', 'notes'],
    onSubmit: {
      setSource: 'web_form',
      setStatus: 'new',
      route: true,
      rateLimitPerMinute: 10,
    },
  },
  permissions: {
    create: ['admin', 'manager', 'agent'],
    read: ['admin', 'manager', 'agent'],
    update: ['admin', 'manager', 'agent'],
    delete: ['admin'],
    scope: { agent: 'own' },
    filters: {
      agent: [{ field: 'owner_id', operator: '==', value: 'current_user' }],
    },
    fieldPermissions: {
      agent: { lead_score: 'readonly' },
      viewer: { lead_score: 'hidden', notes: 'readonly' },
    },
  },
};

const gymLead: EntityConfig = {
  key: 'gym-lead',
  version: 1,
  label: 'Gym Lead',
  labelPlural: 'Gym Leads',
  icon: 'dumbbell',
  description: 'Fitness/gym membership enquiry.',
  extends: 'general-lead',
  fields: [
    // The pipeline below replaces the parent's, so the inherited status
    // options must be replaced too. The backend config loader rejects a
    // mismatch here; it caught this exact bug.
    {
      name: 'status',
      label: 'Status',
      type: 'select',
      required: true,
      default: 'new',
      options: ['new', 'contacted', 'trial_booked', 'trial_done', 'negotiating', 'joined', 'lost'],
      showInList: true,
      pipelineStage: true,
    },
    {
      name: 'interested_in',
      label: 'Interested in',
      type: 'select',
      required: true,
      options: [
        'membership',
        'personal_training',
        'group_class',
        'day_pass',
        'corporate',
      ],
      showInList: true,
    },
    {
      name: 'preferred_timing',
      label: 'Preferred timing',
      type: 'select',
      options: ['early_morning', 'morning', 'afternoon', 'evening', 'night'],
    },
    {
      name: 'goal',
      label: 'Fitness goal',
      type: 'select',
      options: [
        'weight_loss',
        'muscle_gain',
        'general_fitness',
        'rehab',
        'sports_specific',
      ],
    },
    {
      name: 'trial_date',
      label: 'Trial session date',
      type: 'date',
      showInList: true,
    },
    {
      name: 'budget_monthly',
      label: 'Monthly budget (INR)',
      type: 'number',
      validation: { min: 0, max: 1000000 },
    },
  ],
  pipeline: {
    field: 'status',
    stages: [
      { value: 'new', label: 'New', color: 'slate' },
      { value: 'contacted', label: 'Contacted', color: 'blue' },
      { value: 'trial_booked', label: 'Trial booked', color: 'violet' },
      { value: 'trial_done', label: 'Trial done', color: 'indigo' },
      { value: 'negotiating', label: 'Negotiating', color: 'amber' },
      { value: 'joined', label: 'Joined', color: 'green', terminal: true },
      { value: 'lost', label: 'Lost', color: 'red', terminal: true },
    ],
    transitions: {
      enforce: true,
      rules: {
        new: { allowedNext: ['contacted', 'lost'] },
        contacted: { allowedNext: ['trial_booked', 'negotiating', 'lost'] },
        trial_booked: { allowedNext: ['trial_done', 'contacted', 'lost'] },
        trial_done: { allowedNext: ['negotiating', 'joined', 'lost'] },
        negotiating: { allowedNext: ['joined', 'lost'] },
        joined: { allowedNext: [] },
        lost: { allowedNext: [] },
      },
    },
  },
  publicForm: {
    enabled: true,
    writableFields: [
      'full_name',
      'phone',
      'email',
      'interested_in',
      'preferred_timing',
      'goal',
    ],
    onSubmit: {
      setSource: 'web_form',
      setStatus: 'new',
      route: true,
      rateLimitPerMinute: 10,
    },
  },
  permissions: generalLead.permissions,
  whatsapp: {
    onCreate: {
      template: 'gym_lead_welcome',
      variables: ['full_name', 'interested_in'],
    },
    onStageChange: {
      trial_booked: {
        template: 'gym_trial_confirmation',
        variables: ['full_name', 'trial_date'],
      },
    },
  },
};

const restaurantLead: EntityConfig = {
  key: 'restaurant-lead',
  version: 1,
  label: 'Restaurant Enquiry',
  labelPlural: 'Restaurant Enquiries',
  icon: 'utensils',
  description: 'Table booking, catering or bulk-order enquiry.',
  extends: 'general-lead',
  fields: [
    // The pipeline below replaces the parent's, so the inherited status
    // options must be replaced too. The backend config loader rejects a
    // mismatch here; it caught this exact bug.
    {
      name: 'status',
      label: 'Status',
      type: 'select',
      required: true,
      default: 'new',
      options: ['new', 'contacted', 'quoted', 'confirmed', 'cancelled'],
      showInList: true,
      pipelineStage: true,
    },
    {
      name: 'enquiry_type',
      label: 'Enquiry type',
      type: 'select',
      required: true,
      options: [
        'table_booking',
        'bulk_order',
        'catering',
        'private_event',
        'franchise',
      ],
      showInList: true,
    },
    { name: 'event_date', label: 'Date required', type: 'date', showInList: true },
    {
      name: 'party_size',
      label: 'Number of people',
      type: 'number',
      validation: { min: 1, max: 5000 },
      showInList: true,
    },
    {
      name: 'cuisine_preference',
      label: 'Cuisine preference',
      type: 'select',
      options: ['south_indian', 'north_indian', 'chinese', 'continental', 'mixed'],
    },
    {
      name: 'dietary_notes',
      label: 'Dietary requirements',
      type: 'textarea',
      validation: { maxLength: 1000 },
    },
    {
      name: 'estimated_value',
      label: 'Estimated value (INR)',
      type: 'number',
      validation: { min: 0, max: 10000000 },
    },
  ],
  pipeline: {
    field: 'status',
    stages: [
      { value: 'new', label: 'New', color: 'slate' },
      { value: 'contacted', label: 'Contacted', color: 'blue' },
      { value: 'quoted', label: 'Quoted', color: 'amber' },
      { value: 'confirmed', label: 'Confirmed', color: 'green', terminal: true },
      { value: 'cancelled', label: 'Cancelled', color: 'red', terminal: true },
    ],
    transitions: {
      enforce: true,
      rules: {
        new: { allowedNext: ['contacted', 'cancelled'] },
        contacted: { allowedNext: ['quoted', 'cancelled'] },
        quoted: { allowedNext: ['confirmed', 'cancelled'] },
        confirmed: { allowedNext: [] },
        cancelled: { allowedNext: [] },
      },
    },
  },
  publicForm: {
    enabled: true,
    writableFields: [
      'full_name',
      'phone',
      'email',
      'enquiry_type',
      'event_date',
      'party_size',
      'cuisine_preference',
      'dietary_notes',
    ],
    onSubmit: {
      setSource: 'web_form',
      setStatus: 'new',
      route: true,
      rateLimitPerMinute: 10,
    },
  },
  permissions: generalLead.permissions,
  whatsapp: {
    onCreate: {
      template: 'restaurant_enquiry_ack',
      variables: ['full_name', 'enquiry_type'],
    },
  },
};

const realEstateLead: EntityConfig = {
  key: 'real-estate-lead',
  version: 1,
  label: 'Property Enquiry',
  labelPlural: 'Property Enquiries',
  icon: 'home',
  description: 'Property buy/rent/sell enquiry.',
  extends: 'general-lead',
  fields: [
    // The pipeline below replaces the parent's, so the inherited status
    // options must be replaced too. The backend config loader rejects a
    // mismatch here; it caught this exact bug.
    {
      name: 'status',
      label: 'Status',
      type: 'select',
      required: true,
      default: 'new',
      options: ['new', 'contacted', 'qualified', 'site_visit', 'negotiating', 'booked', 'lost'],
      showInList: true,
      pipelineStage: true,
    },
    {
      name: 'intent',
      label: 'Intent',
      type: 'select',
      required: true,
      options: ['buy', 'rent', 'sell', 'lease_out', 'investment'],
      showInList: true,
    },
    {
      name: 'property_type',
      label: 'Property type',
      type: 'select',
      required: true,
      options: [
        'apartment',
        'independent_house',
        'villa',
        'plot',
        'commercial',
        'farmland',
      ],
      showInList: true,
    },
    {
      name: 'locality',
      label: 'Preferred locality',
      type: 'text',
      validation: { maxLength: 200 },
      showInList: true,
    },
    {
      name: 'budget_min',
      label: 'Budget from (INR)',
      type: 'number',
      validation: { min: 0, max: 1000000000 },
    },
    {
      name: 'budget_max',
      label: 'Budget to (INR)',
      type: 'number',
      validation: { min: 0, max: 1000000000 },
      mustBeGreaterThanOrEqual: 'budget_min',
    },
    {
      name: 'configuration',
      label: 'Configuration',
      type: 'select',
      options: ['1bhk', '2bhk', '3bhk', '4bhk', '5bhk_plus', 'not_applicable'],
    },
    {
      name: 'possession_timeline',
      label: 'Possession timeline',
      type: 'select',
      options: [
        'immediate',
        'within_3_months',
        'within_6_months',
        'within_1_year',
        'flexible',
      ],
    },
    {
      name: 'site_visit_date',
      label: 'Site visit date',
      type: 'date',
      showInList: true,
    },
    {
      name: 'financing_needed',
      label: 'Home loan assistance needed',
      type: 'boolean',
      default: false,
    },
  ],
  pipeline: {
    field: 'status',
    stages: [
      { value: 'new', label: 'New', color: 'slate' },
      { value: 'contacted', label: 'Contacted', color: 'blue' },
      { value: 'qualified', label: 'Qualified', color: 'indigo' },
      { value: 'site_visit', label: 'Site visit', color: 'violet' },
      { value: 'negotiating', label: 'Negotiating', color: 'amber' },
      { value: 'booked', label: 'Booked', color: 'green', terminal: true },
      { value: 'lost', label: 'Lost', color: 'red', terminal: true },
    ],
    transitions: {
      enforce: true,
      rules: {
        new: { allowedNext: ['contacted', 'lost'] },
        contacted: { allowedNext: ['qualified', 'lost'] },
        qualified: { allowedNext: ['site_visit', 'lost'] },
        site_visit: { allowedNext: ['negotiating', 'qualified', 'lost'] },
        negotiating: { allowedNext: ['booked', 'site_visit', 'lost'] },
        booked: { allowedNext: [] },
        lost: { allowedNext: [] },
      },
    },
  },
  publicForm: {
    enabled: true,
    writableFields: [
      'full_name',
      'phone',
      'email',
      'intent',
      'property_type',
      'locality',
      'budget_min',
      'budget_max',
      'configuration',
      'possession_timeline',
    ],
    onSubmit: {
      setSource: 'web_form',
      setStatus: 'new',
      route: true,
      rateLimitPerMinute: 10,
    },
  },
  permissions: generalLead.permissions,
  whatsapp: {
    onCreate: {
      template: 'property_enquiry_ack',
      variables: ['full_name', 'property_type', 'locality'],
    },
  },
};

/** Raw configs, exactly as the YAML files declare them (extends unresolved). */
export const rawEntityConfigs: EntityConfig[] = [
  generalLead,
  gymLead,
  restaurantLead,
  realEstateLead,
];

/**
 * Resolves `extends`: parent fields first, then child fields appended, with a
 * child field of the same name overriding the parent's. The child's pipeline
 * replaces the parent's outright.
 *
 * The real implementation of this lives in backend/src/config/index.ts. This
 * mirrors it so the mock serves the same shape the API will.
 */
export function resolveConfig(config: EntityConfig): EntityConfig {
  if (!config.extends) return config;

  const parent = rawEntityConfigs.find((c) => c.key === config.extends);
  if (!parent) {
    throw new Error(
      `Entity "${config.key}" extends unknown entity "${config.extends}"`,
    );
  }

  const merged: FieldConfig[] = [...resolveConfig(parent).fields];
  for (const field of config.fields) {
    const at = merged.findIndex((f) => f.name === field.name);
    if (at >= 0) merged[at] = { ...merged[at], ...field };
    else merged.push(field);
  }

  return { ...config, fields: merged };
}

export const entityConfigs: EntityConfig[] = rawEntityConfigs.map(resolveConfig);

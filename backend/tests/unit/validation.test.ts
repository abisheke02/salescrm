import { describe, expect, it } from 'vitest';
import {
  applyDefaults,
  isRequired,
  normalize,
  normalizePhone,
  validate,
} from '../../src/services/validation.js';
import type { EntityConfig } from '../../src/config/types.js';

const config: EntityConfig = {
  key: 'lead',
  version: 1,
  label: 'Lead',
  labelPlural: 'Leads',
  fields: [
    {
      name: 'full_name',
      label: 'Full name',
      type: 'text',
      required: true,
      validation: { minLength: 2, maxLength: 10 },
    },
    {
      name: 'phone',
      label: 'Phone',
      type: 'phone',
      required: true,
      validation: { pattern: '^\\+?[0-9]{10,15}$' },
    },
    { name: 'email', label: 'Email', type: 'email' },
    {
      name: 'status',
      label: 'Status',
      type: 'select',
      options: ['new', 'won'],
      pipelineStage: true,
    },
    { name: 'budget_min', label: 'Budget from', type: 'number', validation: { min: 0 } },
    {
      name: 'budget_max',
      label: 'Budget to',
      type: 'number',
      mustBeGreaterThanOrEqual: 'budget_min',
    },
    { name: 'score', label: 'Score', type: 'number', calculated: true, formula: '1+1' },
    { name: 'active', label: 'Active', type: 'boolean' },
  ],
  pipeline: {
    field: 'status',
    stages: [
      { value: 'new', label: 'New', color: 'slate' },
      { value: 'won', label: 'Won', color: 'green', terminal: true },
    ],
  },
  permissions: { create: ['admin'], read: ['admin'], update: ['admin'], delete: ['admin'] },
};

const valid = { full_name: 'Meera', phone: '+919000001042', status: 'new' };

describe('validate', () => {
  it('accepts a valid payload', () => {
    expect(validate(config, valid)).toEqual({});
  });

  it('rejects a missing required field', () => {
    const errors = validate(config, { phone: '+919000001042' });
    expect(errors.full_name).toMatch(/required/);
  });

  it('REJECTS an unknown field rather than dropping it', () => {
    const errors = validate(config, { ...valid, utm_source: 'google' });
    expect(errors.utm_source).toMatch(/not accepted/);
  });

  it('enforces minLength and maxLength', () => {
    expect(validate(config, { ...valid, full_name: 'M' }).full_name).toMatch(/at least 2/);
    expect(validate(config, { ...valid, full_name: 'ABCDEFGHIJK' }).full_name).toMatch(
      /at most 10/,
    );
  });

  it('enforces a regex pattern', () => {
    expect(validate(config, { ...valid, phone: '98765' }).phone).toMatch(/valid format/);
  });

  it('rejects an invalid email', () => {
    expect(validate(config, { ...valid, email: 'nope' }).email).toMatch(/valid email/);
  });

  it('rejects a select value outside the options', () => {
    expect(validate(config, { ...valid, status: 'elsewhere' }).status).toMatch(
      /allowed options/,
    );
  });

  it('enforces a numeric minimum', () => {
    expect(validate(config, { ...valid, budget_min: -5 }).budget_min).toMatch(/at least 0/);
  });

  it('enforces the cross-field rule budget_max >= budget_min', () => {
    const errors = validate(config, { ...valid, budget_min: 900, budget_max: 100 });
    expect(errors.budget_max).toMatch(/greater than or equal/);
  });

  it('allows budget_max >= budget_min', () => {
    expect(validate(config, { ...valid, budget_min: 100, budget_max: 900 })).toEqual({});
  });

  it('ignores a submitted calculated field instead of erroring', () => {
    expect(validate(config, { ...valid, score: 999 })).toEqual({});
  });

  it('unwraps a currency object rather than treating it as NaN', () => {
    const errors = validate(config, { ...valid, budget_min: { amount: 500, currency: 'INR' } });
    expect(errors.budget_min).toBeUndefined();
  });

  it('rejects a non-boolean for a boolean field', () => {
    expect(validate(config, { ...valid, active: 'yes' }).active).toMatch(/true or false/);
  });

  it('in partial mode, absent fields are not treated as missing', () => {
    expect(validate(config, { status: 'new' }, { partial: true })).toEqual({});
  });

  it('onlyFields restricts the accepted set — the public form rule', () => {
    const errors = validate(
      config,
      { full_name: 'Meera', status: 'won' },
      { onlyFields: ['full_name', 'phone'] },
    );
    expect(errors.status).toMatch(/not accepted/);
  });
});

describe('normalize', () => {
  it('lowercases and trims email', () => {
    const out = normalize(config, { ...valid, email: '  Meera@Example.COM ' });
    expect(out.email).toBe('meera@example.com');
  });

  it('trims text', () => {
    expect(normalize(config, { ...valid, full_name: '  Meera  ' }).full_name).toBe('Meera');
  });
});

describe('normalizePhone', () => {
  it('adds +91 to a bare 10-digit Indian number', () => {
    expect(normalizePhone('9000001042')).toBe('+919000001042');
  });

  it('keeps an existing country code', () => {
    expect(normalizePhone('+919000001042')).toBe('+919000001042');
  });

  it('strips separators', () => {
    expect(normalizePhone('+91 90000-01042')).toBe('+919000001042');
  });

  it('handles a 91-prefixed number without a plus', () => {
    expect(normalizePhone('919000001042')).toBe('+919000001042');
  });
});

describe('applyDefaults', () => {
  const withDefaults: EntityConfig = {
    ...config,
    fields: [
      ...config.fields,
      {
        name: 'source',
        label: 'Source',
        type: 'select',
        required: true,
        default: 'manual',
        options: ['manual', 'web_form'],
      },
    ],
  };

  it('fills a missing required field that declares a default', () => {
    expect(applyDefaults(withDefaults, { full_name: 'Meera' }).source).toBe('manual');
  });

  it('lets a payload that omits a defaulted required field pass validation', () => {
    expect(validate(withDefaults, applyDefaults(withDefaults, valid))).toEqual({});
  });

  it('never overwrites a value the caller sent', () => {
    expect(applyDefaults(withDefaults, { source: 'web_form' }).source).toBe('web_form');
  });

  it('treats an empty string as missing', () => {
    expect(applyDefaults(withDefaults, { source: '' }).source).toBe('manual');
  });

  it('does not mutate the input', () => {
    const input = { full_name: 'Meera' };
    applyDefaults(withDefaults, input);
    expect(input).toEqual({ full_name: 'Meera' });
  });
});

describe('requiredWhen - required only while another field has a value', () => {
  const when: EntityConfig = {
    ...config,
    fields: [
      { name: 'status', label: 'Status', type: 'select', options: ['new', 'contacted', 'lost'] },
      {
        name: 'next_follow_up',
        label: 'Next follow-up',
        type: 'date',
        requiredWhen: { field: 'status', in: ['contacted'] },
      },
    ],
  };
  const field = when.fields[1];

  it('is not required while the trigger has another value, or none', () => {
    expect(isRequired(field, { status: 'new' })).toBe(false);
    expect(isRequired(field, {})).toBe(false);
    expect(validate(when, { status: 'new' })).toEqual({});
  });

  it('is required while the trigger has a listed value', () => {
    expect(isRequired(field, { status: 'contacted' })).toBe(true);
    expect(validate(when, { status: 'contacted' })).toEqual({
      next_follow_up: 'Next follow-up is required',
    });
    expect(validate(when, { status: 'contacted', next_follow_up: '2026-12-10' })).toEqual({});
  });
});

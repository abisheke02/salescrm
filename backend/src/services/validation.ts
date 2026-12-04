/**
 * services/validation.ts - THE validator.
 *
 * Every write path calls this one function: the records API, public forms, the
 * website capture API, and CSV import. A second copy of validation logic is how
 * two paths drift and a public form ends up accepting what the API rejects.
 *
 * Server-side and authoritative. The frontend mirrors these rules for UX only
 * and is never trusted (SECURITY.md 4.4).
 */

import type { EntityConfig, FieldConfig } from '../config/types.js';

export type ValidationErrors = Record<string, string>;

export interface ValidateOptions {
  /** Restrict to a subset of fields, e.g. a public form's writable set. */
  onlyFields?: string[];
  /** Partial update: absent fields are not treated as missing. */
  partial?: boolean;
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

/** Currency values are {amount, currency} objects, never bare numbers. */
function unwrapNumeric(value: unknown): number {
  if (value && typeof value === 'object' && 'amount' in (value as object)) {
    return Number((value as { amount: unknown }).amount);
  }
  return Number(value);
}

/** True when the field must have a value given the rest of the payload. */
export function isRequired(field: FieldConfig, payload: Record<string, unknown>): boolean {
  if (field.required) return true;
  const when = field.requiredWhen;
  if (!when) return false;
  const other = payload[when.field];
  return !isEmpty(other) && when.in.includes(String(other));
}

export function validate(
  config: EntityConfig,
  payload: Record<string, unknown>,
  options: ValidateOptions = {},
): ValidationErrors {
  const errors: ValidationErrors = {};

  const inScope: FieldConfig[] = options.onlyFields
    ? config.fields.filter((f) => options.onlyFields!.includes(f.name))
    : config.fields;

  const declared = new Set(inScope.map((f) => f.name));

  // Unknown fields are REJECTED, not silently dropped. Dropping is how a client
  // believes data is captured when it is not.
  for (const key of Object.keys(payload)) {
    if (!declared.has(key)) {
      errors[key] = `Field "${key}" is not accepted on ${config.key}`;
    }
  }

  for (const field of inScope) {
    // Calculated fields are owned by the server; a submitted value is ignored,
    // not an error, so a client echoing a record back still saves.
    if (field.calculated) continue;

    const raw = payload[field.name];
    const absent = !(field.name in payload);

    if (options.partial && absent) continue;

    if (isRequired(field, payload) && isEmpty(raw)) {
      errors[field.name] = `${field.label} is required`;
      continue;
    }
    if (isEmpty(raw)) continue;

    const v = field.validation;

    switch (field.type) {
      case 'number':
      case 'currency': {
        const num = unwrapNumeric(raw);
        if (Number.isNaN(num)) {
          errors[field.name] = `${field.label} must be a number`;
          break;
        }
        if (v?.min !== undefined && num < v.min) {
          errors[field.name] = `${field.label} must be at least ${v.min}`;
        } else if (v?.max !== undefined && num > v.max) {
          errors[field.name] = `${field.label} must be at most ${v.max}`;
        }
        break;
      }

      case 'boolean':
        if (typeof raw !== 'boolean') {
          errors[field.name] = `${field.label} must be true or false`;
        }
        break;

      case 'select':
        if (field.options && !field.options.includes(String(raw))) {
          errors[field.name] = `${field.label} is not one of the allowed options`;
        } else if (field.optionsBy) {
          // Linked dropdown: e.g. "Website" is only valid when the type is Service.
          const parentValue = payload[field.optionsBy.field];
          const allowed =
            parentValue === undefined || parentValue === null || parentValue === ''
              ? undefined
              : field.optionsBy.options[String(parentValue)];
          if (allowed && !allowed.includes(String(raw))) {
            errors[field.name] = `${field.label} "${raw}" does not belong to ${String(parentValue)}`;
          }
        }
        break;

      case 'date':
        if (Number.isNaN(Date.parse(String(raw)))) {
          errors[field.name] = `${field.label} is not a valid date`;
        }
        break;

      default: {
        if (typeof raw !== 'string') {
          errors[field.name] = `${field.label} must be text`;
          break;
        }
        if (v?.minLength && raw.length < v.minLength) {
          errors[field.name] = `${field.label} must be at least ${v.minLength} characters`;
        } else if (v?.maxLength && raw.length > v.maxLength) {
          errors[field.name] = `${field.label} must be at most ${v.maxLength} characters`;
        } else if (v?.pattern && !new RegExp(v.pattern).test(raw)) {
          errors[field.name] = `${field.label} is not in a valid format`;
        } else if (field.type === 'email' && !EMAIL_RE.test(raw)) {
          errors[field.name] = `${field.label} is not a valid email address`;
        }
        break;
      }
    }

    // Cross-field rule, e.g. budget_max >= budget_min.
    if (field.mustBeGreaterThanOrEqual && !errors[field.name]) {
      const other = payload[field.mustBeGreaterThanOrEqual];
      if (!isEmpty(other) && unwrapNumeric(raw) < unwrapNumeric(other)) {
        const otherField = config.fields.find(
          (f) => f.name === field.mustBeGreaterThanOrEqual,
        );
        errors[field.name] =
          `${field.label} must be greater than or equal to ${otherField?.label ?? 'the minimum'}`;
      }
    }
  }

  return errors;
}

/** Normalization applied on save. Runs after validation, never instead of it. */
export function normalize(
  config: EntityConfig,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...payload };

  for (const field of config.fields) {
    const value = out[field.name];
    if (isEmpty(value)) continue;

    if (field.type === 'email' && typeof value === 'string') {
      out[field.name] = value.trim().toLowerCase();
    } else if (field.type === 'phone' && typeof value === 'string') {
      out[field.name] = normalizePhone(value);
    } else if (typeof value === 'string') {
      out[field.name] = value.trim();
    }
  }

  return out;
}

/**
 * E.164-ish normalization for Indian numbers, which is what these clients have.
 * A 10-digit local number gains +91; anything already carrying a country code
 * is left alone beyond stripping separators.
 */
export function normalizePhone(input: string, defaultCountry = '91'): string {
  const trimmed = input.trim();
  const hadPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');

  if (hadPlus) return `+${digits}`;
  if (digits.length === 10) return `+${defaultCountry}${digits}`;
  if (digits.startsWith(defaultCountry) && digits.length > 10) return `+${digits}`;
  return `+${digits}`;
}

/**
 * Fill empty fields that declare a `default` in config.
 *
 * Runs BEFORE validation on create, so a required field that has a default
 * (status: new, source: manual) is satisfied without every caller having to
 * send it. Without this, a create that omits status fails as "Status is
 * required" even though the config says what it should be.
 */
export function applyDefaults(
  config: EntityConfig,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...payload };
  for (const field of config.fields) {
    if (field.default === undefined || field.calculated) continue;
    if (isEmpty(out[field.name])) out[field.name] = field.default;
  }
  return out;
}

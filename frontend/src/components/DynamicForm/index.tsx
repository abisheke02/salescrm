/**
 * components/DynamicForm/ - Renders a form from an entity config.
 *
 * Given a list of FieldConfig, it renders the fields. It does not know what a
 * "gym lead" is, and must not. Any `if (entity === 'gym-lead')` in this file is
 * a bug.
 *
 * Rules
 *   - Client validation is UX ONLY. The server validates independently and is
 *     the authority (SECURITY.md 4.4). Server field errors are merged in and
 *     take precedence.
 *   - An unknown field type renders a labelled fallback rather than crashing -
 *     a config edit must never white-screen the app.
 *   - Reused verbatim by publicForms, which passes the public schema (only
 *     writableFields).
 *   - Labels come from config. No hardcoded copy per vertical.
 */

import { useMemo, useState } from 'react';
import type { FieldConfig, RecordPayload, User } from '../../types';

interface Props {
  fields: FieldConfig[];
  initial?: RecordPayload;
  users?: User[];
  submitLabel?: string;
  serverErrors?: Record<string, string>;
  busy?: boolean;
  onSubmit: (payload: RecordPayload) => void;
  onCancel?: () => void;
}

function humanize(value: string): string {
  return value
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/** UX-only mirror of the server rules. Never a substitute for them. */
function clientValidate(
  fields: FieldConfig[],
  values: RecordPayload,
): Record<string, string> {
  const errors: Record<string, string> = {};

  for (const field of fields) {
    const raw = values[field.name];
    const empty = raw === undefined || raw === null || raw === '';

    if (field.required && empty) {
      errors[field.name] = `${field.label} is required`;
      continue;
    }
    if (empty) continue;

    const v = field.validation;
    if (field.type === 'number') {
      const num = Number(raw);
      if (Number.isNaN(num)) errors[field.name] = `${field.label} must be a number`;
      else if (v?.min !== undefined && num < v.min)
        errors[field.name] = `${field.label} must be at least ${v.min}`;
      else if (v?.max !== undefined && num > v.max)
        errors[field.name] = `${field.label} must be at most ${v.max}`;
    } else if (typeof raw === 'string') {
      if (v?.minLength && raw.length < v.minLength)
        errors[field.name] = `${field.label} must be at least ${v.minLength} characters`;
      else if (v?.maxLength && raw.length > v.maxLength)
        errors[field.name] = `${field.label} must be at most ${v.maxLength} characters`;
      else if (v?.pattern && !new RegExp(v.pattern).test(raw))
        errors[field.name] = `${field.label} is not in a valid format`;
      else if (field.type === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw))
        errors[field.name] = `${field.label} is not a valid email address`;
    }

    if (field.mustBeGreaterThanOrEqual) {
      const other = values[field.mustBeGreaterThanOrEqual];
      if (other !== undefined && other !== null && other !== '') {
        if (Number(raw) < Number(other)) {
          errors[field.name] = `${field.label} must be greater than or equal to the minimum`;
        }
      }
    }
  }

  return errors;
}

export function DynamicForm({
  fields,
  initial,
  users = [],
  submitLabel = 'Save',
  serverErrors,
  busy,
  onSubmit,
  onCancel,
}: Props) {
  const [values, setValues] = useState<RecordPayload>(() => {
    const seeded: RecordPayload = {};
    for (const field of fields) {
      const existing = initial?.[field.name];
      seeded[field.name] =
        existing !== undefined && existing !== null
          ? existing
          : (field.default ?? (field.type === 'boolean' ? false : ''));
    }
    return seeded;
  });
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);

  const clientErrors = useMemo(() => clientValidate(fields, values), [fields, values]);

  // Server errors win - they are the authoritative ones.
  const errors = { ...clientErrors, ...(serverErrors ?? {}) };

  const set = (name: string, value: unknown) =>
    setValues((prev) => ({ ...prev, [name]: value }));

  const showError = (name: string) =>
    (submitted || touched[name]) && errors[name] ? errors[name] : undefined;

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (Object.keys(clientErrors).length > 0) return;

    // Strip empty optional values so the server sees absence, not "".
    const payload: RecordPayload = {};
    for (const field of fields) {
      const value = values[field.name];
      if (value === '' && !field.required) continue;
      payload[field.name] = value;
    }
    onSubmit(payload);
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div className="form-grid">
        {fields.map((field) => {
          const error = showError(field.name);
          const wide = field.type === 'textarea';
          return (
            <div
              key={field.name}
              className={`form-field${wide ? ' wide' : ''}${error ? ' invalid' : ''}`}
            >
              <label htmlFor={`f-${field.name}`}>
                {field.label}
                {field.required && <span className="req">*</span>}
              </label>

              <FieldInput
                field={field}
                value={values[field.name]}
                users={users}
                onChange={(value) => set(field.name, value)}
                onBlur={() => setTouched((t) => ({ ...t, [field.name]: true }))}
              />

              {field.whatsappIdentity && !error && (
                <div className="hint">Used as the WhatsApp identity</div>
              )}
              {error && <div className="err">{error}</div>}
            </div>
          );
        })}
      </div>

      <div className="form-actions">
        {onCancel && (
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : submitLabel}
        </button>
      </div>
    </form>
  );
}

interface FieldInputProps {
  field: FieldConfig;
  value: unknown;
  users: User[];
  onChange: (value: unknown) => void;
  onBlur: () => void;
}

function FieldInput({ field, value, users, onChange, onBlur }: FieldInputProps) {
  const id = `f-${field.name}`;
  const str = value === undefined || value === null ? '' : String(value);

  switch (field.type) {
    case 'textarea':
      return (
        <textarea
          id={id}
          value={str}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          maxLength={field.validation?.maxLength}
        />
      );

    case 'select':
      return (
        <select id={id} value={str} onChange={(e) => onChange(e.target.value)} onBlur={onBlur}>
          <option value="">—</option>
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>
              {humanize(option)}
            </option>
          ))}
        </select>
      );

    case 'user':
      return (
        <select id={id} value={str} onChange={(e) => onChange(e.target.value)} onBlur={onBlur}>
          <option value="">Unassigned</option>
          {users
            .filter((u) => u.active)
            .map((user) => (
              <option key={user.id} value={user.id}>
                {user.name}
              </option>
            ))}
        </select>
      );

    case 'boolean':
      return (
        <div className="checkbox">
          <input
            id={id}
            type="checkbox"
            checked={Boolean(value)}
            onChange={(e) => onChange(e.target.checked)}
            onBlur={onBlur}
          />
          <span className="muted">Yes</span>
        </div>
      );

    case 'number':
      return (
        <input
          id={id}
          type="number"
          value={str}
          min={field.validation?.min}
          max={field.validation?.max}
          onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
          onBlur={onBlur}
        />
      );

    case 'date':
      return (
        <input
          id={id}
          type="date"
          value={str}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
        />
      );

    case 'email':
      return (
        <input
          id={id}
          type="email"
          value={str}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
        />
      );

    case 'phone':
      return (
        <input
          id={id}
          type="tel"
          value={str}
          placeholder="+91…"
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
        />
      );

    case 'text':
      return (
        <input
          id={id}
          type="text"
          value={str}
          maxLength={field.validation?.maxLength}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
        />
      );

    default:
      // Unknown field type: render something usable and say so, rather than
      // crashing the page over a config edit.
      return (
        <>
          <input
            id={id}
            type="text"
            value={str}
            onChange={(e) => onChange(e.target.value)}
            onBlur={onBlur}
          />
          <div className="hint">
            Unknown field type "{(field as FieldConfig).type}" — rendered as text
          </div>
        </>
      );
  }
}

export { humanize };

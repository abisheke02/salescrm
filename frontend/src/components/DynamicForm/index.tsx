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

import { compileFormula } from '../../shared/formulaEngine';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../services/api';
import type { FieldConfig, LinkRef, RecordPayload, User } from '../../types';

interface Props {
  fields: FieldConfig[];
  initial?: RecordPayload;
  users?: User[];
  /** Names of the records the lookup fields already point at. */
  links?: Record<string, LinkRef>;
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

/** Live preview of calculated fields (GST, totals). The server recomputes and stores them. */
function withCalculated(fields: FieldConfig[], values: RecordPayload): RecordPayload {
  const out: RecordPayload = { ...values };
  for (const field of fields) {
    if (!field.calculated || !field.formula) continue;
    try {
      const num = (v: unknown) => (v === '' || v === null || v === undefined ? null : v);
      const input = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, num(v)]));
      const value = compileFormula(field.formula)(input);
      out[field.name] = typeof value === 'number' ? Math.round(value * 100) / 100 : (value ?? '');
    } catch {
      out[field.name] = '';
    }
  }
  return out;
}

/** Mirrors the server's isRequired: always, or while another field has one of the listed values. */
function isRequired(field: FieldConfig, values: RecordPayload): boolean {
  if (field.required) return true;
  const when = field.requiredWhen;
  if (!when) return false;
  const other = values[when.field];
  return other !== undefined && other !== null && other !== '' && when.in.includes(String(other));
}

/** UX-only mirror of the server rules. Never a substitute for them. */
function clientValidate(
  fields: FieldConfig[],
  values: RecordPayload,
): Record<string, string> {
  const errors: Record<string, string> = {};

  for (const field of fields) {
    if (field.calculated) continue;
    const raw = values[field.name];
    const empty = raw === undefined || raw === null || raw === '';

    // Left empty, an automatic number is given by the server on save.
    if (isRequired(field, values) && empty && !field.autoNumber) {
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
  links = {},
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

  // The values the form opened with. On edit, only fields this edit changes are
  // checked - the same rule as the server - so an old record missing a field
  // added later can still be saved (UX review, item 9).
  const [opened] = useState(values);
  const clientErrors = useMemo(() => {
    const all = clientValidate(fields, values);
    if (!initial) return all;
    const differs = (name: string) =>
      JSON.stringify(values[name] ?? '') !== JSON.stringify(opened[name] ?? '');
    const changed = (f: FieldConfig) =>
      differs(f.name) ||
      (f.optionsBy !== undefined && differs(f.optionsBy.field)) ||
      (f.requiredWhen !== undefined && differs(f.requiredWhen.field));
    return Object.fromEntries(
      Object.entries(all).filter(([name]) => {
        const f = fields.find((x) => x.name === name);
        return f ? changed(f) : true;
      }),
    );
  }, [fields, values, initial, opened]);

  // Server errors win - they are the authoritative ones.
  const errors = { ...clientErrors, ...(serverErrors ?? {}) };

  const set = (name: string, value: unknown) =>
    setValues((prev) => {
      const next = { ...prev, [name]: value };
      // A linked dropdown whose value no longer belongs to its parent is cleared:
      // switch Product -> Service and "Billing CRM" goes, rather than being
      // rejected by the server on save.
      for (const field of fields) {
        const by = field.optionsBy;
        if (!by || by.field !== name) continue;
        const allowed = value ? by.options[String(value)] : undefined;
        if (allowed && next[field.name] && !allowed.includes(String(next[field.name]))) {
          next[field.name] = '';
        }
      }
      return next;
    });

  const showError = (name: string) =>
    (submitted || touched[name]) && errors[name] ? errors[name] : undefined;

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (Object.keys(clientErrors).length > 0) return;

    // Strip empty optional values so the server sees absence, not "".
    const payload: RecordPayload = {};
    for (const field of fields) {
      if (field.calculated) continue;
      const value = values[field.name];
      if (value === '' && (!field.required || field.autoNumber)) continue;
      payload[field.name] = value;
    }
    onSubmit(payload);
  }

  const shown = withCalculated(fields, values);
  // Checkboxes drawn beside another field are not given a cell of their own.
  const besides = (name: string) => fields.filter((f) => f.besideField === name);

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div className="form-grid">
        {fields.map((field) => {
          if (field.besideField && fields.some((f) => f.name === field.besideField)) return null;
          const error = showError(field.name);
          const wide = field.type === 'textarea';
          return (
            <div
              key={field.name}
              className={`form-field${wide ? ' wide' : ''}${error ? ' invalid' : ''}`}
            >
              <label htmlFor={`f-${field.name}`}>
                {field.label}
                {isRequired(field, values) && !(field.autoNumber && !initial) && (
                  <span className="req">*</span>
                )}
              </label>

              <div className={besides(field.name).length ? 'with-beside' : undefined}>
                {field.calculated ? (
                  <input
                    id={`f-${field.name}`}
                    className="calc"
                    readOnly
                    tabIndex={-1}
                    value={
                      typeof shown[field.name] === 'number'
                        ? (shown[field.name] as number).toLocaleString('en-IN')
                        : String(shown[field.name] ?? '')
                    }
                    placeholder="Worked out automatically"
                  />
                ) : (
                  <FieldInput
                    field={field}
                    value={values[field.name]}
                    users={users}
                    linkName={links[field.name]?.name}
                    parentValue={field.optionsBy ? values[field.optionsBy.field] : undefined}
                    placeholder={field.autoNumber && !initial ? `Automatic (${field.autoNumber.prefix}…)` : undefined}
                    onChange={(value) => set(field.name, value)}
                    onBlur={() => setTouched((t) => ({ ...t, [field.name]: true }))}
                  />
                )}
                {besides(field.name).map((b) => (
                  <label key={b.name} className="beside-check">
                    <input
                      type="checkbox"
                      checked={Boolean(values[b.name])}
                      onChange={(e) => set(b.name, e.target.checked)}
                    />
                    {b.label}
                  </label>
                ))}
              </div>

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
  linkName?: string;
  /** For a linked dropdown: the current value of the field it depends on. */
  parentValue?: unknown;
  placeholder?: string;
  onChange: (value: unknown) => void;
  onBlur: () => void;
}

/**
 * Pick a record of another entity by typing part of its name. The value kept is
 * the record id; the server checks it exists and that this user may see it.
 */
function LookupInput({
  id,
  field,
  value,
  initialName,
  onChange,
  onBlur,
}: {
  id: string;
  field: FieldConfig;
  value: string;
  initialName?: string;
  onChange: (value: unknown) => void;
  onBlur: () => void;
}) {
  const [text, setText] = useState(initialName ?? '');
  const [options, setOptions] = useState<{ id: string; name: string }[]>([]);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    if (!open || !field.lookupEntity) return;
    const mine = ++seq.current;
    const timer = setTimeout(async () => {
      try {
        const page = await api.list(field.lookupEntity!, {
          search: text || undefined,
          pageSize: 8,
          sortField: 'full_name',
          sortDirection: 'asc',
        });
        if (mine === seq.current) {
          setOptions(page.rows.map((r) => ({ id: r.id, name: r.full_name })));
          setFailed(false);
        }
      } catch {
        if (mine === seq.current) setFailed(true);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [text, open, field.lookupEntity]);

  return (
    <div className="lookup">
      <input
        id={id}
        type="text"
        autoComplete="off"
        placeholder="Type to search…"
        value={text}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          // Typing clears the link until a record is picked: free text is never saved here.
          if (value) onChange('');
        }}
        onBlur={() => {
          // Let a click on an option land before the list closes.
          setTimeout(() => setOpen(false), 150);
          onBlur();
        }}
      />
      {value && (
        <button
          type="button"
          className="lookup-clear"
          aria-label={`Clear ${field.label}`}
          onClick={() => {
            setText('');
            onChange('');
          }}
        >
          ×
        </button>
      )}
      {open && (
        <ul className="lookup-menu" role="listbox">
          {failed && <li className="muted">Could not load the list</li>}
          {!failed && options.length === 0 && <li className="muted">No matches</li>}
          {options.map((option) => (
            <li
              key={option.id}
              role="option"
              aria-selected={option.id === value}
              onMouseDown={(e) => {
                e.preventDefault();
                setText(option.name);
                onChange(option.id);
                setOpen(false);
              }}
            >
              {option.name}
            </li>
          ))}
        </ul>
      )}
      {!value && text && !open && <div className="hint">Pick from the list to link it</div>}
    </div>
  );
}

function FieldInput({
  field,
  value,
  users,
  linkName,
  parentValue,
  placeholder,
  onChange,
  onBlur,
}: FieldInputProps) {
  const id = `f-${field.name}`;
  const str = value === undefined || value === null ? '' : String(value);

  switch (field.type) {
    case 'lookup':
      return (
        <LookupInput
          id={id}
          field={field}
          value={str}
          initialName={linkName}
          onChange={onChange}
          onBlur={onBlur}
        />
      );

    case 'currency': {
      // Stored as a number, or as {amount, currency} by older imports.
      const amount =
        value && typeof value === 'object' && 'amount' in (value as object)
          ? String((value as { amount: unknown }).amount ?? '')
          : str;
      return (
        <div className="money">
          <input
            id={id}
            type="number"
            inputMode="decimal"
            step="any"
            value={amount}
            min={field.validation?.min}
            onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
            onBlur={onBlur}
          />
        </div>
      );
    }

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

    case 'select': {
      // Linked dropdown: only the options that belong to the parent's value. With
      // no parent chosen yet, ask for it first rather than offer everything.
      const by = field.optionsBy;
      const parentSet = parentValue !== undefined && parentValue !== null && parentValue !== '';
      // A copy: the arrays belong to the cached schema and must not be mutated.
      const options = [
        ...(by ? (parentSet ? (by.options[String(parentValue)] ?? []) : []) : (field.options ?? [])),
      ];
      // Keep an old value visible even if it is no longer offered.
      if (str && !options.includes(str)) options.unshift(str);
      return (
        <select
          id={id}
          value={str}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          disabled={!!by && !parentSet && !str}
        >
          <option value="">{by && !parentSet ? 'Choose the type first' : '—'}</option>
          {options.map((option) => (
            <option key={option} value={option}>
              {humanize(option)}
            </option>
          ))}
        </select>
      );
    }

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
          placeholder={placeholder}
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

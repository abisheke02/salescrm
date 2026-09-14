/**
 * features/publicForms/ - External lead-capture forms.
 *
 * The only unauthenticated part of the frontend. Route: /f/:entityKey
 *
 * Renders from the PUBLIC schema, which contains only the entity config's
 * publicForm.writableFields. The full schema is never exposed here - it would
 * advertise internal fields to anyone who views source.
 *
 * Reuses DynamicForm. No second form renderer.
 */

import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { DynamicForm } from '../../components/DynamicForm';
import { api, errorMessage, isApiError } from '../../services/api';
import type { PublicEntitySchema, RecordPayload } from '../../types';

export default function PublicFormPage() {
  const { entityKey = '' } = useParams();

  const [schema, setSchema] = useState<PublicEntitySchema | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  // Honeypot: a real person never fills this. Bots fill everything.
  const [trap, setTrap] = useState('');
  const [openedAt] = useState(() => Date.now());

  useEffect(() => {
    api
      .getPublicSchema(entityKey)
      .then(setSchema)
      .catch((err) => setError(errorMessage(err)));
  }, [entityKey]);

  async function handleSubmit(payload: RecordPayload) {
    // Bot filtering, silently. Never tell a bot why it failed.
    if (trap !== '' || Date.now() - openedAt < 1500) {
      setDone(true);
      return;
    }

    setBusy(true);
    setFormErrors({});
    try {
      await api.submitPublic(entityKey, payload);
      setDone(true);
    } catch (err) {
      if (isApiError(err) && err.fields) setFormErrors(err.fields);
      // Errors stay generic to the caller. The detail goes to the server log.
      else setError('Could not submit that just now. Please try again shortly.');
    } finally {
      setBusy(false);
    }
  }

  // Full-view layout: the page uses the whole viewport, and the field grid
  // (see .public-form in index.css) adds columns as the screen widens, so a
  // wide screen gets 3-4 columns instead of two stretched ones.
  const shell = (children: React.ReactNode) => (
    <div className="public-form">{children}</div>
  );

  if (error && !schema) return shell(<div className="banner error">{error}</div>);
  if (!schema) return shell(<div className="empty">Loading…</div>);

  if (done) {
    return shell(
      <div className="card card-pad" style={{ textAlign: 'center', padding: 44 }}>
        <h1 style={{ fontSize: 19, margin: '0 0 8px' }}>Thank you</h1>
        <p className="muted" style={{ margin: 0 }}>
          We have your details and will be in touch shortly.
        </p>
      </div>,
    );
  }

  return shell(
    <>
      <div style={{ marginBottom: 18 }}>
        <h1 style={{ fontSize: 20, margin: '0 0 4px' }}>{schema.label} enquiry</h1>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          Fill this in and someone will get back to you.
        </p>
      </div>

      <div className="banner info">
        Public, unauthenticated route. This form can write only the{' '}
        {schema.fields.length} field{schema.fields.length === 1 ? '' : 's'} declared in{' '}
        <code>publicForm.writableFields</code> — it cannot set status, owner or any internal
        field. Rate limit: {schema.rateLimitPerMinute}/min.
      </div>

      {error && <div className="banner error">{error}</div>}

      <div className="card card-pad">
        {/* Honeypot. Hidden from people, not from bots. */}
        <div style={{ position: 'absolute', left: -9999 }} aria-hidden="true">
          <label htmlFor="company_website">Company website</label>
          <input
            id="company_website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={trap}
            onChange={(e) => setTrap(e.target.value)}
          />
        </div>

        <DynamicForm
          fields={schema.fields}
          serverErrors={formErrors}
          busy={busy}
          submitLabel="Submit enquiry"
          onSubmit={handleSubmit}
        />
      </div>
    </>,
  );
}

/**
 * features/forms/ - Form management, in two clearly separated halves.
 *
 *   HOSTED FORMS - ours. Built here from a template or from scratch, hosted at
 *   /f/:slug, embeddable on a client site. We own the definition and the
 *   submission endpoint.
 *
 *   META INSTANT FORMS - theirs. Authored in Meta Ads Manager and imported
 *   read-only. We cannot create or edit one from here; the Marketing API does
 *   not offer that. What we DO own is the field mapping that turns a Meta
 *   submission into a record, and that is what this tab edits.
 *
 * Keeping these apart matters. A builder that appeared to "create a Meta form"
 * would be a button that cannot work.
 *
 * The builder's central rule: a form field POINTS AT an entity config field. A
 * form cannot invent fields. If a field is missing, it gets added to the entity
 * config in Admin - that is where field definitions live, and it is what keeps
 * validation, storage and reporting consistent for every source.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { DynamicForm } from '../../components/DynamicForm';
import { api, errorMessage, session } from '../../services/api';
import type {
  AvailableFormField,
  EntityConfig,
  ExternalForm,
  FieldConfig,
  FieldMapping,
  FormDefinition,
  FormTemplate,
} from '../../types';

type Tab = 'hosted' | 'meta';

export default function FormsPage() {
  const [tab, setTab] = useState<Tab>('hosted');
  const [forms, setForms] = useState<FormDefinition[]>([]);
  const [externalForms, setExternalForms] = useState<ExternalForm[]>([]);
  const [entities, setEntities] = useState<EntityConfig[]>([]);
  const [editing, setEditing] = useState<FormDefinition | null>(null);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const role = session.getActor().role;
  const canEdit = role === 'admin' || role === 'manager';

  const load = useCallback(async () => {
    setError(null);
    try {
      const [f, e] = await Promise.all([api.listForms(), api.listEntities()]);
      setForms(f);
      setEntities(e);
      try {
        setExternalForms(await api.listExternalForms());
      } catch {
        // An agent cannot read integrations. The hosted tab still works.
        setExternalForms([]);
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (editing) {
    return (
      <FormBuilder
        form={editing}
        entities={entities}
        onClose={() => setEditing(null)}
        onSaved={async () => {
          setEditing(null);
          await load();
        }}
      />
    );
  }

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>Forms</h1>
          <p>Lead-capture forms — the ones we host, and the ones Meta hosts.</p>
        </div>
        {tab === 'hosted' && canEdit && (
          <button className="btn btn-primary" onClick={() => setPicking(true)}>
            New form
          </button>
        )}
      </div>

      <div className="toolbar">
        <div className="seg">
          <button className={tab === 'hosted' ? 'on' : ''} onClick={() => setTab('hosted')}>
            Hosted forms ({forms.length})
          </button>
          <button className={tab === 'meta' ? 'on' : ''} onClick={() => setTab('meta')}>
            Meta Instant Forms ({externalForms.length})
          </button>
        </div>
      </div>

      {error && <div className="banner error">{error}</div>}

      {tab === 'hosted' ? (
        <HostedForms
          forms={forms}
          canEdit={canEdit}
          onEdit={setEditing}
          onChanged={load}
        />
      ) : (
        <MetaForms forms={externalForms} entities={entities} canEdit={canEdit} onChanged={load} />
      )}

      {picking && (
        <TemplatePicker
          entities={entities}
          onClose={() => setPicking(false)}
          onPick={(form) => {
            setPicking(false);
            setEditing(form);
          }}
        />
      )}
    </div>
  );
}

// --- hosted forms list -----------------------------------------------------

function HostedForms({
  forms,
  canEdit,
  onEdit,
  onChanged,
}: {
  forms: FormDefinition[];
  canEdit: boolean;
  onEdit: (form: FormDefinition) => void;
  onChanged: () => void;
}) {
  const [error, setError] = useState<string | null>(null);

  async function handleDelete(form: FormDefinition) {
    if (!confirm(`Delete "${form.name}"? The public URL stops working immediately.`)) return;
    try {
      await api.deleteForm(form.id);
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (forms.length === 0) {
    return <div className="card"><div className="empty">No forms yet.</div></div>;
  }

  return (
    <>
      {error && <div className="banner error">{error}</div>}
      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              <th style={{ cursor: 'default' }}>Form</th>
              <th style={{ cursor: 'default' }}>Writes to</th>
              <th style={{ cursor: 'default' }}>Fields</th>
              <th style={{ cursor: 'default' }}>Status</th>
              <th style={{ cursor: 'default' }}>30d</th>
              <th style={{ cursor: 'default' }}>Public URL</th>
              <th style={{ cursor: 'default' }}></th>
            </tr>
          </thead>
          <tbody>
            {forms.map((form) => (
              <tr key={form.id}>
                <td>
                  <strong>{form.name}</strong>
                  {form.fromTemplate && (
                    <div className="muted" style={{ fontSize: 11.5 }}>
                      from template: {form.fromTemplate}
                    </div>
                  )}
                </td>
                <td><span className="chip">{form.targetEntity}</span></td>
                <td>{form.fields.length}</td>
                <td>
                  <span className={`badge ${form.status === 'published' ? 'green' : 'slate'}`}>
                    {form.status}
                  </span>
                </td>
                <td>{form.submissionsLast30d}</td>
                <td>
                  <Link
                    to={`/f/${form.targetEntity}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open the public form in a new tab"
                  >
                    /f/{form.slug} ↗
                  </Link>
                </td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  {canEdit && (
                    <>
                      <button className="btn btn-sm" onClick={() => onEdit(form)}>Edit</button>{' '}
                      <button className="btn btn-sm btn-danger" onClick={() => handleDelete(form)}>
                        Delete
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ fontSize: 12 }}>
        The public route currently renders from the entity's <code>publicForm</code> config, so
        every hosted form for an entity resolves to <code>/f/:entityKey</code>. Per-slug routing
        lands with the backend.
      </p>
    </>
  );
}

// --- template picker -------------------------------------------------------

function blankForm(entityKey: string): FormDefinition {
  const now = new Date().toISOString();
  return {
    id: `f${Date.now()}`,
    slug: '',
    name: '',
    targetEntity: entityKey,
    status: 'draft',
    fields: [],
    settings: {
      headline: '',
      submitLabel: 'Submit',
      thankYouMessage: 'Thank you — we will be in touch shortly.',
      rateLimitPerMinute: 10,
      allowedDomains: [],
    },
    createdAt: now,
    updatedAt: now,
    submissionsLast30d: 0,
  };
}

function TemplatePicker({
  entities,
  onClose,
  onPick,
}: {
  entities: EntityConfig[];
  onClose: () => void;
  onPick: (form: FormDefinition) => void;
}) {
  const [templates, setTemplates] = useState<FormTemplate[]>([]);
  const [blankEntity, setBlankEntity] = useState(entities[0]?.key ?? '');

  useEffect(() => {
    api.listTemplates().then(setTemplates);
  }, []);

  function fromTemplate(template: FormTemplate) {
    const now = new Date().toISOString();
    onPick({
      id: `f${Date.now()}`,
      slug: template.key,
      name: template.name,
      targetEntity: template.targetEntity,
      status: 'draft',
      fields: template.fields,
      settings: { ...template.settings, allowedDomains: [] },
      createdAt: now,
      updatedAt: now,
      submissionsLast30d: 0,
      fromTemplate: template.key,
    });
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>New form</h2>
          <button className="btn btn-sm" onClick={onClose}>Close</button>
        </div>
        <div className="modal-body">
          <section className="drawer-section">
            <h3>Start from scratch</h3>
            <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
              An empty form. You pick every field yourself.
            </p>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <select
                value={blankEntity}
                onChange={(e) => setBlankEntity(e.target.value)}
                style={{ width: 'auto' }}
              >
                {entities.map((entity) => (
                  <option key={entity.key} value={entity.key}>{entity.labelPlural}</option>
                ))}
              </select>
              <button className="btn" onClick={() => onPick(blankForm(blankEntity))}>
                Build manually
              </button>
            </div>
          </section>

          <section className="drawer-section">
            <h3>Start from a template</h3>
            <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
              A field selection and some copy, nothing more — you get the same editable form
              either way.
            </p>
            <div className="template-grid">
              {templates.map((template) => (
                <button
                  className="template-card"
                  key={template.key}
                  onClick={() => fromTemplate(template)}
                >
                  <div className="template-head">
                    <strong>{template.name}</strong>
                    <span className="chip">{template.vertical}</span>
                  </div>
                  <p className="muted">{template.description}</p>
                  <div className="muted" style={{ fontSize: 11.5 }}>
                    {template.fields.length} fields → {template.targetEntity}
                  </div>
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

// --- builder ---------------------------------------------------------------

function FormBuilder({
  form: initial,
  entities,
  onClose,
  onSaved,
}: {
  form: FormDefinition;
  entities: EntityConfig[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<FormDefinition>(initial);
  const [available, setAvailable] = useState<AvailableFormField[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const entity = entities.find((e) => e.key === form.targetEntity);

  useEffect(() => {
    api.availableFormFields(form.targetEntity).then(setAvailable).catch(() => setAvailable([]));
  }, [form.targetEntity]);

  const used = new Set(form.fields.map((f) => f.entityField));
  const addable = available.filter((f) => !f.blockedReason && !used.has(f.name));
  const blocked = available.filter((f) => f.blockedReason);

  /** Preview renders through the real DynamicForm - what you see is what ships. */
  const previewFields = useMemo<FieldConfig[]>(() => {
    if (!entity) return [];
    const out: FieldConfig[] = [];
    for (const formField of form.fields) {
      const configField = entity.fields.find((f) => f.name === formField.entityField);
      if (!configField) continue;
      out.push({
        ...configField,
        label: formField.label || configField.label,
        required: formField.required ?? configField.required,
      });
    }
    return out;
  }, [form.fields, entity]);

  function patchSettings(patch: Partial<FormDefinition['settings']>) {
    setForm((f) => ({ ...f, settings: { ...f.settings, ...patch } }));
  }

  function move(index: number, delta: number) {
    const next = [...form.fields];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setForm((f) => ({ ...f, fields: next }));
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      await api.saveForm(form);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const embed = `<script src="https://crm.example.in/embed.js" data-form="${form.slug}"></script>`;

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <div style={{ fontSize: 12, marginBottom: 4 }}>
            <button className="linkish" onClick={onClose}>← Forms</button>
          </div>
          <h1>{form.name || 'Untitled form'}</h1>
          <p>
            Writes to <span className="chip">{form.targetEntity}</span>
            {form.fromTemplate && <> · from template <span className="chip">{form.fromTemplate}</span></>}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving…' : 'Save form'}
          </button>
        </div>
      </div>

      {error && <div className="banner error">{error}</div>}

      <div className="banner info">
        A form field points at a field in the <strong>{form.targetEntity}</strong> config — it
        cannot invent one. Need a field that is not listed? Add it to the entity in{' '}
        <Link to="/admin">Admin</Link>, and it becomes available to every source at once.
      </div>

      <div className="builder-grid">
        {/* --- left: fields --- */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card card-pad">
            <h3 style={{ fontSize: 13, margin: '0 0 12px' }}>Fields on this form</h3>

            {form.fields.length === 0 && (
              <p className="muted" style={{ fontSize: 12.5 }}>
                No fields yet. Add one from the list below.
              </p>
            )}

            {form.fields.map((field, index) => {
              const meta = available.find((a) => a.name === field.entityField);
              return (
                <div className="builder-field" key={field.entityField}>
                  <div className="builder-field-head">
                    <div>
                      <strong>{field.label || meta?.label || field.entityField}</strong>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {field.entityField} · {meta?.type}
                        {meta?.requiredByConfig && ' · required by config'}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button className="btn btn-sm" onClick={() => move(index, -1)} disabled={index === 0}>↑</button>
                      <button className="btn btn-sm" onClick={() => move(index, 1)} disabled={index === form.fields.length - 1}>↓</button>
                      <button
                        className="btn btn-sm btn-danger"
                        disabled={meta?.requiredByConfig}
                        title={meta?.requiredByConfig ? 'Required by the entity config — cannot be removed' : undefined}
                        onClick={() =>
                          setForm((f) => ({
                            ...f,
                            fields: f.fields.filter((x) => x.entityField !== field.entityField),
                          }))
                        }
                      >
                        ×
                      </button>
                    </div>
                  </div>

                  <div className="builder-field-body">
                    <input
                      type="text"
                      placeholder={`Label override (default: ${meta?.label ?? ''})`}
                      value={field.label ?? ''}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          fields: f.fields.map((x) =>
                            x.entityField === field.entityField
                              ? { ...x, label: e.target.value || undefined }
                              : x,
                          ),
                        }))
                      }
                    />
                    <input
                      type="text"
                      placeholder="Help text shown under the field"
                      value={field.help ?? ''}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          fields: f.fields.map((x) =>
                            x.entityField === field.entityField
                              ? { ...x, help: e.target.value || undefined }
                              : x,
                          ),
                        }))
                      }
                    />
                    <label className="checkbox" style={{ fontSize: 12 }}>
                      <input
                        type="checkbox"
                        checked={field.required ?? meta?.requiredByConfig ?? false}
                        disabled={meta?.requiredByConfig}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            fields: f.fields.map((x) =>
                              x.entityField === field.entityField
                                ? { ...x, required: e.target.checked }
                                : x,
                            ),
                          }))
                        }
                      />
                      <span>Required{meta?.requiredByConfig && ' (enforced by config)'}</span>
                    </label>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="card card-pad">
            <h3 style={{ fontSize: 13, margin: '0 0 8px' }}>Add a field</h3>
            {addable.length === 0 ? (
              <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>
                Every writable field is already on this form.
              </p>
            ) : (
              <div className="chip-row">
                {addable.map((field) => (
                  <button
                    className="chip chip-btn"
                    key={field.name}
                    onClick={() =>
                      setForm((f) => ({
                        ...f,
                        fields: [...f.fields, { entityField: field.name }],
                      }))
                    }
                  >
                    + {field.label}
                  </button>
                ))}
              </div>
            )}

            {blocked.length > 0 && (
              <>
                <h3 style={{ fontSize: 13, margin: '16px 0 6px' }}>Not available to public forms</h3>
                <p className="muted" style={{ fontSize: 11.5, marginTop: 0 }}>
                  Shown so the restriction is visible rather than mysterious. The submission
                  endpoint rejects these too — hiding them in the UI alone would not be a control.
                </p>
                {blocked.map((field) => (
                  <div className="blocked-row" key={field.name}>
                    <span>{field.label}</span>
                    <span className="muted">{field.blockedReason}</span>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>

        {/* --- right: settings + preview --- */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card card-pad">
            <h3 style={{ fontSize: 13, margin: '0 0 12px' }}>Settings</h3>
            <div className="form-field">
              <label>Form name (internal)</label>
              <input type="text" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
            </div>
            <div className="form-field">
              <label>URL slug</label>
              <input type="text" value={form.slug} onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value }))} />
              <div className="hint">/f/{form.slug || '…'} · lowercase, numbers and hyphens only</div>
            </div>
            <div className="form-field">
              <label>Headline</label>
              <input type="text" value={form.settings.headline} onChange={(e) => patchSettings({ headline: e.target.value })} />
            </div>
            <div className="form-field">
              <label>Description</label>
              <textarea value={form.settings.description ?? ''} onChange={(e) => patchSettings({ description: e.target.value })} />
            </div>
            <div className="form-field">
              <label>Submit button</label>
              <input type="text" value={form.settings.submitLabel} onChange={(e) => patchSettings({ submitLabel: e.target.value })} />
            </div>
            <div className="form-field">
              <label>Thank-you message</label>
              <textarea value={form.settings.thankYouMessage} onChange={(e) => patchSettings({ thankYouMessage: e.target.value })} />
            </div>
            <div className="form-field">
              <label>Rate limit (per minute)</label>
              <input
                type="number"
                value={form.settings.rateLimitPerMinute}
                onChange={(e) => patchSettings({ rateLimitPerMinute: Number(e.target.value) })}
              />
              <div className="hint">Public and unauthenticated — this is a real control, not a preference.</div>
            </div>
            <div className="form-field">
              <label>Status</label>
              <select value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as FormDefinition['status'] }))}>
                <option value="draft">Draft</option>
                <option value="published">Published</option>
              </select>
            </div>
          </div>

          <div className="card card-pad">
            <h3 style={{ fontSize: 13, margin: '0 0 8px' }}>Embed</h3>
            <div className="copy-row">
              <code style={{ fontSize: 11 }}>{embed}</code>
              <button
                className="btn btn-sm"
                onClick={() => {
                  navigator.clipboard?.writeText(embed);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="hint">Embed script is Phase 3. The hosted page works first.</div>
          </div>

          <div className="card card-pad">
            <h3 style={{ fontSize: 13, margin: '0 0 4px' }}>Preview</h3>
            <p className="muted" style={{ fontSize: 11.5, marginTop: 0 }}>
              Rendered through the real DynamicForm, so this is what a visitor sees.
            </p>
            {form.settings.headline && <h4 style={{ margin: '10px 0 2px', fontSize: 15 }}>{form.settings.headline}</h4>}
            {form.settings.description && (
              <p className="muted" style={{ fontSize: 12.5, marginTop: 0 }}>{form.settings.description}</p>
            )}
            {previewFields.length === 0 ? (
              <div className="empty" style={{ padding: 24 }}>Add a field to see the preview.</div>
            ) : (
              <DynamicForm
                key={previewFields.map((f) => f.name).join(',')}
                fields={previewFields}
                submitLabel={form.settings.submitLabel || 'Submit'}
                onSubmit={() => alert('Preview only — nothing was submitted.')}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// --- Meta Instant Forms ----------------------------------------------------

function MetaForms({
  forms,
  entities,
  canEdit,
  onChanged,
}: {
  forms: ExternalForm[];
  entities: EntityConfig[];
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState<string | null>(null);

  if (forms.length === 0) {
    return (
      <div className="card">
        <div className="empty">
          No Instant Forms imported. Connect a Facebook Page in{' '}
          <Link to="/integrations">Integrations</Link> first.
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="banner info">
        These are built in <strong>Meta Ads Manager</strong> and imported read-only — the
        Marketing API does not let us create or edit them. What we own is the mapping below,
        which decides how each Meta field lands on a CRM record.
      </div>

      {forms.map((form) => {
        const entity = entities.find((e) => e.key === form.targetEntity);
        return (
          <div className="card card-pad" key={form.id} style={{ marginBottom: 12 }}>
            <div className="provider-head">
              <div>
                <strong>{form.name}</strong>
                <div className="muted" style={{ fontSize: 11.5 }}>{form.context}</div>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {form.mappingComplete ? (
                  <span className="badge green">mapped</span>
                ) : (
                  <span className="badge amber">mapping incomplete</span>
                )}
                <span className="chip">{form.leadsLast30d} leads / 30d</span>
                <button className="btn btn-sm" onClick={() => setOpen(open === form.id ? null : form.id)}>
                  {open === form.id ? 'Hide' : 'Field mapping'}
                </button>
              </div>
            </div>

            {!form.mappingComplete && (
              <p className="provider-detail is-error">
                A required field on {form.targetEntity} has no source. Leads from this form
                will be rejected on arrival until the mapping is complete.
              </p>
            )}

            {open === form.id && entity && (
              <MappingEditor form={form} entity={entity} canEdit={canEdit} onSaved={onChanged} />
            )}
          </div>
        );
      })}
    </>
  );
}

function MappingEditor({
  form,
  entity,
  canEdit,
  onSaved,
}: {
  form: ExternalForm;
  entity: EntityConfig;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const [mappings, setMappings] = useState<FieldMapping[]>(form.mappings);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const writable = new Set(entity.publicForm?.writableFields ?? []);
  const targets = entity.fields.filter((f) => writable.has(f.name));

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      await api.saveMapping(form.id, mappings);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ marginTop: 14 }}>
      {error && <div className="banner error">{error}</div>}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th style={{ cursor: 'default' }}>Meta field</th>
              <th style={{ cursor: 'default' }}>Type</th>
              <th style={{ cursor: 'default' }}>→ CRM field on {entity.key}</th>
            </tr>
          </thead>
          <tbody>
            {mappings.map((mapping) => (
              <tr key={mapping.externalName}>
                <td>
                  <strong>{mapping.externalLabel}</strong>
                  <div className="muted" style={{ fontSize: 11.5 }}>{mapping.externalName}</div>
                </td>
                <td><span className="chip">{mapping.externalType}</span></td>
                <td>
                  <select
                    value={mapping.crmField}
                    disabled={!canEdit}
                    onChange={(e) =>
                      setMappings((m) =>
                        m.map((x) =>
                          x.externalName === mapping.externalName
                            ? { ...x, crmField: e.target.value }
                            : x,
                        ),
                      )
                    }
                  >
                    <option value="">— not mapped (value dropped) —</option>
                    {targets.map((field) => (
                      <option key={field.name} value={field.name}>
                        {field.label}
                        {field.required ? ' *' : ''}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="muted" style={{ fontSize: 11.5 }}>
        Only fields the entity marks publicly writable appear as targets — a Meta lead is an
        untrusted external submission and gets the same restriction as a public form. Leaving a
        field unmapped is fine and means the value is discarded.
      </p>

      {canEdit && (
        <div className="form-actions">
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving…' : 'Save mapping'}
          </button>
        </div>
      )}
    </div>
  );
}

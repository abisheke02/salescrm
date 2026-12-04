/**
 * components/views/ColumnPicker.tsx - "Which columns do I want in this table?"
 *
 * A Columns button opens a checklist of every field of the entity. The ticked
 * fields become the table's columns, in config order, once Save is pressed.
 * Cancel leaves the table as it was; "Default" goes back to the config's
 * `showInList` set.
 *
 * The choice is a display preference, not data: it is kept per user and per
 * entity in this browser (localStorage), so one person hiding Email does not
 * hide it for anyone else. Columns never grant access - the server has already
 * left out any field the user may not read, so it cannot be offered here.
 */

import { useEffect, useMemo, useState } from 'react';
import { session } from '../../services/api';
import type { EntityConfig, FieldConfig } from '../../types';

const storageKey = (entity: string) => `crm.columns.${session.getActor().id}.${entity}`;

function defaults(config: EntityConfig): string[] {
  return config.fields.filter((f) => f.showInList).map((f) => f.name);
}

/** The first column is the link to the record, so the name is always shown. */
function lockedName(config: EntityConfig): string | undefined {
  return config.fields.find((f) => f.name === 'full_name')?.name ?? config.fields[0]?.name;
}

/** The saved choice for this entity, or the config default. Unknown names are dropped. */
export function useColumns(config: EntityConfig | null) {
  const [saved, setSaved] = useState<string[] | null>(null);

  useEffect(() => {
    if (!config) return;
    try {
      const raw = localStorage.getItem(storageKey(config.key));
      setSaved(raw ? (JSON.parse(raw) as string[]) : null);
    } catch {
      setSaved(null);
    }
  }, [config]);

  const columns = useMemo<FieldConfig[]>(() => {
    if (!config) return [];
    const wanted = new Set(saved ?? defaults(config));
    const locked = lockedName(config);
    if (locked) wanted.add(locked);
    const chosen = config.fields.filter((f) => wanted.has(f.name));
    // The record link column goes first wherever the name sits in the config.
    return [...chosen.filter((f) => f.name === locked), ...chosen.filter((f) => f.name !== locked)];
  }, [config, saved]);

  function save(names: string[] | null) {
    if (!config) return;
    if (names) localStorage.setItem(storageKey(config.key), JSON.stringify(names));
    else localStorage.removeItem(storageKey(config.key));
    setSaved(names);
  }

  return { columns, isCustom: saved !== null, save };
}

interface PickerProps {
  config: EntityConfig;
  columns: FieldConfig[];
  isCustom: boolean;
  onSave: (names: string[] | null) => void;
}

export function ColumnPicker({ config, columns, isCustom, onSave }: PickerProps) {
  const [open, setOpen] = useState(false);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const locked = lockedName(config);

  function start() {
    setTicked(new Set(columns.map((f) => f.name)));
    setSearch('');
    setOpen(true);
  }

  function toggle(name: string) {
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  const visible = config.fields.filter((f) =>
    f.label.toLowerCase().includes(search.trim().toLowerCase()),
  );

  return (
    <>
      <button className="btn" onClick={start} aria-haspopup="dialog">
        Columns{isCustom ? ` · ${columns.length}` : ''}
      </button>

      {open && (
        <div className="modal-backdrop" onClick={() => setOpen(false)}>
          <div
            className="modal column-picker"
            role="dialog"
            aria-label={`Columns for ${config.labelPlural}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h2>Columns in {config.labelPlural}</h2>
              <button className="btn btn-sm" onClick={() => setOpen(false)}>
                Close
              </button>
            </div>
            <div className="modal-body">
              <p className="muted" style={{ fontSize: 12.5, margin: '0 0 10px' }}>
                Tick the columns to show. Only you see this choice.
              </p>
              <div className="column-picker-tools">
                <input
                  type="text"
                  placeholder="Find a column…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <button
                  className="btn btn-sm"
                  onClick={() => setTicked(new Set(config.fields.map((f) => f.name)))}
                >
                  All
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => setTicked(new Set(locked ? [locked] : []))}
                >
                  None
                </button>
                <button className="btn btn-sm" onClick={() => setTicked(new Set(defaults(config)))}>
                  Default
                </button>
              </div>

              <div className="column-picker-list">
                {visible.map((field) => {
                  const isLocked = field.name === locked;
                  return (
                    <label key={field.name} className={isLocked ? 'locked' : ''}>
                      <input
                        type="checkbox"
                        checked={isLocked || ticked.has(field.name)}
                        disabled={isLocked}
                        onChange={() => toggle(field.name)}
                      />
                      <span>{field.label}</span>
                      {isLocked && <span className="muted">always shown</span>}
                    </label>
                  );
                })}
                {visible.length === 0 && <div className="muted">No column matches.</div>}
              </div>

              <div className="column-picker-foot">
                <span className="muted">
                  {new Set([...ticked, ...(locked ? [locked] : [])]).size} of {config.fields.length}{' '}
                  selected
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn" onClick={() => setOpen(false)}>
                    Cancel
                  </button>
                  <button
                    className="btn btn-primary"
                    onClick={() => {
                      const names = config.fields
                        .map((f) => f.name)
                        .filter((n) => n === locked || ticked.has(n));
                      const def = defaults(config);
                      const same =
                        names.length === def.length && names.every((n) => def.includes(n));
                      onSave(same ? null : names);
                      setOpen(false);
                    }}
                  >
                    Save
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

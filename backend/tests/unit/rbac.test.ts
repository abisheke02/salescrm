import { describe, expect, it } from 'vitest';
import {
  applyCreatorScope,
  assertWritableFields,
  can,
  ForbiddenError,
  hiddenFields,
  rowFilterSql,
  schemaForActor,
  stripHidden,
  type Actor,
} from '../../src/middleware/rbac.js';
import type { EntityConfig } from '../../src/config/types.js';

const config: EntityConfig = {
  key: 'lead',
  version: 1,
  label: 'Lead',
  labelPlural: 'Leads',
  fields: [
    { name: 'full_name', label: 'Name', type: 'text' },
    { name: 'owner_id', label: 'Owner', type: 'user' },
    { name: 'lead_score', label: 'Score', type: 'number' },
    { name: 'notes', label: 'Notes', type: 'textarea' },
    { name: 'status', label: 'Status', type: 'select', options: ['new'], pipelineStage: true },
  ],
  pipeline: {
    field: 'status',
    stages: [{ value: 'new', label: 'New', color: 'slate' }],
  },
  permissions: {
    create: ['admin', 'manager', 'agent'],
    read: ['admin', 'manager', 'agent', 'viewer'],
    update: ['admin', 'manager', 'agent'],
    delete: ['admin'],
    filters: {
      agent: [{ field: 'owner_id', operator: '==', value: 'current_user' }],
    },
    fieldPermissions: {
      agent: { lead_score: 'readonly' },
      viewer: { lead_score: 'hidden', notes: 'readonly' },
    },
  },
};

const admin: Actor = { id: 'u1', role: 'admin' };
const agent: Actor = { id: 'u2', role: 'agent' };
const viewer: Actor = { id: 'u3', role: 'viewer' };
const stranger: Actor = { id: 'u4', role: 'nonexistent-role' };

describe('layer 1 — entity permissions', () => {
  it('allows an action the role holds', () => {
    expect(can(config, 'read', agent)).toBe(true);
  });

  it('denies an action the role does not hold', () => {
    expect(can(config, 'delete', agent)).toBe(false);
  });

  it('DEFAULT DENY for an unknown role', () => {
    expect(can(config, 'read', stranger)).toBe(false);
    expect(can(config, 'create', stranger)).toBe(false);
  });
});

describe('layer 2 — row filters become SQL', () => {
  it('produces no fragment for a role without filters', () => {
    expect(rowFilterSql(config, admin, 2)).toEqual({ text: '', values: [] });
  });

  it('produces a parameterized clause for a scoped role', () => {
    const sql = rowFilterSql(config, agent, 2);
    expect(sql.text).toBe('"owner_id" = $2');
    expect(sql.values).toEqual(['u2']);
  });

  it('resolves current_user from the actor, never from input', () => {
    const other = rowFilterSql(config, { id: 'someone-else', role: 'agent' }, 5);
    expect(other.values).toEqual(['someone-else']);
    expect(other.text).toBe('"owner_id" = $5');
  });

  it('never inlines the value into the SQL text', () => {
    const sql = rowFilterSql(config, agent, 2);
    expect(sql.text).not.toContain('u2');
  });

  it('throws on a filter naming a field that does not exist', () => {
    const bad: EntityConfig = {
      ...config,
      permissions: {
        ...config.permissions,
        filters: { agent: [{ field: 'ghost', operator: '==', value: 'current_user' }] },
      },
    };
    expect(() => rowFilterSql(bad, agent, 2)).toThrow(/unknown field/);
  });

  it('throws on an unsupported operator rather than guessing', () => {
    const bad: EntityConfig = {
      ...config,
      permissions: {
        ...config.permissions,
        filters: { agent: [{ field: 'owner_id', operator: 'DROP', value: 'x' }] },
      },
    };
    expect(() => rowFilterSql(bad, agent, 2)).toThrow(/unsupported filter operator/);
  });

  it('addresses a non-promoted field through the jsonb payload', () => {
    const custom: EntityConfig = {
      ...config,
      permissions: {
        ...config.permissions,
        filters: { agent: [{ field: 'lead_score', operator: '>=', value: '50' }] },
      },
    };
    expect(rowFilterSql(custom, agent, 3).text).toBe("data->>'lead_score' >= $3");
  });
});

describe('layer 3 — field permissions', () => {
  const row = {
    id: 'r1',
    full_name: 'Meera',
    lead_score: 80,
    data: { lead_score: 80, notes: 'private' },
  };

  it('strips a hidden field from the row AND from the jsonb payload', () => {
    const out = stripHidden(config, viewer, row);
    expect(out.lead_score).toBeUndefined();
    expect((out.data as Record<string, unknown>).lead_score).toBeUndefined();
    // A readonly field is still returned
    expect((out.data as Record<string, unknown>).notes).toBe('private');
  });

  it('leaves the row untouched for a role with no field rules', () => {
    expect(stripHidden(config, admin, row)).toEqual(row);
  });

  it('does not mutate the original row', () => {
    stripHidden(config, viewer, row);
    expect(row.lead_score).toBe(80);
  });

  it('removes hidden fields from the schema the role receives', () => {
    const schema = schemaForActor(config, viewer);
    expect(schema.fields.some((f) => f.name === 'lead_score')).toBe(false);
    expect(schema.fields.find((f) => f.name === 'notes')?.permission).toBe('readonly');
  });

  it('reports hidden fields for a role', () => {
    expect(hiddenFields(config, viewer)).toEqual(['lead_score']);
    expect(hiddenFields(config, admin)).toEqual([]);
  });
});

describe('write protection', () => {
  it('rejects a write to a readonly field', () => {
    expect(() => assertWritableFields(config, agent, { lead_score: 99 })).toThrow(
      ForbiddenError,
    );
  });

  it('rejects a write to a hidden field — cannot set what you cannot see', () => {
    expect(() => assertWritableFields(config, viewer, { lead_score: 99 })).toThrow(
      ForbiddenError,
    );
  });

  it('allows a write to an unrestricted field', () => {
    expect(() => assertWritableFields(config, agent, { full_name: 'New' })).not.toThrow();
  });

  it('names the offending fields so the error is actionable', () => {
    try {
      assertWritableFields(config, viewer, { lead_score: 1, notes: 'x' });
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).toMatch(/lead_score/);
      expect((err as Error).message).toMatch(/notes/);
    }
  });
});

describe('creator scope: an agent can always see what they create', () => {
  it('defaults an empty owner to the creating agent', () => {
    expect(applyCreatorScope(config, agent, { full_name: 'New' }).owner_id).toBe('u2');
  });

  it('treats an empty-string owner as empty', () => {
    expect(applyCreatorScope(config, agent, { owner_id: '' }).owner_id).toBe('u2');
  });

  it('keeps an owner the agent chose deliberately, since a handover is allowed', () => {
    expect(applyCreatorScope(config, agent, { owner_id: 'u3' }).owner_id).toBe('u3');
  });

  it('leaves an unscoped role alone, so a manager can create unassigned leads', () => {
    expect(applyCreatorScope(config, admin, { full_name: 'New' }).owner_id).toBeUndefined();
  });

  it('does not mutate the input', () => {
    const input = { full_name: 'New' };
    applyCreatorScope(config, agent, input);
    expect(input).toEqual({ full_name: 'New' });
  });
});

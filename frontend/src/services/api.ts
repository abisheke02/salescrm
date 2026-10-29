/**
 * services/api.ts - Frontend API client layer.
 *
 * ALL network access goes through here. No fetch calls in components - that is
 * how auth handling and error handling drift apart.
 *
 * Currently backed by mocks/server.ts because the backend does not exist yet.
 * Flip USE_MOCK to false once Phase 1 is up; the call signatures below are the
 * real contract, so components do not change when the switch happens.
 *
 * Rules that carry over to the real client:
 *   - Schemas are cached per entity and invalidated when config changes.
 *   - 401 clears the session and redirects to login; 403 shows "not permitted"
 *     without leaking what exists.
 *   - Errors are normalized to ApiError so components handle one contract.
 */

import { mockServer, flatten, setActor } from '../mocks/server';
import { request, toRecord, type ServerRecord } from './http';
import * as realSession from './session';
import type {
  ApiError,
  AuditEntry,
  ApiKey,
  ColumnMapping,
  FieldConfig,
  ImportPlan,
  ImportResult,
  AudiencePreview,
  AudienceRule,
  Broadcast,
  BroadcastChannel,
  ConsentState,
  DeliveryRow,
  MessageTemplate,
  SendingLimits,
  AvailableFormField,
  Connection,
  Delivery,
  CrmRecord,
  DashboardData,
  FollowUp,
  ManagedUser,
  EntityConfig,
  NavGroup,
  ExternalForm,
  FieldMapping,
  FormDefinition,
  FormTemplate,
  ListQuery,
  Paginated,
  ProviderManifest,
  PublicEntitySchema,
  RecordPayload,
  User,
} from '../types';

/**
 * Entities, records, users and record history now run against the REAL backend.
 *
 * Forms, broadcasts, integrations, the website-capture console and CSV
 * import/export have no backend yet and still use the
 * in-memory mock. USE_MOCK marks exactly those, so the boundary is visible
 * rather than a surprise.
 */
const USE_MOCK = true;

const schemaCache = new Map<string, EntityConfig>();

function notImplemented(): never {
  throw {
    status: 501,
    message: 'Real API not implemented yet - see docs/IMPLEMENTATION_PLAN.md',
  } as ApiError;
}

export function isApiError(error: unknown): error is ApiError {
  return typeof error === 'object' && error !== null && 'status' in error;
}

export function errorMessage(error: unknown): string {
  if (isApiError(error)) return error.message;
  if (error instanceof Error) return error.message;
  return 'Something went wrong';
}

export const api = {
  // --- LIVE ---------------------------------------------------------------

  listEntities(): Promise<EntityConfig[]> {
    return request<EntityConfig[]>('/entities');
  },

  // --- user management (administrators only) --------------------------------

  listManagedUsers(): Promise<ManagedUser[]> {
    return request<ManagedUser[]>('/admin/users');
  },

  createManagedUser(input: {
    name: string;
    email: string;
    role: string;
    password?: string;
  }): Promise<{ user: ManagedUser; generatedPassword?: string }> {
    return request('/admin/users', { method: 'POST', body: input });
  },

  updateManagedUser(
    id: string,
    patch: { name?: string; role?: string; active?: boolean },
  ): Promise<ManagedUser> {
    return request<ManagedUser>(`/admin/users/${id}`, { method: 'PATCH', body: patch });
  },

  resetManagedPassword(id: string, password?: string): Promise<{ generatedPassword?: string }> {
    return request(`/admin/users/${id}/reset-password`, {
      method: 'POST',
      body: password ? { password } : {},
    });
  },

  getFollowUps(): Promise<FollowUp[]> {
    return request<FollowUp[]>('/followups');
  },

  getDashboard(): Promise<DashboardData> {
    return request<DashboardData>('/dashboard');
  },

  getNavigation(): Promise<NavGroup[]> {
    return request<NavGroup[]>('/navigation');
  },

  async getSchema(entityKey: string): Promise<EntityConfig> {
    const cached = schemaCache.get(entityKey);
    if (cached) return cached;
    const schema = await request<EntityConfig>(`/${entityKey}/schema`);
    schemaCache.set(entityKey, schema);
    return schema;
  },

  getPublicSchema(entityKey: string): Promise<PublicEntitySchema> {
    return request<PublicEntitySchema>(`/public/forms/${entityKey}`);
  },

  async list(entityKey: string, query: ListQuery = {}): Promise<Paginated<CrmRecord>> {
    const page = await request<Paginated<ServerRecord>>(`/${entityKey}`, {
      query: {
        search: query.search,
        status: query.status,
        source: query.source,
        owner_id: query.owner_id,
        sort: query.sortField,
        direction: query.sortDirection,
        date_field: query.dateField,
        from: query.from,
        to: query.to,
        page: query.page,
        pageSize: query.pageSize,
      },
    });
    return { ...page, rows: page.rows.map(toRecord) };
  },

  async get(entityKey: string, id: string): Promise<CrmRecord> {
    return toRecord(await request<ServerRecord>(`/${entityKey}/${id}`));
  },

  async create(entityKey: string, payload: RecordPayload): Promise<CrmRecord> {
    return toRecord(
      await request<ServerRecord>(`/${entityKey}`, { method: 'POST', body: payload }),
    );
  },

  async update(entityKey: string, id: string, payload: RecordPayload): Promise<CrmRecord> {
    return toRecord(
      await request<ServerRecord>(`/${entityKey}/${id}`, { method: 'PATCH', body: payload }),
    );
  },

  remove(entityKey: string, id: string): Promise<void> {
    return request<void>(`/${entityKey}/${id}`, { method: 'DELETE' });
  },

  /** Unauthenticated. The server answers a duplicate exactly like a new lead. */
  submitPublic(
    entityKey: string,
    payload: RecordPayload,
  ): Promise<{ ok: boolean; message: string }> {
    return request(`/public/forms/${entityKey}`, { method: 'POST', body: payload });
  },

  // --- CSV import / export --------------------------------------------------

  // LIVE: the file is parsed in the browser; the server validates every row again.

  async importTemplate(entityKey: string): Promise<string> {
    return (await request<{ csv: string }>(`/${entityKey}/import/template`)).csv;
  },

  importableFields(entityKey: string): Promise<FieldConfig[]> {
    return request<FieldConfig[]>(`/${entityKey}/import/fields`);
  },

  /** Phase 1: what WOULD happen. Writes nothing. */
  planImport(
    entityKey: string,
    rows: Record<string, string>[],
    mapping: ColumnMapping[],
    assignTo: string | null,
  ): Promise<ImportPlan> {
    return request<ImportPlan>(`/${entityKey}/import/plan`, {
      method: 'POST',
      body: { rows, mapping, assignTo },
    });
  },

  /** Phase 2: write the rows the plan approved. The server re-checks each one. */
  commitImport(entityKey: string, plan: ImportPlan): Promise<ImportResult> {
    return request<ImportResult>(`/${entityKey}/import/commit`, {
      method: 'POST',
      body: { plan },
    });
  },

  /** The current filters, scoped to what the signed-in user may see. */
  async exportRecords(entityKey: string, query: ListQuery = {}): Promise<string> {
    const result = await request<{ csv: string }>(`/${entityKey}/export`, {
      query: {
        search: query.search,
        status: query.status,
        source: query.source,
        owner_id: query.owner_id,
        sort: query.sortField,
        direction: query.sortDirection,
      },
    });
    return result.csv;
  },

  listUsers(): Promise<User[]> {
    return request<User[]>('/users');
  },

  /**
   * One record's history, scoped by the server.
   *
   * MOCK: the admin page's full log has no live endpoint yet.
   */
  async listAudit(recordId?: string, entityKey?: string): Promise<AuditEntry[]> {
    if (recordId && entityKey) {
      return request<AuditEntry[]>(`/${entityKey}/${recordId}/history`);
    }
    return mockServer.listAudit(recordId);
  },

  // --- integrations --------------------------------------------------------

  listProviders(): Promise<ProviderManifest[]> {
    return USE_MOCK ? mockServer.listProviders() : notImplemented();
  },

  listConnections(): Promise<Connection[]> {
    return USE_MOCK ? mockServer.listConnections() : notImplemented();
  },

  getConnection(id: string): Promise<Connection> {
    return USE_MOCK ? mockServer.getConnection(id) : notImplemented();
  },

  saveConnection(id: string, config: Record<string, string>): Promise<Connection> {
    return USE_MOCK ? mockServer.saveConnection(id, config) : notImplemented();
  },

  testConnection(id: string): Promise<{ ok: boolean; detail: string }> {
    return USE_MOCK ? mockServer.testConnection(id) : notImplemented();
  },

  disconnect(id: string): Promise<Connection> {
    return USE_MOCK ? mockServer.disconnect(id) : notImplemented();
  },

  listExternalForms(): Promise<ExternalForm[]> {
    return USE_MOCK ? mockServer.listExternalForms() : notImplemented();
  },

  saveMapping(formId: string, mappings: FieldMapping[]): Promise<ExternalForm> {
    return USE_MOCK ? mockServer.saveMapping(formId, mappings) : notImplemented();
  },

  // --- broadcasts ----------------------------------------------------------

  listMessageTemplates(): Promise<MessageTemplate[]> {
    return USE_MOCK ? mockServer.listTemplates_messaging() : notImplemented();
  },

  listBroadcasts(): Promise<Broadcast[]> {
    return USE_MOCK ? mockServer.listBroadcasts() : notImplemented();
  },

  getSendingLimits(): Promise<SendingLimits[]> {
    return USE_MOCK ? mockServer.getSendingLimits() : notImplemented();
  },

  previewAudience(rule: AudienceRule, channel: BroadcastChannel): Promise<AudiencePreview> {
    return USE_MOCK ? mockServer.previewAudience(rule, channel) : notImplemented();
  },

  checkBroadcast(input: {
    channel: BroadcastChannel;
    templateId: string;
    audience: AudienceRule;
  }): Promise<{ blockers: string[]; warnings: string[]; estimatedWindows: number }> {
    return USE_MOCK ? mockServer.checkBroadcast(input) : notImplemented();
  },

  saveBroadcast(input: Broadcast): Promise<Broadcast> {
    return USE_MOCK ? mockServer.saveBroadcast(input) : notImplemented();
  },

  queueBroadcast(id: string, preview: AudiencePreview): Promise<Broadcast> {
    return USE_MOCK ? mockServer.queueBroadcast(id, preview) : notImplemented();
  },

  pauseBroadcast(id: string): Promise<Broadcast> {
    return USE_MOCK ? mockServer.pauseBroadcast(id) : notImplemented();
  },

  listDeliveryRows(broadcastId: string): Promise<DeliveryRow[]> {
    return USE_MOCK ? mockServer.listDeliveryRows(broadcastId) : notImplemented();
  },

  listConsent(): Promise<ConsentState[]> {
    return USE_MOCK ? mockServer.listConsent() : notImplemented();
  },

  unsubscribe(recordId: string, reason: string): Promise<ConsentState> {
    return USE_MOCK ? mockServer.unsubscribe(recordId, reason) : notImplemented();
  },

  // --- website lead-capture API --------------------------------------------

  // LIVE (administrators only): keys are stored hashed; see backend/src/services/apiKeys.ts.

  listApiKeys(): Promise<ApiKey[]> {
    return request<ApiKey[]>('/admin/capture/keys');
  },

  /** The full key (and signing secret, if any) is returned ONCE here and never again. */
  createApiKey(input: {
    label: string;
    kind: ApiKey['kind'];
    targetEntity: string;
    allowedOrigins: string[];
    rateLimitPerMinute: number;
    requireSignature: boolean;
  }): Promise<{ key: ApiKey; plaintext: string; signingSecret?: string }> {
    return request('/admin/capture/keys', { method: 'POST', body: input });
  },

  revokeApiKey(id: string): Promise<ApiKey> {
    return request<ApiKey>(`/admin/capture/keys/${id}/revoke`, { method: 'POST', body: {} });
  },

  listDeliveries(): Promise<Delivery[]> {
    return request<Delivery[]>('/admin/capture/deliveries');
  },

  /** Sends a test lead through the real ingest path. Creates a real record on success. */
  sendTestLead(keyId: string, payload: Record<string, unknown>): Promise<Delivery> {
    return request<Delivery>(`/admin/capture/keys/${keyId}/test`, { method: 'POST', body: payload });
  },

  /** What a key on this entity may send, and what it would be refused for. */
  async captureFields(entityKey: string): Promise<AvailableFormField[]> {
    const entities = await request<EntityConfig[]>('/entities');
    const config = entities.find((e) => e.key === entityKey);
    if (!config) throw { status: 404, message: `Unknown entity "${entityKey}"` } as ApiError;
    const writable = new Set(config.publicForm?.writableFields ?? []);
    return config.fields.map((field) => ({
      name: field.name,
      label: field.label,
      type: field.type,
      requiredByConfig: Boolean(field.required),
      blockedReason: writable.has(field.name)
        ? undefined
        : field.name === 'status' || field.name === 'owner_id' || field.name === 'source'
          ? 'Set by the CRM on every submission and can never be sent from outside'
          : 'Not accepted from outside for this entity',
    }));
  },

  // --- native forms --------------------------------------------------------

  listForms(): Promise<FormDefinition[]> {
    return USE_MOCK ? mockServer.listForms() : notImplemented();
  },

  getForm(id: string): Promise<FormDefinition> {
    return USE_MOCK ? mockServer.getForm(id) : notImplemented();
  },

  listTemplates(): Promise<FormTemplate[]> {
    return USE_MOCK ? mockServer.listTemplates() : notImplemented();
  },

  availableFormFields(entityKey: string): Promise<AvailableFormField[]> {
    return USE_MOCK ? mockServer.availableFormFields(entityKey) : notImplemented();
  },

  saveForm(form: FormDefinition): Promise<FormDefinition> {
    return USE_MOCK ? mockServer.saveForm(form) : notImplemented();
  },

  deleteForm(id: string): Promise<void> {
    return USE_MOCK ? mockServer.deleteForm(id) : notImplemented();
  },

  /** LIVE: counted in SQL and scoped to the signed-in user. */
  pipelineReport(entityKey: string): Promise<{ stage: string; label: string; count: number }[]> {
    return request(`/${entityKey}/reports/pipeline`);
  },

  /** LIVE: counted in SQL and scoped to the signed-in user. */
  sourceReport(entityKey: string): Promise<{ source: string; count: number }[]> {
    return request(`/${entityKey}/reports/sources`);
  },
};

/**
 * The signed-in user, from the token the server issued.
 *
 * `setActor` survives only because the mock-backed pages keep their own idea of
 * who is acting; it is kept in step at sign-in. It goes when those endpoints
 * become real.
 */
export const session = {
  getActor: realSession.getActor,
  setActor,
  isSignedIn: realSession.isSignedIn,
  signOut: realSession.clearSession,
};

export { flatten };

import {
  MOCK_SERVER_LIMITS,
  type MockResponseBehavior,
  type MockResponsePreset,
  type MockRoute,
  type MockServerConfig,
  type SpecField,
  type SpecOperationSnapshot,
  type SpecResponse,
  type SpecSnapshot,
} from '@bhramastra/api-contracts';
import { normalizeOpenApiSpec } from '../specHub/index.ts';

export interface GenerateMockOptions {
  workspaceId: string;
  name?: string;
  slug?: string;
  baseUrl?: string;
  sourceSpecId?: string;
  sourceSpecTitle?: string;
  /** When true, generates dynamic template tokens (`{{uuid}}`, `{{isoDate}}`, etc.) for matching fields. */
  useDynamicTokens?: boolean;
  /** Optional deterministic ID factory for tests. */
  makeId?: (prefix: string) => string;
  nowIso?: string;
}

export function toMockSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MOCK_SERVER_LIMITS.maxSlugChars);
  return cleaned || 'mock-api';
}

function defaultId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function sampleFieldValue(field: SpecField, useDynamicTokens: boolean): unknown {
  if (field.enumValues && field.enumValues.length > 0) {
    return useDynamicTokens && field.enumValues.length > 1
      ? `{{pick(${field.enumValues.slice(0, 6).join(',')})}}`
      : field.enumValues[0];
  }
  if (field.example !== undefined && field.example !== '') {
    if (field.type === 'integer' || field.type === 'number') {
      const n = Number(field.example);
      return Number.isFinite(n) ? n : 100;
    }
    if (field.type === 'boolean') return field.example === 'true';
    return field.example;
  }

  const lower = field.name.toLowerCase();
  switch (field.type) {
    case 'integer':
      return useDynamicTokens ? '{{randomInt(10,999)}}' : 1;
    case 'number':
      return useDynamicTokens ? '{{randomFloat(10,500)}}' : 99.5;
    case 'boolean':
      return true;
    case 'array':
      return field.children && field.children.length > 0
        ? [fieldsToObject(field.children, useDynamicTokens)]
        : [];
    case 'object':
      return field.children && field.children.length > 0
        ? fieldsToObject(field.children, useDynamicTokens)
        : {};
    default:
      if (useDynamicTokens) {
        if (field.format === 'uuid' || lower === 'id' || lower.endsWith('id')) return '{{uuid}}';
        if (field.format === 'email' || lower.includes('email')) return '{{randomEmail}}';
        if (field.format === 'date-time' || lower.endsWith('at')) return '{{isoDate}}';
        if (field.format === 'date') return '2026-01-15';
        if (lower.includes('name')) return '{{randomName}}';
      } else {
        if (field.format === 'uuid') return '00000000-0000-4000-8000-000000000000';
        if (field.format === 'email') return 'user@example.com';
        if (field.format === 'date-time') return '2026-01-15T10:00:00Z';
        if (field.format === 'date') return '2026-01-15';
      }
      if (lower.includes('status')) return 'SUCCESS';
      return `sample-${field.name}`;
  }
}

function fieldsToObject(fields: readonly SpecField[], useDynamicTokens: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    out[field.name] = sampleFieldValue(field, useDynamicTokens);
  }
  return out;
}

function responseBodyFromSpec(res: SpecResponse, useDynamicTokens: boolean): string {
  if (res.exampleJson && res.exampleJson.trim()) {
    return res.exampleJson.trim();
  }
  if (res.fields.length > 0) {
    return JSON.stringify(fieldsToObject(res.fields, useDynamicTokens), null, 2);
  }
  const code = Number(res.status);
  if (code >= 400) {
    return JSON.stringify({ error: res.description || `Request failed with ${res.status}`, status: code }, null, 2);
  }
  return JSON.stringify({ ok: true, message: res.description || 'Success' }, null, 2);
}

function parseStatus(raw: string): number {
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 100 && n <= 599) return n;
  if (/^2xx$/i.test(raw)) return 200;
  if (/^4xx$/i.test(raw)) return 400;
  if (/^5xx$/i.test(raw)) return 500;
  return 200;
}

function makePreset(
  id: string,
  name: string,
  kind: MockResponsePreset['kind'],
  response: Partial<MockResponseBehavior> & Pick<MockResponseBehavior, 'status' | 'body'>,
): MockResponsePreset {
  return {
    id,
    name,
    kind,
    response: {
      status: response.status,
      headers: response.headers ?? { 'content-type': 'application/json' },
      body: response.body,
      delayMs: response.delayMs ?? 0,
      timeout: response.timeout ?? false,
      timeoutMs: response.timeoutMs ?? 10_000,
      ...(response.delayMaxMs !== undefined ? { delayMaxMs: response.delayMaxMs } : {}),
    },
  };
}

function routeFromOperation(
  op: SpecOperationSnapshot,
  useDynamicTokens: boolean,
  makeId: (prefix: string) => string,
): MockRoute {
  const presets: MockResponsePreset[] = [];
  for (const res of op.responses.slice(0, MOCK_SERVER_LIMITS.maxPresetsPerRoute - 2)) {
    const status = parseStatus(res.status);
    const body = responseBodyFromSpec(res, useDynamicTokens);
    const kind: MockResponsePreset['kind'] = status >= 400 ? 'failure' : 'success';
    presets.push(
      makePreset(makeId('preset'), `${status} ${res.description ? res.description.slice(0, 40) : kind}`, kind, {
        status,
        headers: { 'content-type': res.contentType || 'application/json' },
        body,
      }),
    );
  }

  if (presets.length === 0) {
    presets.push(
      makePreset(makeId('preset'), '200 Success', 'success', {
        status: 200,
        body: JSON.stringify(
          { ok: true, id: useDynamicTokens ? '{{uuid}}' : 'mock-1', timestamp: useDynamicTokens ? '{{isoDate}}' : '2026-01-15T10:00:00Z' },
          null,
          2,
        ),
      }),
    );
  }

  if (!presets.some((p) => p.response.status >= 500)) {
    presets.push(
      makePreset(makeId('preset'), '500 Server error', 'failure', {
        status: 500,
        body: JSON.stringify({ error: 'Internal server error', code: 'MOCK_FAILURE' }, null, 2),
      }),
    );
  }

  if (!presets.some((p) => p.response.timeout)) {
    presets.push(
      makePreset(makeId('preset'), 'Timeout simulation', 'timeout', {
        status: 504,
        body: JSON.stringify({ error: 'Gateway timeout (simulated)' }, null, 2),
        timeout: true,
        timeoutMs: 5_000,
      }),
    );
  }

  const preferred = presets.find((p) => p.response.status >= 200 && p.response.status < 300) ?? presets[0]!;
  return {
    id: makeId('route'),
    name: op.summary || op.operationId || `${op.method} ${op.pathTemplate}`,
    description: op.description || '',
    enabled: true,
    method: op.method,
    path: op.pathTemplate.replace(/\{([^}\s]+)\}/g, ':$1'),
    activePresetId: preferred.id,
    presets,
    defaultResponse: preferred.response,
    rules: [],
    defaultStateMutations: [],
  };
}

export function generateMockServerFromSnapshot(
  snapshot: SpecSnapshot,
  options: GenerateMockOptions,
): MockServerConfig {
  const makeId = options.makeId ?? defaultId;
  const useDynamicTokens = options.useDynamicTokens ?? true;
  const now = options.nowIso ?? new Date().toISOString();
  const title = options.name?.trim() || `${snapshot.title || 'API'} Mock`;
  const routes = snapshot.operations
    .slice(0, MOCK_SERVER_LIMITS.maxRoutesPerServer)
    .map((op) => routeFromOperation(op, useDynamicTokens, makeId));

  return {
    id: makeId('mock'),
    workspaceId: options.workspaceId,
    name: title.slice(0, MOCK_SERVER_LIMITS.maxNameChars),
    slug: toMockSlug(options.slug || title),
    description: `Auto-generated from OpenAPI spec "${snapshot.title || 'Untitled'}" (v${snapshot.version || '1.0.0'}).`,
    ...(options.sourceSpecId ? { sourceSpecId: options.sourceSpecId } : {}),
    ...(options.sourceSpecTitle ? { sourceSpecTitle: options.sourceSpecTitle } : {}),
    baseUrl: options.baseUrl || 'http://127.0.0.1:4010',
    corsEnabled: true,
    globalDelayMs: 0,
    routes,
    createdAt: now,
    updatedAt: now,
  };
}

export function generateMockServerFromOpenApiRaw(
  rawSpec: unknown,
  options: GenerateMockOptions,
): { ok: true; server: MockServerConfig; warnings: string[] } | { ok: false; error: string } {
  if (!rawSpec || typeof rawSpec !== 'object' || Array.isArray(rawSpec)) {
    return { ok: false, error: 'OpenAPI/Swagger specification must be a JSON/YAML object.' };
  }
  try {
    const snapshot = normalizeOpenApiSpec(rawSpec as Record<string, unknown>);
    if (!snapshot) {
      return { ok: false, error: 'Document is not a recognized OpenAPI 3.x or Swagger 2.0 specification.' };
    }
    const server = generateMockServerFromSnapshot(snapshot, options);
    return { ok: true, server, warnings: [] };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to parse OpenAPI/Swagger specification.',
    };
  }
}

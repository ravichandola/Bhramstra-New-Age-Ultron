import {
  SAVED_REQUEST_LIMITS,
  savedRequestContentSchema,
  type AssertionSpec,
  type GeneratedTestCategory,
  type GeneratedTestDraft,
  type SavedRequestContent,
  type SpecField,
  type SpecOperationSnapshot,
  type SpecSnapshot,
} from '@bhramastra/api-contracts';
import { isCredentialName } from '../credentialNames.ts';

const DEFAULT_TIMEOUTS = { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 } as const;

export interface GenerateTestsOptions {
  categories?: readonly GeneratedTestCategory[];
  /** Optional filter of `"METHOD /path"` keys. When omitted, generates for every operation. */
  operationKeys?: readonly string[];
}

function safeSampleValue(field: SpecField): unknown {
  if (isCredentialName(field.name)) return '';
  if (field.enumValues && field.enumValues.length > 0) return field.enumValues[0];
  if (field.example !== undefined && field.example !== '') {
    if (field.type === 'integer' || field.type === 'number') {
      const n = Number(field.example);
      return Number.isFinite(n) ? n : 0;
    }
    if (field.type === 'boolean') return field.example === 'true';
    return field.example;
  }
  switch (field.type) {
    case 'integer':
    case 'number':
      return 0;
    case 'boolean':
      return false;
    case 'array':
      return field.children && field.children.length > 0 ? [buildObjectFromFields(field.children)] : [];
    case 'object':
      return field.children && field.children.length > 0 ? buildObjectFromFields(field.children) : {};
    default:
      if (field.format === 'email') return 'user@example.com';
      if (field.format === 'uuid') return '00000000-0000-0000-0000-000000000000';
      if (field.format === 'date-time') return '2026-01-01T00:00:00Z';
      if (field.format === 'date') return '2026-01-01';
      return 'sample';
  }
}

function buildObjectFromFields(fields: readonly SpecField[], omitField?: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    if (omitField && field.name === omitField) continue;
    out[field.name] = safeSampleValue(field);
  }
  return out;
}

function toSecretName(raw: string): string {
  const normalized = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  if (!normalized) return 'api_token';
  return /^[0-9_]/.test(normalized) ? `s_${normalized}` : normalized;
}

function authForOperation(op: SpecOperationSnapshot, snapshot: SpecSnapshot): SavedRequestContent['definition']['auth'] {
  if (!op.securityRequired || op.securitySchemes.length === 0) return { type: 'none' };
  const scheme = snapshot.securitySchemes.find((s) => op.securitySchemes.includes(s.name));
  if (!scheme) return { type: 'none' };
  const t = scheme.type.toLowerCase();
  if (t === 'http' && scheme.scheme?.toLowerCase() === 'bearer') {
    return { type: 'bearer', values: { token: { secret: toSecretName(scheme.name) } } };
  }
  if (t === 'http' && scheme.scheme?.toLowerCase() === 'basic') {
    return { type: 'basic', values: { username: '', password: { secret: toSecretName(scheme.name) } } };
  }
  if (t === 'apikey' && (scheme.in === 'header' || scheme.in === 'query') && scheme.headerOrParamName) {
    return {
      type: 'api_key',
      values: { location: scheme.in, name: scheme.headerOrParamName, value: { secret: toSecretName(scheme.name) } },
    };
  }
  return { type: 'bearer', values: { token: { secret: toSecretName(scheme.name) } } };
}

function buildContent(
  op: SpecOperationSnapshot,
  snapshot: SpecSnapshot,
  options: {
    auth: SavedRequestContent['definition']['auth'];
    bodyObj?: Record<string, unknown>;
    omitQueryParam?: string;
    assertions: AssertionSpec[];
  },
): SavedRequestContent | null {
  const vars = new Map<string, string>();
  const baseUrl = snapshot.servers.find((s) => /^https?:\/\//i.test(s)) ?? '';
  if (baseUrl) vars.set('baseUrl', baseUrl);

  const path = op.pathTemplate.replace(/\{([^}\s]+)\}/g, (_m, rawName: string) => {
    const safe = rawName.startsWith('$') ? `p_${rawName.slice(1)}` : rawName;
    const param = op.parameters.find((p) => p.in === 'path' && p.name === rawName);
    const val = param?.example && !isCredentialName(safe) ? param.example : '';
    if (!vars.has(safe)) vars.set(safe, val);
    return `{{${safe}}}`;
  });

  const query = op.parameters
    .filter((p) => p.in === 'query' && p.name !== options.omitQueryParam)
    .map((p) => ({
      key: p.name,
      value: isCredentialName(p.name) ? '' : (p.example ?? ''),
      enabled: p.required,
    }));

  const headers = op.parameters
    .filter((p) => p.in === 'header' && p.name.toLowerCase() !== 'authorization' && p.name.toLowerCase() !== 'content-type')
    .map((p) => ({
      key: p.name,
      value: isCredentialName(p.name) ? '' : (p.example ?? ''),
      enabled: p.required,
    }));

  const hasBody = op.method !== 'GET' && op.method !== 'HEAD' && options.bodyObj !== undefined;
  const candidate: SavedRequestContent = {
    format: 1,
    definition: {
      method: op.method,
      url: `{{baseUrl}}${path}`,
      query,
      headers,
      auth: options.auth,
      body: hasBody
        ? { kind: 'raw', mime: op.requestBodyContentType || 'application/json', text: JSON.stringify(options.bodyObj, null, 2) }
        : { kind: 'none' },
      settings: { followRedirects: false, maxRedirects: 0, timeouts: DEFAULT_TIMEOUTS },
      source: { kind: 'openapi', ref: (op.operationId ?? `${op.method} ${op.pathTemplate}`).slice(0, 200) },
    },
    variables: [...vars.entries()].slice(0, SAVED_REQUEST_LIMITS.variables).map(([key, value]) => ({
      key,
      value: isCredentialName(key) ? '' : value,
    })),
    ...(options.assertions.length > 0 ? { assertions: options.assertions } : {}),
  };

  const parsed = savedRequestContentSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

/**
 * Automatically generates runnable Workbench test case drafts from a normalized OpenAPI snapshot.
 * Credential-named example values are always cleared before creating drafts.
 */
export function generateTestsFromSpec(
  snapshot: SpecSnapshot,
  options: GenerateTestsOptions = {},
): GeneratedTestDraft[] {
  const categories = new Set<GeneratedTestCategory>(
    options.categories ?? ['happy_path', 'negative_validation', 'unauthorized'],
  );
  const opFilter = options.operationKeys ? new Set(options.operationKeys) : null;
  const drafts: GeneratedTestDraft[] = [];

  for (const op of snapshot.operations) {
    const key = `${op.method} ${op.pathTemplate}`;
    if (opFilter && !opFilter.has(key)) continue;
    const folderPath = op.tags.length > 0 ? [op.tags[0]!] : ['Generated'];
    const defaultAuth = authForOperation(op, snapshot);
    const bodyObj = op.requestBodyFields.length > 0 ? buildObjectFromFields(op.requestBodyFields) : undefined;
    const successResp = op.responses.find((r) => /^2\d\d$/.test(r.status)) ?? op.responses.find((r) => /^2xx$/i.test(r.status));
    const expectedOkStatus = successResp && /^\d{3}$/.test(successResp.status) ? Number(successResp.status) : 200;

    // 1. Happy path
    if (categories.has('happy_path')) {
      const assertions: AssertionSpec[] = [
        { type: 'status', op: 'eq', value: expectedOkStatus },
      ];
      if (successResp && successResp.fields.length > 0) {
        if (successResp.contentType?.toLowerCase().includes('json')) {
          assertions.push({
            type: 'header',
            name: 'content-type',
            op: 'contains',
            value: 'json',
          });
        }
        for (const field of successResp.fields.slice(0, 6)) {
          assertions.push({
            type: 'jsonPath',
            path: `$.${field.name}`,
            op: 'exists',
          });
        }
      }
      const content = buildContent(op, snapshot, { auth: defaultAuth, bodyObj, assertions });
      if (content) {
        drafts.push({
          id: `gen:happy:${op.method}:${op.pathTemplate}`,
          name: `${op.method} ${op.pathTemplate} — happy path (${expectedOkStatus})`.slice(0, SAVED_REQUEST_LIMITS.nameChars),
          category: 'happy_path',
          expectedStatus: String(expectedOkStatus),
          method: op.method,
          pathTemplate: op.pathTemplate,
          description: `Verifies ${expectedOkStatus} response and documented fields.`,
          folderPath,
          content,
        });
      }
    }

    // 2. Negative validation (missing first required body field or query param)
    if (categories.has('negative_validation')) {
      const reqBodyField = op.requestBodyFields.find((f) => f.required);
      const reqQueryParam = op.parameters.find((p) => p.in === 'query' && p.required);
      const errResp = op.responses.find((r) => r.status === '400' || r.status === '422');
      const expectedErr = errResp ? Number(errResp.status) : 400;

      if (reqBodyField) {
        const content = buildContent(op, snapshot, {
          auth: defaultAuth,
          bodyObj: buildObjectFromFields(op.requestBodyFields, reqBodyField.name),
          assertions: [{ type: 'status', op: 'eq', value: expectedErr }],
        });
        if (content) {
          drafts.push({
            id: `gen:neg:${op.method}:${op.pathTemplate}:${reqBodyField.name}`,
            name: `${op.method} ${op.pathTemplate} — missing ${reqBodyField.name} (${expectedErr})`.slice(0, SAVED_REQUEST_LIMITS.nameChars),
            category: 'negative_validation',
            expectedStatus: String(expectedErr),
            method: op.method,
            pathTemplate: op.pathTemplate,
            description: `Omits required body field "${reqBodyField.name}" and expects ${expectedErr}.`,
            folderPath,
            content,
          });
        }
      } else if (reqQueryParam) {
        const content = buildContent(op, snapshot, {
          auth: defaultAuth,
          bodyObj,
          omitQueryParam: reqQueryParam.name,
          assertions: [{ type: 'status', op: 'eq', value: expectedErr }],
        });
        if (content) {
          drafts.push({
            id: `gen:neg:${op.method}:${op.pathTemplate}:q_${reqQueryParam.name}`,
            name: `${op.method} ${op.pathTemplate} — missing ?${reqQueryParam.name} (${expectedErr})`.slice(0, SAVED_REQUEST_LIMITS.nameChars),
            category: 'negative_validation',
            expectedStatus: String(expectedErr),
            method: op.method,
            pathTemplate: op.pathTemplate,
            description: `Omits required query parameter "${reqQueryParam.name}" and expects ${expectedErr}.`,
            folderPath,
            content,
          });
        }
      }
    }

    // 3. Unauthorized (when endpoint requires auth)
    if (categories.has('unauthorized') && (op.securityRequired || op.responses.some((r) => r.status === '401'))) {
      const has401 = op.responses.some((r) => r.status === '401');
      const expectedUnauth = has401 ? 401 : op.responses.some((r) => r.status === '403') ? 403 : 401;
      const content = buildContent(op, snapshot, {
        auth: { type: 'none' },
        bodyObj,
        assertions: [{ type: 'status', op: 'eq', value: expectedUnauth }],
      });
      if (content) {
        drafts.push({
          id: `gen:unauth:${op.method}:${op.pathTemplate}`,
          name: `${op.method} ${op.pathTemplate} — unauthorized (${expectedUnauth})`.slice(0, SAVED_REQUEST_LIMITS.nameChars),
          category: 'unauthorized',
          expectedStatus: String(expectedUnauth),
          method: op.method,
          pathTemplate: op.pathTemplate,
          description: `Sends request without credentials and expects ${expectedUnauth}.`,
          folderPath,
          content,
        });
      }
    }
  }

  return drafts;
}

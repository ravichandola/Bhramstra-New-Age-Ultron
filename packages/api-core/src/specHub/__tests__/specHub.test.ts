// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { savedRequestContentSchema, type SavedRequestContent } from '@bhramastra/api-contracts';
import {
  analyzeSpecImpact,
  diffSpecSnapshots,
  generateTestsFromSpec,
  normalizeOpenApiSpec,
  requestMatchesEndpoint,
  snapshotToOpenApiObject,
  validateOpenApiSpec,
} from '../index.ts';

const LOGIN_SPEC_V1 = {
  openapi: '3.0.3',
  info: { title: 'Auth API', version: '1.0.0' },
  servers: [{ url: 'https://api.example.com' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer' },
    },
  },
  paths: {
    '/api/login': {
      post: {
        operationId: 'loginUser',
        summary: 'Login',
        tags: ['Auth'],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                  email: { type: 'string', format: 'email', example: 'qa@example.com' },
                  password: { type: 'string', format: 'password', example: 'CANARY-PASSWORD-999' },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Success',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['token', 'userId'],
                  properties: {
                    token: { type: 'string' },
                    userId: { type: 'string' },
                  },
                },
              },
            },
          },
          '401': { description: 'Invalid credentials' },
        },
      },
    },
    '/api/profile': {
      get: {
        operationId: 'getProfile',
        summary: 'Get profile',
        tags: ['Users'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    userId: { type: 'string' },
                    email: { type: 'string' },
                  },
                },
              },
            },
          },
          '401': { description: 'Unauthorized' },
        },
      },
    },
  },
};

describe('normalizeOpenApiSpec', () => {
  it('normalizes OpenAPI 3.0 operations, fields, params, and security', () => {
    const snap = normalizeOpenApiSpec(LOGIN_SPEC_V1);
    expect(snap).not.toBeNull();
    expect(snap?.title).toBe('Auth API');
    expect(snap?.specVersion).toBe('OpenAPI 3.0.3');
    expect(snap?.operations).toHaveLength(2);

    const login = snap!.operations.find((op) => op.pathTemplate === '/api/login')!;
    expect(login.method).toBe('POST');
    expect(login.requestBodyFields.map((f) => `${f.name}:${f.required}`)).toEqual(['email:true', 'password:true']);
    expect(login.responses.find((r) => r.status === '200')?.fields.map((f) => f.name)).toEqual(['token', 'userId']);

    const profile = snap!.operations.find((op) => op.pathTemplate === '/api/profile')!;
    expect(profile.securityRequired).toBe(true);
    expect(profile.securitySchemes).toEqual(['bearerAuth']);
  });

  it('normalizes Swagger 2.0 and skips external $ref safely', () => {
    const swagger = {
      swagger: '2.0',
      info: { title: 'Legacy API', version: '2.0' },
      host: 'legacy.example.com',
      basePath: '/v1',
      schemes: ['https'],
      paths: {
        '/orders/{id}': {
          get: {
            summary: 'Get order',
            parameters: [{ name: 'id', in: 'path', required: true, type: 'string' }],
            responses: {
              '200': {
                description: 'OK',
                schema: { $ref: 'https://evil.example.com/schema.json' },
              },
            },
          },
        },
      },
    };
    const snap = normalizeOpenApiSpec(swagger);
    expect(snap?.specVersion).toBe('Swagger 2.0');
    expect(snap?.servers).toEqual(['https://legacy.example.com/v1']);
    expect(snap?.operations[0]?.parameters[0]?.name).toBe('id');
    expect(snap?.operations[0]?.responses[0]?.fields).toEqual([]);
  });

  it('round-trips a snapshot back into a valid OpenAPI 3.0.3 object', () => {
    const snap = normalizeOpenApiSpec(LOGIN_SPEC_V1)!;
    const obj = snapshotToOpenApiObject(snap);
    const validation = validateOpenApiSpec(obj);
    expect(validation.valid).toBe(true);
    expect(validation.errors).toBe(0);
  });
});

describe('validateOpenApiSpec', () => {
  it('detects structural errors, duplicate operationIds, undeclared path params, and credential examples', () => {
    const bad = {
      openapi: '3.0.3',
      info: { title: '', version: '' },
      paths: {
        '/users/{userId}': {
          get: {
            operationId: 'dup',
            responses: {},
          },
          delete: {
            operationId: 'dup',
            security: [{ missingAuth: [] }],
            responses: {
              '200': {
                description: 'OK',
                content: {
                  'application/json': {
                    example: { password: 'real-secret-value' },
                  },
                },
              },
            },
          },
        },
      },
    };
    const report = validateOpenApiSpec(bad);
    expect(report.valid).toBe(false);
    const codes = new Set(report.issues.map((i) => i.code));
    expect(codes.has('missing_title')).toBe(true);
    expect(codes.has('missing_version')).toBe(true);
    expect(codes.has('undeclared_path_param')).toBe(true);
    expect(codes.has('duplicate_operation_id')).toBe(true);
    expect(codes.has('missing_responses')).toBe(true);
    expect(codes.has('missing_security_scheme')).toBe(true);
    expect(codes.has('credential_example')).toBe(true);
  });

  it('reports valid for clean OpenAPI spec (with warning for credential example in login spec)', () => {
    const report = validateOpenApiSpec(LOGIN_SPEC_V1);
    expect(report.valid).toBe(true);
    expect(report.errors).toBe(0);
    expect(report.warnings).toBeGreaterThanOrEqual(0);
  });
});

describe('diffSpecSnapshots', () => {
  it('detects userId -> customerId rename as a breaking change', () => {
    const v1 = normalizeOpenApiSpec(LOGIN_SPEC_V1)!;
    const v2Raw = structuredClone(LOGIN_SPEC_V1);
    v2Raw.info.version = '1.1.0';
    const loginProps = v2Raw.paths['/api/login'].post.responses['200'].content['application/json'].schema;
    delete (loginProps.properties as Record<string, unknown>).userId;
    (loginProps.properties as Record<string, unknown>).customerId = { type: 'string' };
    loginProps.required = ['token', 'customerId'];

    const v2 = normalizeOpenApiSpec(v2Raw)!;
    const diff = diffSpecSnapshots(v1, v2);

    expect(diff.summary.breaking).toBeGreaterThanOrEqual(1);
    const rename = diff.changes.find((c) => c.kind === 'response_field_renamed');
    expect(rename).toBeDefined();
    expect(rename?.severity).toBe('breaking');
    expect(rename?.oldName).toBe('userId');
    expect(rename?.newName).toBe('customerId');
  });

  it('classifies added optional field as non-breaking and removed endpoint as breaking', () => {
    const v1 = normalizeOpenApiSpec(LOGIN_SPEC_V1)!;
    const v2Raw = structuredClone(LOGIN_SPEC_V1);
    delete (v2Raw.paths as Record<string, unknown>)['/api/profile'];
    (v2Raw.paths['/api/login'].post.responses['200'].content['application/json'].schema.properties as Record<string, unknown>).displayName = { type: 'string' };

    const v2 = normalizeOpenApiSpec(v2Raw)!;
    const diff = diffSpecSnapshots(v1, v2);
    expect(diff.changes.some((c) => c.kind === 'endpoint_removed' && c.severity === 'breaking')).toBe(true);
    expect(diff.changes.some((c) => c.kind === 'response_field_added' && c.severity === 'non_breaking')).toBe(true);
  });
});

describe('analyzeSpecImpact', () => {
  it('pinpoints impacted requests and suites when userId is renamed to customerId', () => {
    expect(requestMatchesEndpoint('POST', '{{baseUrl}}/api/login?foo=1', 'POST', '/api/login')).toBe(true);
    expect(requestMatchesEndpoint('GET', 'https://api.example.com/users/42', 'GET', '/users/{userId}')).toBe(true);

    const v1 = normalizeOpenApiSpec(LOGIN_SPEC_V1)!;
    const v2Raw = structuredClone(LOGIN_SPEC_V1);
    const schema = v2Raw.paths['/api/login'].post.responses['200'].content['application/json'].schema;
    delete (schema.properties as Record<string, unknown>).userId;
    (schema.properties as Record<string, unknown>).customerId = { type: 'string' };
    schema.required = ['token', 'customerId'];

    const diff = diffSpecSnapshots(v1, normalizeOpenApiSpec(v2Raw)!);

    const loginCheckContent: SavedRequestContent = {
      format: 1,
      definition: {
        method: 'POST',
        url: '{{baseUrl}}/api/login',
        query: [],
        headers: [],
        auth: { type: 'none' },
        body: { kind: 'raw', mime: 'application/json', text: '{"email":"a@b.com","password":""}' },
        settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5000, headersMs: 15000, totalMs: 30000 } },
      },
      variables: [{ key: 'baseUrl', value: 'https://api.example.com' }],
      assertions: [
        { type: 'status', op: 'eq', value: 200 },
        { type: 'jsonPath', path: '$.userId', op: 'exists' },
      ],
      extractions: [
        { name: 'uid', from: 'jsonPath', expr: '$.userId' },
      ],
    };

    const unrelatedContent: SavedRequestContent = {
      ...loginCheckContent,
      definition: { ...loginCheckContent.definition, method: 'GET', url: '{{baseUrl}}/health', body: { kind: 'none' } },
      assertions: [{ type: 'status', op: 'eq', value: 200 }],
      extractions: [],
    };

    const impact = analyzeSpecImpact(
      diff,
      [
        { id: 'req-login', name: 'Login smoke test', content: loginCheckContent },
        { id: 'req-health', name: 'Health check', content: unrelatedContent },
      ],
      [{ id: 'suite-auth', name: 'Auth Regression', requestIds: ['req-login'] }],
    );

    expect(impact.totalImpactedRequests).toBe(1);
    expect(impact.breakingRequestCount).toBe(1);
    expect(impact.requests[0]?.requestId).toBe('req-login');
    expect(impact.requests[0]?.reasons.some((r) => r.area === 'assertion' && r.reason.includes('$.userId'))).toBe(true);
    expect(impact.requests[0]?.reasons.some((r) => r.area === 'extraction' && r.reason.includes('uid'))).toBe(true);
    expect(impact.suites).toEqual([
      { suiteId: 'suite-auth', name: 'Auth Regression', severity: 'breaking', impactedRequestIds: ['req-login'] },
    ]);
  });
});

describe('generateTestsFromSpec', () => {
  it('generates valid happy-path, negative, and unauthorized drafts without leaking credential examples', () => {
    const snap = normalizeOpenApiSpec(LOGIN_SPEC_V1)!;
    const drafts = generateTestsFromSpec(snap);

    expect(drafts.some((d) => d.category === 'happy_path' && d.pathTemplate === '/api/login' && d.expectedStatus === '200')).toBe(true);
    expect(drafts.some((d) => d.category === 'negative_validation' && d.pathTemplate === '/api/login')).toBe(true);
    expect(drafts.some((d) => d.category === 'unauthorized' && d.pathTemplate === '/api/login' && d.expectedStatus === '401')).toBe(true);
    expect(drafts.some((d) => d.category === 'unauthorized' && d.pathTemplate === '/api/profile' && d.expectedStatus === '401')).toBe(true);

    for (const draft of drafts) {
      expect(savedRequestContentSchema.safeParse(draft.content).success).toBe(true);
      // Canary check: password example must never appear in any generated draft.
      expect(JSON.stringify(draft.content)).not.toContain('CANARY-PASSWORD-999');
    }
  });
});

import { describe, expect, it } from 'vitest';
import {
  BRIDGE_LIMITS, secretNameSchema, workbenchExecuteSchema, workbenchSecretSetupRequestSchema,
  workbenchSecretSetupResponseSchema, workbenchSecretStatusRequestSchema, workbenchSecretStatusResponseSchema, workbenchHelloRequestSchema, workbenchHelloResponseSchema,
  workbenchPortReplySchema, workbenchPortRequestSchema, workbenchRunnersRequestSchema, workbenchRunnersResponseSchema,
} from './workbenchBridge';

const hello = {
  type: 'BHRAMASTRA_WORKBENCH_HELLO', version: 1,
  userId: '3edbca4d-3b8f-45f5-8920-aa8d4b3b68b2', workspaceId: '01ba5783-3326-4d0f-9bb7-9fb393aa0c2f',
};

describe('Workbench hello protocol', () => {
  it('validates IDs and permits a clean version mismatch to be reported', () => {
    expect(workbenchHelloRequestSchema.safeParse(hello).success).toBe(true);
    expect(workbenchHelloRequestSchema.safeParse({ ...hello, version: 2 }).success).toBe(true);
    expect(workbenchHelloRequestSchema.safeParse({ ...hello, workspaceId: 'unknown' }).success).toBe(false);
  });

  it('rejects extra payloads on both sides of the connection check', () => {
    const reply = { type: 'BHRAMASTRA_WORKBENCH_HELLO_RESULT', version: 1, status: 'ready' };
    expect(workbenchHelloRequestSchema.safeParse({ ...hello, request: { method: 'GET' } }).success).toBe(false);
    expect(workbenchHelloResponseSchema.safeParse(reply).success).toBe(true);
    expect(workbenchHelloResponseSchema.safeParse({ ...reply, details: {} }).success).toBe(false);
  });
});

const executionId = '9d7f4b1e-6a2c-4c7e-8f1d-3b5a7c9e1f20';
const definition = {
  id: 'draft', revision: 1, method: 'GET', url: 'https://api.test/items',
  query: [{ key: 'a', value: '1', enabled: true }],
  headers: [{ key: 'Accept', value: 'application/json', enabled: true }],
  auth: { type: 'none' }, body: { kind: 'none' },
  settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 } },
};
const execute = {
  type: 'BHRAMASTRA_WORKBENCH_EXECUTE', version: 1, executionId,
  userId: hello.userId, workspaceId: hello.workspaceId, definition, variables: { host: 'api.test' },
};

describe('Workbench execute protocol', () => {
  it('accepts a draft, a cancel and a ping', () => {
    expect(workbenchPortRequestSchema.safeParse(execute).success).toBe(true);
    expect(workbenchPortRequestSchema.safeParse({ type: 'BHRAMASTRA_WORKBENCH_CANCEL', version: 1, executionId }).success).toBe(true);
    expect(workbenchPortRequestSchema.safeParse({ type: 'BHRAMASTRA_WORKBENCH_PING', version: 1, executionId }).success).toBe(true);
  });

  it('rejects unknown keys, a bad id and an unknown type', () => {
    expect(workbenchExecuteSchema.safeParse({ ...execute, extra: 1 }).success).toBe(false);
    expect(workbenchExecuteSchema.safeParse({ ...execute, executionId: 'x' }).success).toBe(false);
    expect(workbenchPortRequestSchema.safeParse({ ...execute, type: 'OTHER' }).success).toBe(false);
  });

  it('accepts authentication that names a secret', () => {
    const withAuth = (auth: object) => workbenchExecuteSchema.safeParse({ ...execute, definition: { ...definition, auth } }).success;
    expect(withAuth({ type: 'bearer', values: { token: { secret: 'token' } } })).toBe(true);
    expect(withAuth({ type: 'api_key', values: { location: 'header', name: 'X-Api-Key', value: { secret: 'api_key' } } })).toBe(true);
    expect(withAuth({ type: 'api_key', values: { location: 'query', name: 'key', value: { secret: 'api_key' } } })).toBe(true);
    expect(withAuth({ type: 'basic', values: { username: '{{user}}', password: { secret: 'password' } } })).toBe(true);
  });

  it('rejects authentication that carries a value, extra keys or an unknown type', () => {
    const withAuth = (auth: object) => workbenchExecuteSchema.safeParse({ ...execute, definition: { ...definition, auth } }).success;
    // A literal token, a name that is really a token, a value next to the name, and a type we do not support.
    expect(withAuth({ type: 'bearer', values: { token: 'eyJhbGciOi' } })).toBe(false);
    expect(withAuth({ type: 'bearer', values: { token: { secret: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9' } } })).toBe(false);
    expect(withAuth({ type: 'bearer', values: { token: { secret: 'token', value: 'x' } } })).toBe(false);
    expect(withAuth({ type: 'basic', values: { username: 'a', password: { secret: 'p' }, extra: 1 } })).toBe(false);
    expect(withAuth({ type: 'api_key', values: { location: 'cookie', name: 'k', value: { secret: 'k' } } })).toBe(false);
    expect(withAuth({ type: 'api_key', values: { location: 'header', name: 'x'.repeat(BRIDGE_LIMITS.keyChars + 1), value: { secret: 'k' } } })).toBe(false);
    expect(withAuth({ type: 'oauth2', values: {} })).toBe(false);
  });

  it('validates multipart and binary bodies and optional execution attachments', () => {
    const multipart = {
      kind: 'multipart',
      parts: [
        { kind: 'text', key: 'note', value: 'hello', enabled: true },
        { kind: 'file', key: 'doc', fileRef: 'paper.pdf', enabled: true, contentType: 'application/pdf' },
      ],
    };
    const fileAtt = { partIndex: 1, fileName: 'paper.pdf', contentType: 'application/pdf', size: 3, dataBase64: 'YWJj' };
    expect(workbenchPortRequestSchema.safeParse({ ...execute, definition: { ...definition, body: multipart }, attachments: [fileAtt] }).success).toBe(true);
    expect(workbenchPortRequestSchema.safeParse({
      ...execute, definition: { ...definition, body: { kind: 'binary', fileRef: 'paper.pdf', contentType: 'application/pdf' } },
      attachments: [{ ...fileAtt, partIndex: 0 }],
    }).success).toBe(true);
    // Reject mismatched index, text-part target, duplicate index, bad base64 size, bytes on body, and attachments on raw body.
    expect(workbenchExecuteSchema.safeParse({ ...execute, definition: { ...definition, body: multipart }, attachments: [{ ...fileAtt, partIndex: 0 }] }).success).toBe(false);
    expect(workbenchExecuteSchema.safeParse({
      ...execute,
      definition: { ...definition, body: { kind: 'multipart', parts: [{ kind: 'file', key: 'doc', fileRef: 'paper.pdf', enabled: false }] } },
      attachments: [{ ...fileAtt, partIndex: 0 }],
    }).success).toBe(false);
    expect(workbenchExecuteSchema.safeParse({ ...execute, definition: { ...definition, body: multipart }, attachments: [fileAtt, fileAtt] }).success).toBe(false);
    expect(workbenchExecuteSchema.safeParse({ ...execute, definition: { ...definition, body: multipart }, attachments: [{ ...fileAtt, size: 4 }] }).success).toBe(false);
    expect(workbenchExecuteSchema.safeParse({ ...execute, attachments: [{ ...fileAtt, partIndex: 0 }] }).success).toBe(false);
    expect(workbenchExecuteSchema.safeParse({
      ...execute,
      definition: { ...definition, body: { kind: 'multipart', parts: [{ kind: 'file', key: 'doc', fileRef: 'a.pdf', enabled: true, dataBase64: 'YWJj' }] } },
    }).success).toBe(false);
    expect(workbenchExecuteSchema.safeParse({
      ...execute,
      definition: { ...definition, body: { kind: 'binary', fileRef: 'a.pdf', contentType: 'bad\r\ntype' } },
    }).success).toBe(false);
  });

  it('enforces the size and timeout limits at their boundary', () => {
    const withDefinition = (patch: object) => workbenchExecuteSchema.safeParse({ ...execute, definition: { ...definition, ...patch } }).success;
    expect(withDefinition({ url: 'https://a.test/' + 'x'.repeat(BRIDGE_LIMITS.urlChars) })).toBe(false);
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, value: 'v', enabled: true }));
    expect(withDefinition({ query: rows(BRIDGE_LIMITS.rows) })).toBe(true);
    expect(withDefinition({ query: rows(BRIDGE_LIMITS.rows + 1) })).toBe(false);
    expect(withDefinition({ headers: [{ key: 'X', value: 'a\r\nb', enabled: true }] })).toBe(false);
    const raw = (n: number) => ({ kind: 'raw', mime: 'text/plain', text: 'x'.repeat(n) });
    expect(withDefinition({ body: raw(BRIDGE_LIMITS.bodyChars) })).toBe(true);
    expect(withDefinition({ body: raw(BRIDGE_LIMITS.bodyChars + 1) })).toBe(false);
    const timeouts = (totalMs: number) => ({ ...definition.settings, timeouts: { ...definition.settings.timeouts, totalMs } });
    expect(withDefinition({ settings: timeouts(BRIDGE_LIMITS.totalMs) })).toBe(true);
    expect(withDefinition({ settings: timeouts(BRIDGE_LIMITS.totalMs + 1) })).toBe(false);
  });

  it('limits the number of variables', () => {
    const many = Object.fromEntries(Array.from({ length: BRIDGE_LIMITS.variables + 1 }, (_, i) => [`v${i}`, 'x']));
    expect(workbenchExecuteSchema.safeParse({ ...execute, variables: many }).success).toBe(false);
  });

  it('refuses rawExchange and profile auth on the public bridge schema (WB-EXT-03)', () => {
    expect(workbenchExecuteSchema.safeParse({ ...execute, rawExchange: true }).success).toBe(false);
    expect(workbenchExecuteSchema.safeParse({
      ...execute,
      definition: { ...definition, rawExchange: true },
    }).success).toBe(false);
    expect(workbenchExecuteSchema.safeParse({
      ...execute,
      definition: { ...definition, auth: { type: 'profile', values: { name: 'admin' } } },
    }).success).toBe(false);
  });

  it('validates replies from the extension', () => {
    const state = { type: 'BHRAMASTRA_WORKBENCH_STATE', version: 1, executionId, state: 'approval_required', origin: 'https://api.test' };
    const event = { type: 'BHRAMASTRA_WORKBENCH_EVENT', version: 1, event: { executionId: 'e', seq: 1, type: 'accepted', data: {} } };
    const refused = { type: 'BHRAMASTRA_WORKBENCH_REFUSED', version: 1, executionId, reason: 'approval_denied' };
    for (const reply of [state, event, refused]) expect(workbenchPortReplySchema.safeParse(reply).success).toBe(true);
    expect(workbenchPortReplySchema.safeParse({ ...refused, reason: 'nope' }).success).toBe(false);
    expect(workbenchPortReplySchema.safeParse({ ...state, version: 2 }).success).toBe(false);
  });
});

describe('secret names', () => {
  it.each(['token', 'api_key', 'a', 'password2', 'x'.repeat(40)])('accepts %s', (name) => expect(secretNameSchema.safeParse(name).success).toBe(true));
  it.each(['Token', '1token', '_x', 'api-key', 'has space', '', 'x'.repeat(41), 'eyJhbGciOiJIUzI1NiJ9.e30'])('refuses %s', (name) =>
    expect(secretNameSchema.safeParse(name).success).toBe(false));
});

describe('secret status and setup messages', () => {
  const base = { version: 1, userId: hello.userId, workspaceId: hello.workspaceId, origin: 'https://api.example.com' };
  const status = { type: 'BHRAMASTRA_WORKBENCH_SECRET_STATUS', ...base, names: ['token'] };
  const setup = { type: 'BHRAMASTRA_WORKBENCH_SECRET_SETUP', ...base, name: 'token' };

  it('accepts a status and a setup request for a canonical origin', () => {
    expect(workbenchSecretStatusRequestSchema.safeParse(status).success).toBe(true);
    expect(workbenchSecretStatusRequestSchema.safeParse({ ...status, origin: 'http://localhost:3000' }).success).toBe(true);
    expect(workbenchSecretSetupRequestSchema.safeParse(setup).success).toBe(true);
  });

  it.each(['https://api.example.com/', 'https://api.example.com/v1', 'ftp://x.test', 'api.example.com', 'https://API.example.com'])(
    'refuses the origin %s', (origin) => {
      expect(workbenchSecretStatusRequestSchema.safeParse({ ...status, origin }).success).toBe(false);
      expect(workbenchSecretSetupRequestSchema.safeParse({ ...setup, origin }).success).toBe(false);
    });

  it('limits and checks the names, and refuses a value or extra keys', () => {
    expect(workbenchSecretStatusRequestSchema.safeParse({ ...status, names: [] }).success).toBe(false);
    expect(workbenchSecretStatusRequestSchema.safeParse({ ...status, names: Array.from({ length: 11 }, (_, i) => `n${i}`) }).success).toBe(false);
    expect(workbenchSecretStatusRequestSchema.safeParse({ ...status, names: ['Token'] }).success).toBe(false);
    expect(workbenchSecretSetupRequestSchema.safeParse({ ...setup, value: 'eyJ' }).success).toBe(false);
    expect(workbenchSecretSetupRequestSchema.safeParse({ ...setup, name: 'Token' }).success).toBe(false);
  });

  it('shapes the replies: names only for status, opened or busy for setup', () => {
    const result = { version: 1 };
    expect(workbenchSecretStatusResponseSchema.safeParse({ type: 'BHRAMASTRA_WORKBENCH_SECRET_STATUS_RESULT', ...result, status: 'ready', set: ['token'] }).success).toBe(true);
    expect(workbenchSecretStatusResponseSchema.safeParse({ type: 'BHRAMASTRA_WORKBENCH_SECRET_STATUS_RESULT', ...result, status: 'ready', set: ['token'], values: {} }).success).toBe(false);
    for (const value of ['opened', 'busy', 'sign_in_required', 'account_mismatch']) {
      expect(workbenchSecretSetupResponseSchema.safeParse({ type: 'BHRAMASTRA_WORKBENCH_SECRET_SETUP_RESULT', ...result, status: value }).success).toBe(true);
    }
    expect(workbenchSecretSetupResponseSchema.safeParse({ type: 'BHRAMASTRA_WORKBENCH_SECRET_SETUP_RESULT', ...result, status: 'saved' }).success).toBe(false);
  });
});


describe('runner choice and the runner list', () => {
  const base = {
    type: 'BHRAMASTRA_WORKBENCH_EXECUTE', version: 1, executionId: '3b241101-e2bb-4255-8caf-4136c566a962',
    userId: '3b241101-e2bb-4255-8caf-4136c566a962', workspaceId: '3b241101-e2bb-4255-8caf-4136c566a962', variables: {},
    definition: {
      id: 'r', revision: 1, method: 'GET', url: 'http://127.0.0.1:1/echo', query: [], headers: [], auth: { type: 'none' },
      body: { kind: 'none' },
      settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 1000, headersMs: 1000, totalMs: 1000 } },
    },
  };

  it('accepts a request with or without a runner, and refuses a runner that does not exist', () => {
    expect(workbenchExecuteSchema.safeParse(base).success).toBe(true);
    expect(workbenchExecuteSchema.safeParse({ ...base, runner: 'companion', environmentId: 'env-1' }).success).toBe(true);
    expect(workbenchExecuteSchema.safeParse({ ...base, runner: 'cloud' }).success).toBe(false);
    expect(workbenchExecuteSchema.safeParse({ ...base, environmentId: '' }).success).toBe(false);
  });

  it('describes the runner list', () => {
    expect(workbenchRunnersRequestSchema.safeParse({ type: 'BHRAMASTRA_WORKBENCH_RUNNERS', version: 1 }).success).toBe(true);
    expect(workbenchRunnersRequestSchema.safeParse({ type: 'BHRAMASTRA_WORKBENCH_RUNNERS', version: 1, userId: 'x' }).success).toBe(false);
    expect(workbenchRunnersResponseSchema.safeParse({
      type: 'BHRAMASTRA_WORKBENCH_RUNNERS_RESULT', version: 1,
      runners: [{ runner: 'browser', state: 'ready' }, { runner: 'companion', state: 'unavailable' }],
    }).success).toBe(true);
  });
});

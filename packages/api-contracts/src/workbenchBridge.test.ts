import { describe, expect, it } from 'vitest';
import {
  BRIDGE_LIMITS, workbenchExecuteSchema, workbenchHelloRequestSchema, workbenchHelloResponseSchema,
  workbenchPortReplySchema, workbenchPortRequestSchema,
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

  it('rejects anything that carries a secret, a file or a cookie-style auth', () => {
    const withDefinition = (patch: object) => workbenchExecuteSchema.safeParse({ ...execute, definition: { ...definition, ...patch } });
    expect(withDefinition({ auth: { type: 'bearer', values: { token: { secret: 'T' } } } }).success).toBe(false);
    expect(withDefinition({ body: { kind: 'multipart', parts: [] } }).success).toBe(false);
    expect(withDefinition({ body: { kind: 'binary', fileRef: 'f' } }).success).toBe(false);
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

  it('validates replies from the extension', () => {
    const state = { type: 'BHRAMASTRA_WORKBENCH_STATE', version: 1, executionId, state: 'approval_required', origin: 'https://api.test' };
    const event = { type: 'BHRAMASTRA_WORKBENCH_EVENT', version: 1, event: { executionId: 'e', seq: 1, type: 'accepted', data: {} } };
    const refused = { type: 'BHRAMASTRA_WORKBENCH_REFUSED', version: 1, executionId, reason: 'approval_denied' };
    for (const reply of [state, event, refused]) expect(workbenchPortReplySchema.safeParse(reply).success).toBe(true);
    expect(workbenchPortReplySchema.safeParse({ ...refused, reason: 'nope' }).success).toBe(false);
    expect(workbenchPortReplySchema.safeParse({ ...state, version: 2 }).success).toBe(false);
  });
});

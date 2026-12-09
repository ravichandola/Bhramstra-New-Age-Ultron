import { describe, expect, it, vi } from 'vitest';
import { createCloudProvider, verifyKey } from '../llm/cloudProviders';
import { type AgentLlmConfig, connectApiKey, type KeyStore } from '../llm/connection';
import { detectProvider, maskKey } from '../llm/detectKey';
import { AgentLlmError } from '../llm/errors';
import { AGENT_ACTION_SCHEMA } from '../types';

const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
const fail = (status: number, message = 'nope') =>
  Promise.resolve(new Response(JSON.stringify({ error: { message } }), { status }));

const ACTION = { thought: 'go', type: 'click', id: 3, text: null, expected: null, severity: null };
const request = { system: 'sys', prompt: 'page', schema: AGENT_ACTION_SCHEMA as unknown as Record<string, unknown> };

function memoryStore(): KeyStore & { saved: AgentLlmConfig | null } {
  const store = {
    saved: null as AgentLlmConfig | null,
    get: async () => store.saved,
    set: async (c: AgentLlmConfig) => void (store.saved = c),
    clear: async () => void (store.saved = null),
  };
  return store;
}

describe('detectProvider', () => {
  it('recognises each vendor from the key shape', () => {
    expect(detectProvider('sk-ant-api03-abc')).toBe('anthropic');
    expect(detectProvider('AIzaSyABC123')).toBe('gemini');
    expect(detectProvider('sk-proj-abc')).toBe('openai');
    expect(detectProvider('sk-abc')).toBe('openai');
  });

  it('checks Claude before OpenAI because both start with sk-', () => {
    expect(detectProvider('sk-ant-x')).toBe('anthropic');
  });

  it('returns null for unknown, empty or spaced keys', () => {
    expect(detectProvider('')).toBeNull();
    expect(detectProvider('hello')).toBeNull();
    expect(detectProvider('sk-ant x')).toBeNull();
  });

  it('masks all but the ends of a key', () => {
    expect(maskKey('sk-ant-1234567890abcdef')).toBe('sk-ant••••cdef');
    expect(maskKey('short')).toBe('••••');
  });
});

describe('cloud providers', () => {
  it('Claude: forces a tool call and returns its input', async () => {
    const fetchImpl = vi.fn(() => ok({ content: [{ type: 'text', text: 'hi' }, { type: 'tool_use', input: ACTION }] }));
    const out = await createCloudProvider('anthropic', { apiKey: 'sk-ant-k', fetchImpl }).generateJson(request);
    expect(out).toEqual(ACTION);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('sk-ant-k');
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe('claude-sonnet-5-5');
    expect(body.tool_choice).toEqual({ type: 'tool', name: 'next_action' });
    expect(body.tools[0].input_schema).toEqual(AGENT_ACTION_SCHEMA);
  });

  it('OpenAI: asks for strict JSON schema output and parses the message', async () => {
    const fetchImpl = vi.fn(() => ok({ choices: [{ message: { content: JSON.stringify(ACTION) } }] }));
    const out = await createCloudProvider('openai', { apiKey: 'sk-k', fetchImpl }).generateJson(request);
    expect(out).toEqual(ACTION);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer sk-k');
    const body = JSON.parse(init.body as string);
    expect(body.response_format.type).toBe('json_schema');
    expect(body.response_format.json_schema.strict).toBe(true);
    expect(body.messages[0]).toEqual({ role: 'system', content: 'sys' });
  });

  it('Gemini: sends the key as a header and reads the first candidate', async () => {
    const fetchImpl = vi.fn(() => ok({ candidates: [{ content: { parts: [{ text: JSON.stringify(ACTION) }] } }] }));
    const out = await createCloudProvider('gemini', { apiKey: 'AIza-k', model: 'gemini-x', fetchImpl }).generateJson(request);
    expect(out).toEqual(ACTION);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/models/gemini-x:generateContent');
    expect(url).not.toContain('AIza-k');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('AIza-k');
    expect(JSON.parse(init.body as string).generationConfig.responseMimeType).toBe('application/json');
  });

  it('maps HTTP failures to friendly typed errors', async () => {
    const p = (status: number) => createCloudProvider('openai', { apiKey: 'k', fetchImpl: () => fail(status) });
    await expect(p(401).generateJson(request)).rejects.toMatchObject({ kind: 'auth' });
    await expect(p(429).generateJson(request)).rejects.toMatchObject({ kind: 'rate-limit' });
    await expect(p(503).generateJson(request)).rejects.toMatchObject({ kind: 'server' });
  });

  it('reports a network failure and bad output', async () => {
    const down = createCloudProvider('gemini', { apiKey: 'k', fetchImpl: () => Promise.reject(new TypeError('x')) });
    await expect(down.generateJson(request)).rejects.toMatchObject({ kind: 'network' });
    const junk = createCloudProvider('gemini', {
      apiKey: 'k',
      fetchImpl: () => ok({ candidates: [{ content: { parts: [{ text: 'not json' }] } }] }),
    });
    await expect(junk.generateJson(request)).rejects.toMatchObject({ kind: 'bad-output' });
  });
});

describe('connectApiKey', () => {
  it('detects, verifies and saves the key', async () => {
    const store = memoryStore();
    const fetchImpl = vi.fn(() => ok({ data: [] })) as unknown as typeof fetch;
    const config = await connectApiKey('  sk-ant-abc  ', store, { fetchImpl });
    expect(config).toEqual({ provider: 'anthropic', apiKey: 'sk-ant-abc', model: 'claude-sonnet-5-5' });
    expect(store.saved).toEqual(config);
  });

  it('does not save a key the vendor rejects', async () => {
    const store = memoryStore();
    const fetchImpl = (() => fail(401)) as unknown as typeof fetch;
    await expect(connectApiKey('sk-bad', store, { fetchImpl })).rejects.toBeInstanceOf(AgentLlmError);
    expect(store.saved).toBeNull();
  });

  it('asks for a manual pick when the format is unknown, and honours it', async () => {
    const store = memoryStore();
    await expect(connectApiKey('weird-key', store)).rejects.toMatchObject({ kind: 'bad-request' });
    const fetchImpl = vi.fn(() => ok({})) as unknown as typeof fetch;
    const config = await connectApiKey('weird-key', store, { forceProvider: 'gemini', fetchImpl });
    expect(config.provider).toBe('gemini');
  });

  it('verifyKey calls a read-only models endpoint per vendor', async () => {
    const fetchImpl = vi.fn(() => ok({}));
    await verifyKey('openai', 'sk-k', fetchImpl);
    await verifyKey('gemini', 'AIza-k', fetchImpl);
    const urls = fetchImpl.mock.calls.map((c) => (c as unknown as [string])[0]);
    expect(urls[0]).toBe('https://api.openai.com/v1/models');
    expect(urls[1]).toContain('generativelanguage.googleapis.com/v1beta/models');
  });
});

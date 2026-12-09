import type { AiJsonRequest, AiProvider } from '../../ai/types';
import { type CloudProviderId, DEFAULT_MODEL, PROVIDER_LABEL } from './detectKey';
import { AgentLlmError, errorFromStatus } from './errors';

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

interface CloudOptions {
  apiKey: string;
  model?: string;
  fetchImpl?: FetchLike;
}

const TOOL_NAME = 'next_action';
const MAX_OUTPUT_TOKENS = 1024;

async function readError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } | string };
    return typeof body.error === 'string' ? body.error : body.error?.message ?? '';
  } catch {
    return '';
  }
}

async function send(fetchImpl: FetchLike, provider: CloudProviderId, url: string, init: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, init);
  } catch (err) {
    if (init.signal?.aborted) throw err;
    throw new AgentLlmError('network', `Could not reach ${PROVIDER_LABEL[provider]}. Check your connection.`);
  }
  if (!res.ok) throw errorFromStatus(res.status, PROVIDER_LABEL[provider], await readError(res));
  return res.json();
}

function parseJsonText(text: string | undefined, provider: CloudProviderId): unknown {
  if (!text) throw new AgentLlmError('bad-output', `${PROVIDER_LABEL[provider]} returned an empty answer.`);
  try {
    return JSON.parse(text);
  } catch {
    throw new AgentLlmError('bad-output', `${PROVIDER_LABEL[provider]} did not return valid JSON.`);
  }
}

const post = (headers: Record<string, string>, body: unknown, signal?: AbortSignal): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
  signal,
});

function anthropicProvider({ apiKey, model = DEFAULT_MODEL.anthropic, fetchImpl = fetch }: CloudOptions): AiProvider {
  const headers = {
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01',
    // Required for calls made straight from a browser extension. The key never leaves this machine except to Anthropic.
    'anthropic-dangerous-direct-browser-access': 'true',
  };
  return {
    availability: async () => 'available',
    prepare: async () => {},
    async generateJson({ system, prompt, schema, signal }: AiJsonRequest) {
      const data = (await send(
        fetchImpl,
        'anthropic',
        'https://api.anthropic.com/v1/messages',
        post(headers, {
          model,
          max_tokens: MAX_OUTPUT_TOKENS,
          system,
          messages: [{ role: 'user', content: prompt }],
          tools: [{ name: TOOL_NAME, description: 'Report the next step.', input_schema: schema }],
          tool_choice: { type: 'tool', name: TOOL_NAME },
        }, signal)
      )) as { content?: Array<{ type: string; input?: unknown }> };
      const block = data.content?.find((b) => b.type === 'tool_use');
      if (!block || block.input === undefined) throw new AgentLlmError('bad-output', 'Claude did not choose a step.');
      return block.input;
    },
  };
}

function openAiProvider({ apiKey, model = DEFAULT_MODEL.openai, fetchImpl = fetch }: CloudOptions): AiProvider {
  const headers = { authorization: `Bearer ${apiKey}` };
  return {
    availability: async () => 'available',
    prepare: async () => {},
    async generateJson({ system, prompt, schema, signal }: AiJsonRequest) {
      const data = (await send(
        fetchImpl,
        'openai',
        'https://api.openai.com/v1/chat/completions',
        post(headers, {
          model,
          max_tokens: MAX_OUTPUT_TOKENS,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: prompt },
          ],
          response_format: { type: 'json_schema', json_schema: { name: TOOL_NAME, strict: true, schema } },
        }, signal)
      )) as { choices?: Array<{ message?: { content?: string; refusal?: string } }> };
      const message = data.choices?.[0]?.message;
      if (message?.refusal) throw new AgentLlmError('bad-output', `OpenAI declined: ${message.refusal.slice(0, 120)}`);
      return parseJsonText(message?.content, 'openai');
    },
  };
}

function geminiProvider({ apiKey, model = DEFAULT_MODEL.gemini, fetchImpl = fetch }: CloudOptions): AiProvider {
  const headers = { 'x-goog-api-key': apiKey };
  return {
    availability: async () => 'available',
    prepare: async () => {},
    async generateJson({ system, prompt, schema, signal }: AiJsonRequest) {
      const data = (await send(
        fetchImpl,
        'gemini',
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        post(headers, {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseJsonSchema: schema,
            maxOutputTokens: MAX_OUTPUT_TOKENS,
          },
        }, signal)
      )) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      return parseJsonText(data.candidates?.[0]?.content?.parts?.[0]?.text, 'gemini');
    },
  };
}

export function createCloudProvider(provider: CloudProviderId, options: CloudOptions): AiProvider {
  switch (provider) {
    case 'anthropic':
      return anthropicProvider(options);
    case 'openai':
      return openAiProvider(options);
    case 'gemini':
      return geminiProvider(options);
  }
}

const VERIFY: Record<CloudProviderId, (key: string) => { url: string; headers: Record<string, string> }> = {
  anthropic: (key) => ({
    url: 'https://api.anthropic.com/v1/models?limit=1',
    headers: {
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
  }),
  openai: (key) => ({ url: 'https://api.openai.com/v1/models', headers: { authorization: `Bearer ${key}` } }),
  gemini: (key) => ({
    url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',
    headers: { 'x-goog-api-key': key },
  }),
};

/** Cheap read-only call that proves the key is valid. Throws AgentLlmError('auth') when it is not. */
export async function verifyKey(provider: CloudProviderId, apiKey: string, fetchImpl: FetchLike = fetch): Promise<void> {
  const { url, headers } = VERIFY[provider](apiKey.trim());
  await send(fetchImpl, provider, url, { method: 'GET', headers });
}

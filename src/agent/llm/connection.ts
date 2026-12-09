import type { AiProvider } from '../../ai/types';
import { chromePromptProvider } from '../../ai/chromePromptProvider';
import { createCloudProvider, verifyKey } from './cloudProviders';
import { type CloudProviderId, DEFAULT_MODEL, detectProvider } from './detectKey';
import { AgentLlmError } from './errors';

/** junior = on-device model, one page at a time. experienced = a cloud model with a longer memory. */
export type TesterLevel = 'junior' | 'experienced';

export interface AgentLlmConfig {
  provider: CloudProviderId;
  apiKey: string;
  model: string;
}

const STORAGE_KEY = 'agentLlmConfig';

export interface KeyStore {
  get(): Promise<AgentLlmConfig | null>;
  set(config: AgentLlmConfig): Promise<void>;
  clear(): Promise<void>;
}

/** Keys stay in this browser profile (chrome.storage.local) and are never part of an export or a log. */
export const chromeKeyStore: KeyStore = {
  async get() {
    const stored = (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY] as AgentLlmConfig | undefined;
    return stored?.apiKey && stored.provider ? stored : null;
  },
  async set(config) {
    await chrome.storage.local.set({ [STORAGE_KEY]: config });
  },
  async clear() {
    await chrome.storage.local.remove(STORAGE_KEY);
  },
};

/**
 * One box, any vendor: works out the provider from the key, proves the key with a read-only call, then saves it.
 * `forceProvider` lets the tester override the guess when a key format is unrecognised.
 */
export async function connectApiKey(
  rawKey: string,
  store: KeyStore,
  options: { forceProvider?: CloudProviderId; model?: string; fetchImpl?: typeof fetch } = {}
): Promise<AgentLlmConfig> {
  const apiKey = rawKey.trim();
  if (!apiKey) throw new AgentLlmError('bad-request', 'Paste an API key first.');
  const provider = options.forceProvider ?? detectProvider(apiKey);
  if (!provider) {
    throw new AgentLlmError(
      'bad-request',
      'This key format is not recognised. Pick Claude, Gemini or OpenAI manually.'
    );
  }
  await verifyKey(provider, apiKey, options.fetchImpl);
  const config: AgentLlmConfig = { provider, apiKey, model: options.model ?? DEFAULT_MODEL[provider] };
  await store.set(config);
  return config;
}

export async function resolveProvider(level: TesterLevel, store: KeyStore): Promise<AiProvider> {
  if (level === 'junior') return chromePromptProvider;
  const config = await store.get();
  if (!config) {
    throw new AgentLlmError('auth', 'Add an API key to use the experienced tester, or switch to the junior tester.');
  }
  return createCloudProvider(config.provider, { apiKey: config.apiKey, model: config.model });
}

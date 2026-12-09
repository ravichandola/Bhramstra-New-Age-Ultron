export type CloudProviderId = 'anthropic' | 'gemini' | 'openai';

export const PROVIDER_LABEL: Record<CloudProviderId, string> = {
  anthropic: 'Claude',
  gemini: 'Gemini',
  openai: 'OpenAI',
};

/** Defaults the tester can override. Kept in one place because model names change. */
export const DEFAULT_MODEL: Record<CloudProviderId, string> = {
  anthropic: 'claude-sonnet-5-5',
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4.1',
};

/**
 * Guesses the provider from the key's shape. A guess only: `verifyKey` proves the key works, and the tester can
 * still pick the provider by hand when a vendor changes its key format.
 */
export function detectProvider(rawKey: string): CloudProviderId | null {
  const key = rawKey.trim();
  if (!key || /\s/.test(key)) return null;
  if (key.startsWith('sk-ant-')) return 'anthropic';
  if (key.startsWith('AIza')) return 'gemini';
  if (key.startsWith('sk-')) return 'openai';
  return null;
}

export function maskKey(rawKey: string): string {
  const key = rawKey.trim();
  if (key.length <= 10) return '••••';
  return `${key.slice(0, 6)}••••${key.slice(-4)}`;
}

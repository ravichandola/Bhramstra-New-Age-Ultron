import type { AppConfig } from '../application/ports';

/** The build's environment: the same .env names as the extension. The anon key is public. */
const env = import.meta.env as Record<string, string | undefined>;

export const SUPABASE_URL = env.WXT_SUPABASE_URL?.trim();
export const SUPABASE_ANON_KEY = env.WXT_SUPABASE_ANON_KEY?.trim();

export const appConfig: AppConfig = {
  configured: Boolean(SUPABASE_URL && SUPABASE_ANON_KEY),
  region: env.WXT_SUPABASE_REGION?.trim() || null,
  extensionUrl: env.WXT_EXTENSION_URL?.trim() || null,
  ciSuitesUrl: SUPABASE_URL ? `${SUPABASE_URL.replace(/\/+$/, '')}/functions/v1/ci-suites` : null,
};

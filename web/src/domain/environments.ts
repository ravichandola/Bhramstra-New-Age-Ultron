import type { EnvironmentInput, EnvironmentSummary, OpenedEnvironment } from '@bhramastra/api-contracts';
export { isUrlAllowedByHosts, isValidAllowedHostPattern } from '@bhramastra/api-contracts';

export type EnvironmentSaveOutcome =
  | { status: 'saved' | 'unchanged'; environment: OpenedEnvironment }
  | { status: 'conflict'; head: OpenedEnvironment };

export interface EnvironmentSaveInput extends EnvironmentInput {
  id: string | null;
  expectedRevision?: number;
}

/**
 * Resolves plain enabled variable values from a shared environment.
 * Secret slots (`{ secret: name }`) never carry values and are excluded from the plain variable map.
 */
export function environmentPlainVariables(
  env: OpenedEnvironment | null | undefined,
  isCredential: (name: string) => boolean,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!env) return out;
  for (const row of env.values) {
    const key = row.key.trim();
    if (!row.enabled || !key || key.startsWith('$') || typeof row.value !== 'string') continue;
    if (isCredential(key)) continue;
    out[key] = row.value;
  }
  return out;
}

/**
 * Precedence (ADR-008 + Plan 05): request variable with value > local profile > shared environment.
 * Empty draft values do not mask profile/environment values.
 */
export function mergeVariableScopes(
  envVars: Readonly<Record<string, string>>,
  profileVars: Readonly<Record<string, string>>,
  draftVars: ReadonlyArray<readonly [string, string]>,
  isCredential: (name: string) => boolean,
): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const [k, v] of Object.entries(envVars)) {
    if (!isCredential(k)) merged[k] = v;
  }
  for (const [k, v] of Object.entries(profileVars)) {
    if (!isCredential(k)) merged[k] = v;
  }
  for (const [rawKey, value] of draftVars) {
    const k = rawKey.trim();
    if (!k || k.startsWith('$')) continue;
    if (value !== '' || !Object.hasOwn(merged, k)) merged[k] = value;
  }
  return merged;
}

export type { EnvironmentInput, EnvironmentSummary, OpenedEnvironment };

import { isCredentialName } from '@bhramastra/api-contracts';

/**
 * Values taken from earlier responses (a login's token). They live in memory for this session only: never saved,
 * never written to storage, cleared on sign-out or when the workspace changes.
 */
export interface RunVariable {
  name: string;
  value: string;
  /** True for a credential: shown masked, and also masked in responses. */
  secret: boolean;
  /** The request that set it, for the list the person sees. */
  from: string;
}

export type RunVariables = Readonly<Record<string, RunVariable>>;

export const NO_RUN_VARIABLES: RunVariables = {};

/** Adds what an extraction found. A later extraction of the same name replaces the earlier one. */
export function applyExtraction(
  current: RunVariables,
  variables: Readonly<Record<string, string>>,
  secretNames: ReadonlySet<string>,
  from: string,
): RunVariables {
  const next: Record<string, RunVariable> = { ...current };
  for (const [name, value] of Object.entries(variables)) {
    next[name] = { name, value, secret: secretNames.has(name) || isCredentialName(name), from };
  }
  return next;
}

/** `profile < run variables < variables typed with a value`: what Send uses for `{{name}}`. */
export function mergeVariables(
  profileVars: Readonly<Record<string, string>>,
  run: RunVariables,
  typed: ReadonlyArray<readonly [string, string]>,
): Record<string, string> {
  const merged: Record<string, string> = { ...profileVars };
  for (const variable of Object.values(run)) merged[variable.name] = variable.value;
  for (const [name, value] of typed) if (value !== '') merged[name] = value;
  return merged;
}

/** What the page may show for a variable. */
export function displayValue(variable: RunVariable): string {
  return variable.secret ? '••••••••' : variable.value;
}

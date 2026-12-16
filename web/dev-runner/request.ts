import { SPEC_PATH, type StartFunctionalRun } from '../src/domain/functionalTests';

export const MAX_SPECS = 100;

export type Checked = { ok: true; value: StartFunctionalRun } | { ok: false; error: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Checks a request to start a run. Spec paths must match the suite's file names and be among the spec files on
 * disk (`known`), so nothing else from the request can reach a command line. Other fields are ignored.
 */
export function validateStartRequest(body: unknown, known: ReadonlySet<string>): Checked {
  if (!isRecord(body)) return { ok: false, error: 'Send the specs to run.' };
  const { specs, grep = null, headed = false, rebuild = false } = body;
  if (!Array.isArray(specs) || !specs.every((s): s is string => typeof s === 'string')) {
    return { ok: false, error: 'specs must be a list of spec files.' };
  }
  if (specs.length > MAX_SPECS) return { ok: false, error: `Choose at most ${MAX_SPECS} spec files.` };
  if (new Set(specs).size !== specs.length) return { ok: false, error: 'A spec file is listed twice.' };
  const bad = specs.find((s) => !SPEC_PATH.test(s));
  if (bad !== undefined) return { ok: false, error: `"${bad.slice(0, 80)}" is not a spec file of the suite.` };
  const missing = specs.find((s) => !known.has(s));
  if (missing !== undefined) return { ok: false, error: `${missing} is not there any more. Reload the page.` };
  if (grep !== null && grep !== '@positive' && grep !== '@negative') return { ok: false, error: 'grep must be @positive, @negative or null.' };
  if (typeof headed !== 'boolean' || typeof rebuild !== 'boolean') return { ok: false, error: 'headed and rebuild must be true or false.' };
  return { ok: true, value: { specs: [...specs].sort(), grep, headed, rebuild } };
}

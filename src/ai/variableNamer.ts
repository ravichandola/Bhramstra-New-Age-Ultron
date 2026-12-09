import { VARIABLE_NAME, type DetectedVariable, type VariableNameOverrides } from '../testdata/plan';
import { cleanText } from './text';
import type { AiProvider } from './types';

type NameableVariable = Pick<DetectedVariable, 'key' | 'kind' | 'fieldLabel'>;

const SYSTEM_PROMPT = [
  'You name test-data variables for an automated test.',
  'For each input give a short camelCase JavaScript identifier (2 to 24 letters or digits, starting with a lowercase letter) that says what the value is, e.g. loginEmail, billingPhone.',
  'Use only the kind and field name given. Return one entry per input with the same "n".',
].join(' ');

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    names: {
      type: 'array',
      items: {
        type: 'object',
        properties: { n: { type: 'integer' }, name: { type: 'string' } },
        required: ['n', 'name'],
        additionalProperties: false,
      },
    },
  },
  required: ['names'],
  additionalProperties: false,
} as const;

/** Only the kind and field name are sent: detected values (including secrets) never reach the model. */
export async function suggestVariableNames(
  provider: AiProvider,
  variables: readonly NameableVariable[],
  signal?: AbortSignal
): Promise<VariableNameOverrides> {
  if (variables.length === 0) return {};
  const prompt = `Inputs:\n${variables.map((v, i) => `n=${i + 1}: kind=${v.kind} | field=${v.fieldLabel || 'unknown'}`).join('\n')}`;
  const output = (await provider.generateJson({ system: SYSTEM_PROMPT, prompt, schema: RESPONSE_SCHEMA, signal })) as { names?: unknown } | null;
  if (!Array.isArray(output?.names)) throw new Error('The on-device model returned no variable names. Try again.');
  const result: VariableNameOverrides = {};
  for (const entry of output.names) {
    const { n, name } = (entry ?? {}) as { n?: unknown; name?: unknown };
    const variable = typeof n === 'number' ? variables[n - 1] : undefined;
    const clean = cleanText(name, 2, 24);
    if (variable && clean && VARIABLE_NAME.test(clean)) result[variable.key] = clean;
  }
  return result;
}

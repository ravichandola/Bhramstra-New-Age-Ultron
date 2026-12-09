import type { CleanupSuggestion } from '../cleanup/detect';
import { cleanText, redactedText } from './text';
import type { AiProvider } from './types';

const SYSTEM_PROMPT = [
  'You explain, in one short sentence each, why a recorded test step looks redundant and could be removed.',
  'Each input gives the rule that flagged it and the step involved. At most 15 words per reason, plain English, no quotes.',
  'Use only the facts given. Do not claim the step is certainly unnecessary: say it looks redundant.',
].join(' ');

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    reasons: {
      type: 'array',
      items: {
        type: 'object',
        properties: { n: { type: 'integer' }, reason: { type: 'string' } },
        required: ['n', 'reason'],
        additionalProperties: false,
      },
    },
  },
  required: ['reasons'],
  additionalProperties: false,
} as const;

export type CleanupItem = Pick<CleanupSuggestion, 'id' | 'rule' | 'step' | 'keptStep' | 'label'> & { inputValue?: string };

/** Only the rule, step numbers and the redacted label are sent. The decision to remove stays with the user. */
export async function explainCleanup(provider: AiProvider, items: readonly CleanupItem[], signal?: AbortSignal): Promise<Record<string, string>> {
  if (items.length === 0) return {};
  const prompt = items
    .map((it, i) => `n=${i + 1}: rule=${it.rule} | step ${it.step}: ${redactedText(it)}${it.keptStep ? ` | related step ${it.keptStep}` : ''}`)
    .join('\n');
  const out = (await provider.generateJson({ system: SYSTEM_PROMPT, prompt: `Flagged steps:\n${prompt}`, schema: RESPONSE_SCHEMA, signal })) as { reasons?: unknown } | null;
  if (!Array.isArray(out?.reasons)) throw new Error('The on-device model returned no explanations. Try again.');
  const result: Record<string, string> = {};
  for (const entry of out.reasons) {
    const { n, reason } = (entry ?? {}) as { n?: unknown; reason?: unknown };
    const item = typeof n === 'number' ? items[n - 1] : undefined;
    const clean = cleanText(reason, 8, 120);
    if (item && clean) result[item.id] = `${clean}.`;
  }
  return result;
}

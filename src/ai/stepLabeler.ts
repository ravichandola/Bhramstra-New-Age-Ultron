import type { ActionItem } from '../types/session';
import { chunk, cleanText, describeAction, hashText } from './text';
import type { AiProvider } from './types';

export type LabelableAction = Pick<ActionItem, 'id' | 'step' | 'kind' | 'label' | 'elementType' | 'pageName' | 'inputValue'>;

/** A cached suggestion. `hash` ties it to the exact input, so an edited step is re-labelled. */
export interface AiLabelEntry {
  hash: string;
  label: string;
}
export type AiLabelMap = Record<string, AiLabelEntry>;

/** Navigation and checkpoint labels are already generated from structured data; only user gestures are polished. */
const LABELABLE_KINDS = new Set<ActionItem['kind']>(['click', 'input', 'hover']);
export const LABEL_BATCH_SIZE = 12;
const MIN_LABEL_LENGTH = 3;
const MAX_LABEL_LENGTH = 90;

const SYSTEM_PROMPT = [
  'You rename recorded browser test steps into short, plain-English test-step names.',
  'Rules: imperative mood, at most 8 words, no trailing punctuation, no quotes.',
  'Use only the facts given. Never invent names, values or outcomes. Keep UI element names as written.',
  'Return one entry per input step, using the same "n" value.',
].join(' ');

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    labels: {
      type: 'array',
      items: {
        type: 'object',
        properties: { n: { type: 'integer' }, label: { type: 'string' } },
        required: ['n', 'label'],
        additionalProperties: false,
      },
    },
  },
  required: ['labels'],
  additionalProperties: false,
} as const;

export function isLabelable(action: LabelableAction): boolean {
  return LABELABLE_KINDS.has(action.kind);
}

export function fingerprint(action: LabelableAction): string {
  return hashText(describeAction(action));
}

function parseBatch(output: unknown, batch: LabelableAction[]): AiLabelMap {
  const entries = (output as { labels?: unknown } | null)?.labels;
  if (!Array.isArray(entries)) return {};
  const byStep = new Map(batch.map((action) => [action.step, action]));
  const result: AiLabelMap = {};
  for (const entry of entries) {
    const { n, label } = (entry ?? {}) as { n?: unknown; label?: unknown };
    const action = typeof n === 'number' ? byStep.get(n) : undefined;
    const clean = cleanText(label, MIN_LABEL_LENGTH, MAX_LABEL_LENGTH);
    if (action && clean) result[action.id] = { hash: fingerprint(action), label: clean };
  }
  return result;
}

export interface LabelStepsOptions {
  provider: AiProvider;
  actions: readonly LabelableAction[];
  /** Existing suggestions; steps whose fingerprint still matches are not sent again. */
  cache?: AiLabelMap;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

/** Returns suggestions for the steps that needed one. A failed batch is skipped, not fatal. */
export async function labelSteps({ provider, actions, cache = {}, signal, onProgress }: LabelStepsOptions): Promise<AiLabelMap> {
  const pending = actions.filter((a) => isLabelable(a) && cache[a.id]?.hash !== fingerprint(a));
  const batches = chunk(pending, LABEL_BATCH_SIZE);
  const result: AiLabelMap = {};
  let failures = 0;
  let lastError: unknown;
  for (const [index, batch] of batches.entries()) {
    signal?.throwIfAborted();
    const prompt = `Steps:\n${batch.map((a) => `n=${a.step}: ${describeAction(a)}`).join('\n')}`;
    try {
      Object.assign(result, parseBatch(await provider.generateJson({ system: SYSTEM_PROMPT, prompt, schema: RESPONSE_SCHEMA, signal }), batch));
    } catch (error) {
      if (signal?.aborted) throw error;
      failures += 1;
      lastError = error;
    }
    onProgress?.(index + 1, batches.length);
  }
  if (batches.length > 0 && failures === batches.length) throw lastError instanceof Error ? lastError : new Error('The on-device model returned no usable output.');
  return result;
}

/** Overlays valid suggestions as `aiLabel`; exporters read that field and know nothing about AI. */
export function applyAiLabels<T extends LabelableAction>(actions: readonly T[], labels: AiLabelMap): Array<T & { aiLabel?: string }> {
  return actions.map((action) => {
    const entry = labels[action.id];
    return entry && entry.hash === fingerprint(action) ? { ...action, aiLabel: entry.label } : action;
  });
}

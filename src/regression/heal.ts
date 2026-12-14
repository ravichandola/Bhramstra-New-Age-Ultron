import type { HealedLocator } from './types';

/** Annotation type a regression spec writes when a step found its element through a fallback locator. */
export const HEAL_ANNOTATION = 'bhramastra-heal';
/** Most heals kept per test and the longest text per field: the JSON crosses a process boundary. */
export const MAX_HEALS = 50;
const MAX_ID = 200;
const MAX_SELECTOR = 500;
const MAX_TITLE = 300;

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() && value.length <= max ? value : null;

/** One annotation's description, or null when it is not a well-formed heal. */
export function parseHeal(description: string | undefined): HealedLocator | null {
  if (!description) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(description);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const actionId = text(o.actionId, MAX_ID);
  const candidateId = text(o.candidateId, MAX_ID);
  const selector = typeof o.selector === 'string' ? o.selector.slice(0, MAX_SELECTOR) : null;
  if (!actionId || !candidateId || selector === null) return null;
  const stepTitle = typeof o.stepTitle === 'string' && o.stepTitle.trim() ? o.stepTitle.slice(0, MAX_TITLE) : undefined;
  return { actionId, candidateId, selector, ...(stepTitle ? { stepTitle } : {}) };
}

/** The heals of one attempt, one per action (the first wins), ignoring anything malformed. */
export function healsOf(annotations: readonly { type: string; description?: string }[] | undefined): HealedLocator[] {
  const out: HealedLocator[] = [];
  const seen = new Set<string>();
  for (const a of annotations ?? []) {
    if (a?.type !== HEAL_ANNOTATION) continue;
    const heal = parseHeal(a.description);
    if (!heal || seen.has(heal.actionId)) continue;
    seen.add(heal.actionId);
    out.push(heal);
    if (out.length >= MAX_HEALS) break;
  }
  return out;
}

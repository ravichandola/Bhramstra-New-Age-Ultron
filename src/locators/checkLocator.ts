import { selectorOf } from './playwright';
import type { LocatorOption, LocatorPlan } from './types';

const squash = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Whether this candidate finds the element by the words a text check reads: any `text` step, or a role name that
 * is the element's text (one starts with the other: the sample may be cut short, a counter stem is a prefix).
 * Such a locator stops finding the element as soon as the text is wrong, so the check could only ever say
 * "not found" instead of "expected X, received Y".
 */
export function readsContent(option: LocatorOption, elementText: string): boolean {
  const text = squash(elementText);
  return option.steps.some((st) => {
    if (st.kind === 'text') return true;
    if (st.kind !== 'role' || !text) return false;
    const name = squash(st.name);
    return name.length > 0 && (name.startsWith(text) || text.startsWith(name));
  });
}

/**
 * For a check of an element's text: select a unique, solid candidate that does not depend on that text, when the
 * selected one does. Changes nothing when there is no such candidate, so it never falls back to a DOM position.
 */
export function preferContentIndependent(plan: LocatorPlan, elementText: string): LocatorPlan {
  const current = plan.candidates.find((c) => c.id === plan.selectedId);
  if (!current || !readsContent(current, elementText)) return plan;
  const better = plan.candidates.find((c) => c.matchCount === 1 && !c.fragile && !readsContent(c, elementText));
  if (!better) return plan;
  return { ...plan, selectedId: better.id, selector: selectorOf(better.steps) };
}

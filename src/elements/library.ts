import type { LocatorOption } from '../locators/types';
import type { TestCase } from '../testcase/types';
import { candidateSelector, describeCandidate } from './key';
import type { ElementUsage, SharedElement } from './types';

const MAX_NAME = 80;

/** Ids of the elements one test case points at. */
function elementIdsOf(tc: TestCase): Set<string> {
  const ids = new Set<string>();
  for (const item of [...(tc.recording?.actions ?? []), ...(tc.recording?.checkpoints ?? [])]) {
    if (item.elementId) ids.add(item.elementId);
  }
  return ids;
}

/** For "Used in N test cases": each library element and the test cases that point at it (none: an empty list). */
export function usage(library: readonly SharedElement[], testCases: readonly TestCase[]): ElementUsage {
  const out: ElementUsage = Object.fromEntries(library.map((e) => [e.id, [] as string[]]));
  for (const tc of testCases) {
    for (const id of elementIdsOf(tc)) out[id]?.push(tc.id);
  }
  return out;
}

export function selectedCandidate(element: SharedElement): LocatorOption | undefined {
  return element.locator.candidates.find((c) => c.id === element.locator.selectedId);
}

/** The current locator in words, for people. */
export function readableLocator(element: SharedElement): string {
  const option = selectedCandidate(element);
  return option ? describeCandidate(option) : element.selector;
}

/** The current locator may break on the next layout change, or did not find exactly one element when recorded. */
export function isFragileElement(element: SharedElement): boolean {
  const option = selectedCandidate(element);
  return !option || option.fragile || option.matchCount !== 1 || !!element.locator.unsupported;
}

/** Make another recorded candidate the element's locator. Null when the element has no such candidate. */
export function updateElementLocator(element: SharedElement, candidateId: string, now: number = Date.now()): SharedElement | null {
  const option = element.locator.candidates.find((c) => c.id === candidateId);
  if (!option) return null;
  if (element.locator.selectedId === candidateId) return element;
  return { ...element, locator: { ...element.locator, selectedId: candidateId, selector: candidateSelector(option) }, selector: candidateSelector(option), updatedAt: now };
}

/** Rename an element. Null when the name is empty after trimming. */
export function renameElement(element: SharedElement, name: string, now: number = Date.now()): SharedElement | null {
  const cleaned = name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME).trim();
  if (!cleaned) return null;
  return cleaned === element.name ? element : { ...element, name: cleaned, updatedAt: now };
}

/**
 * Accepting a healed step: the element the step points at takes the candidate that worked, so every test case
 * using it benefits. Null when the step is not linked to a library element, or the element has no such candidate.
 */
export function healElement(library: readonly SharedElement[], testCase: TestCase, actionId: string, candidateId: string, now: number = Date.now()): SharedElement | null {
  const recording = testCase.recording;
  const item = recording?.actions.find((a) => a.id === actionId) ?? recording?.checkpoints.find((c) => c.id === actionId);
  const element = item?.elementId ? library.find((e) => e.id === item.elementId) : undefined;
  return element ? updateElementLocator(element, candidateId, now) : null;
}

/** Elements grouped by app, apps and names in alphabetical order. */
export function byOrigin(library: readonly SharedElement[]): [string, SharedElement[]][] {
  const groups = new Map<string, SharedElement[]>();
  for (const e of [...library].sort((a, b) => a.name.localeCompare(b.name))) {
    groups.set(e.origin, [...(groups.get(e.origin) ?? []), e]);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

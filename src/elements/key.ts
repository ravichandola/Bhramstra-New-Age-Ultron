import type { LocatorOption, LocatorPlan, LocatorStep } from '../locators/types';

/** Step kinds that name an element the way a person sees it, so they survive layout changes. */
const STABLE_KINDS: ReadonlySet<LocatorStep['kind']> = new Set(['testId', 'role', 'label', 'placeholder']);
/** Lower is preferred: a test id is the most deliberate identity, a placeholder the least. */
const RANK: Record<string, number> = { testId: 0, role: 1, label: 2, placeholder: 3 };

const stepKey = (s: LocatorStep) => (s.kind === 'role' ? `role:${s.role}:${s.name}` : `${s.kind}:${s.value}`);

/** A candidate that identifies one element by stable steps only (no CSS, no text, not fragile). */
function isStable(option: LocatorOption): boolean {
  return !option.fragile && option.matchCount === 1 && option.steps.length > 0 && option.steps.every((s) => STABLE_KINDS.has(s.kind));
}

/** Single-step candidates first, then by the kind of the last (target) step. */
function rank(option: LocatorOption): number {
  const target = option.steps[option.steps.length - 1]!;
  return (option.steps.length - 1) * 10 + (RANK[target.kind] ?? 9);
}

/** The candidate an element is known by, independent of which candidate is selected. Null when none is stable. */
export function identityCandidate(locator: LocatorPlan): LocatorOption | null {
  const stable = locator.candidates.filter(isStable);
  if (!stable.length) return null;
  return stable.reduce((best, c) => (rank(c) < rank(best) ? c : best));
}

/**
 * Identity of an element: its origin, its frame and its best stable candidate. Two recordings of the same button
 * produce the same key. Null for elements found by position or other fragile CSS only, which are never shared,
 * and for plans that cannot be replayed.
 */
export function stableKey(locator: LocatorPlan | undefined, origin: string, frameSelector?: string): string | null {
  if (!locator || locator.unsupported) return null;
  const identity = identityCandidate(locator);
  if (!identity) return null;
  return [origin, frameSelector ?? '', locator.frames.join(' >> '), identity.steps.map(stepKey).join(' >> ')].join('\n');
}

/** A candidate as a selector string, in the format the recorder writes (`captureLocator`). */
export function candidateSelector(option: LocatorOption): string {
  return option.steps
    .map((s) => (s.kind === 'role' ? `role=${s.role}[name=${JSON.stringify(s.name)}]` : s.kind === 'css' ? s.value : `${s.kind}=${JSON.stringify(s.value)}`))
    .join(' >> ');
}

const KIND_WORDS: Record<Exclude<LocatorStep['kind'], 'role'>, string> = {
  testId: 'Test ID',
  label: 'Label',
  placeholder: 'Placeholder',
  text: 'Text',
  css: 'CSS',
};

/** A candidate in words, for people: `Button named "Sign in"`, `Test ID "login" inside Dialog named "Cart"`. */
export function describeCandidate(option: LocatorOption): string {
  return [...option.steps]
    .reverse()
    .map((s) => (s.kind === 'role' ? `${s.role[0]!.toUpperCase()}${s.role.slice(1)} named ${JSON.stringify(s.name)}` : `${KIND_WORDS[s.kind]} ${JSON.stringify(s.value)}`))
    .join(' inside ');
}

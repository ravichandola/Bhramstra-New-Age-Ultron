import type { LocatorPlan } from '../locators/types';
import type { TestCase } from '../testcase/types';
import type { ActionItem, CheckpointItem } from '../types/session';
import { identityCandidate, stableKey } from './key';
import type { SharedElement } from './types';

/** An action or check that can point at a shared element. */
export type Linkable = Pick<ActionItem, 'locator' | 'selector' | 'frameSelector' | 'elementId'>;

export interface LinkResult {
  testCase: TestCase;
  /** The library with the elements this test case needed added (the same array when none were). */
  library: SharedElement[];
  /** Elements made for this test case, so the caller can store and share just those. */
  created: SharedElement[];
}

const MAX_NAME = 80;
/** Words that follow a quoted typed value or a target ("Enter "x" in ...", "Drag "a" to ...") rather than an element type. */
const NOT_A_TYPE = new Set(['in', 'into', 'to', 'from', 'on', 'as', 'with']);

const clean = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME).trim();

/**
 * The element named in a recorded label: `Click on "Sign in" button` → `Sign in button`. A quoted typed value
 * (`Enter "x" in "Email" input`) is skipped, so names never hold what was typed.
 */
export function nameFromLabel(label: string): string | null {
  for (const match of label.matchAll(/"([^"]+)"\s+([A-Za-z][\w-]*)/g)) {
    const type = match[2]!;
    if (!NOT_A_TYPE.has(type.toLowerCase())) return clean(`${match[1]} ${type}`) || null;
  }
  return null;
}

/** A name from the element's stable identity, for checks (which carry no label). */
export function nameFromLocator(locator: LocatorPlan | undefined): string | null {
  const identity = locator ? identityCandidate(locator) : null;
  const target = identity?.steps[identity.steps.length - 1];
  if (!target) return null;
  if (target.kind === 'role') return clean(`${target.name} ${target.role}`) || null;
  if (target.kind === 'label' || target.kind === 'placeholder') return clean(`${target.value} field`) || null;
  return clean(target.value) || null;
}

/** 64-bit FNV-1a as hex: the same element gets the same id on every computer, so teammates do not duplicate it. */
function hash(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x01000193) ^ (b >>> 13);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/** Elements of the same place (this computer, or one workspace) as the test case. */
const sameScope = (element: SharedElement, workspaceId: string | undefined) => (element.workspaceId ?? null) === (workspaceId ?? null);

export const elementKey = (element: SharedElement): string | null => stableKey(element.locator, element.origin, element.frameSelector);

/**
 * The library element an action or check is, if any: the one it already points at, else the one with the same
 * stable identity in the same app. Pass a library of one scope (this computer or one workspace).
 */
export function matchElement(item: Linkable, library: readonly SharedElement[], origin: string): SharedElement | undefined {
  if (item.elementId) {
    const linked = library.find((e) => e.id === item.elementId);
    if (linked) return linked;
  }
  const key = stableKey(item.locator, origin, item.frameSelector);
  return key ? library.find((e) => elementKey(e) === key) : undefined;
}

interface Linker {
  link(item: Linkable, origin: string, name: () => string): string | undefined;
  created: SharedElement[];
}

function linker(library: readonly SharedElement[], workspaceId: string | undefined, now: number): Linker {
  const ids = new Set(library.map((e) => e.id));
  const byKey = new Map<string, SharedElement>();
  for (const element of library) {
    const key = sameScope(element, workspaceId) ? elementKey(element) : null;
    if (key && !byKey.has(key)) byKey.set(key, element);
  }
  const created: SharedElement[] = [];
  const freeId = (key: string) => {
    const base = `el-${hash(`${workspaceId ?? 'local'}\n${key}`)}`;
    let id = base;
    for (let n = 2; ids.has(id); n += 1) id = `${base}-${n}`;
    return id;
  };
  return {
    created,
    link(item, origin, name) {
      if (item.elementId && ids.has(item.elementId)) return item.elementId;
      const key = stableKey(item.locator, origin, item.frameSelector);
      if (!key) return item.elementId;
      let element = byKey.get(key);
      if (!element) {
        element = {
          id: freeId(key),
          name: name(),
          origin,
          locator: item.locator!,
          selector: item.selector,
          ...(item.frameSelector ? { frameSelector: item.frameSelector } : {}),
          updatedAt: now,
          ...(workspaceId ? { workspaceId } : {}),
        };
        byKey.set(key, element);
        ids.add(element.id);
        created.push(element);
      }
      return element.id;
    },
  };
}

const withElement = <T extends { elementId?: string }>(item: T, elementId: string | undefined): T => {
  if (item.elementId === elementId) return item;
  const { elementId: _old, ...rest } = item;
  return (elementId ? { ...rest, elementId } : rest) as T;
};

/** The check a checkpoint action stands for (planTestCase pairs them the same way). */
const pairOf = (action: ActionItem, checkpoints: readonly CheckpointItem[]) =>
  checkpoints.find((c) => c.createdAt === action.timestamp && c.selector === action.selector);

/**
 * Points every action and check of an authorized test case's recording that has a stable locator at a library
 * element, adding elements for the ones the library does not have yet. Fragile (position-only) locators are left
 * alone. Idempotent and pure: running it again changes nothing, and the inputs are not mutated.
 */
export function linkElements(tc: TestCase, library: SharedElement[], now: number = Date.now()): LinkResult {
  const recording = tc.recording;
  if (tc.status !== 'approved' || !recording) return { testCase: tc, library, created: [] };
  const { session } = recording;
  const ln = linker(library, tc.workspaceId, now);
  const fallback = 'Element';

  const checkpoints = recording.checkpoints.map((cp) =>
    withElement(cp, ln.link(cp, session.origin, () => nameFromLocator(cp.locator) ?? fallback))
  );
  const actions = recording.actions.map((a) => {
    if (a.kind === 'navigation') return a;
    const origin = a.pageOrigin ?? session.origin;
    // A checkpoint action and its check must keep the same selector, or the check is no longer found.
    const pair = a.kind === 'checkpoint' ? pairOf(a, recording.checkpoints) : undefined;
    if (pair) return withElement(a, checkpoints[recording.checkpoints.indexOf(pair)]!.elementId);
    return withElement(a, ln.link(a, origin, () => nameFromLabel(a.label) ?? nameFromLocator(a.locator) ?? (clean(a.label) || fallback)));
  });

  const changed = actions.some((a, i) => a !== recording.actions[i]) || checkpoints.some((c, i) => c !== recording.checkpoints[i]);
  if (!changed) return { testCase: tc, library, created: [] };
  return {
    testCase: { ...tc, recording: { ...recording, actions, checkpoints } },
    library: ln.created.length ? [...library, ...ln.created] : library,
    created: ln.created,
  };
}

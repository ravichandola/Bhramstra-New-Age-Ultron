import { create } from 'zustand';
import { shareElementChange, shareNewElements } from '../backend/elementSync';
import { visibleHere } from '../backend/recordSync';
import { canReview, shareTarget } from '../backend/shareTarget';
import { healElement, renameElement, updateElementLocator } from '../elements/library';
import { linkElements } from '../elements/link';
import { dexieElementRepository, type ElementRepository } from '../elements/repository';
import type { SharedElement } from '../elements/types';
import type { TestCase } from '../testcase/types';

export interface ElementState {
  /** The library shown here: this computer's elements and the open workspace's. */
  elements: SharedElement[];
  error: string | null;
  load: () => Promise<void>;
  /**
   * Links the authorized test cases among these to the library, adding the elements they need, and saves both.
   * Returns the test cases that changed. Idempotent, so it doubles as the backfill for test cases authorized
   * before the library existed.
   */
  link: (testCases: readonly TestCase[]) => Promise<TestCase[]>;
  rename: (id: string, name: string) => Promise<boolean>;
  /** Make another recorded candidate the element's locator, for every test case that uses it. */
  chooseCandidate: (id: string, candidateId: string) => Promise<boolean>;
  /** Accept a healed step: its element takes the candidate that worked. False when the step is not linked. */
  acceptHeal: (testCase: TestCase, actionId: string, candidateId: string) => Promise<boolean>;
  reset: () => void;
}

/** Why this person cannot change a shared element (it changes what authorized tests do), or null. */
function refusal(element: SharedElement): string | null {
  const target = shareTarget();
  if (!target || element.workspaceId !== target.workspaceId || canReview(target.role)) return null;
  return 'Only a reviewer, admin or owner can change a shared element.';
}

const linkable = (tc: TestCase) => tc.status === 'approved' && !!tc.recording && visibleHere(tc);

export function createElementStore(repo: ElementRepository, now: () => number = Date.now) {
  return create<ElementState>((set, get) => {
    // Links run one at a time, so two loads at once do not both make the same element.
    let queue: Promise<unknown> = Promise.resolve();
    const serial = <T>(work: () => Promise<T>): Promise<T> => {
      const next = queue.then(work, work);
      queue = next.catch(() => undefined);
      return next;
    };

    const show = (library: readonly SharedElement[]) => set({ elements: library.filter(visibleHere), error: null });

    const save = async (next: SharedElement | null, problem: string) => {
      if (!next) {
        set({ error: problem });
        return false;
      }
      const refused = refusal(next);
      if (refused) {
        set({ error: refused });
        return false;
      }
      await repo.put([next]);
      await shareElementChange(next);
      set((state) => ({ elements: state.elements.map((e) => (e.id === next.id ? next : e)), error: null }));
      return true;
    };
    const find = (id: string) => get().elements.find((e) => e.id === id);

    return {
      elements: [],
      error: null,

      load: async () => show(await repo.list()),

      link: (testCases) =>
        serial(async () => {
          let library = await repo.list();
          const changed: TestCase[] = [];
          const created: SharedElement[] = [];
          for (const tc of testCases.filter(linkable)) {
            const result = linkElements(tc, library, now());
            if (result.testCase !== tc) changed.push(result.testCase);
            created.push(...result.created);
            library = result.library;
          }
          const saved = await repo.saveLinks(created, changed);
          await shareNewElements(created);
          show(library);
          return saved;
        }),

      rename: async (id, name) => {
        const element = find(id);
        return element ? save(renameElement(element, name, now()), 'Give the element a name.') : false;
      },

      chooseCandidate: async (id, candidateId) => {
        const element = find(id);
        return element ? save(updateElementLocator(element, candidateId, now()), 'That locator is not one of the recorded alternatives.') : false;
      },

      acceptHeal: async (testCase, actionId, candidateId) => {
        const healed = healElement(get().elements, testCase, actionId, candidateId, now());
        if (!healed) return false;
        // Thrown, not false: falling back to the test case would not work, the element overrides its locator.
        const refused = refusal(healed);
        if (refused) throw new Error(refused);
        return save(healed, '');
      },

      reset: () => set({ elements: [], error: null }),
    };
  });
}

export const useElementStore = createElementStore(dexieElementRepository);

import { create } from 'zustand';
import { db } from '../storage/db';
import { generateTestCase, submitBlocker } from '../testcase/generate';
import type { TestCase, TestCaseStep } from '../testcase/types';
import type { ActionItem, CheckpointItem, RecordingSession } from '../types/session';

interface TestCaseState {
  testCase: TestCase | null;
  error: string | null;
  /** Build a draft from a finished recording, unless this recording already has one. */
  generate: (session: RecordingSession, actions: ActionItem[], checkpoints: CheckpointItem[]) => Promise<void>;
  load: (sessionId: string) => Promise<void>;
  updateMeta: (patch: Partial<Pick<TestCase, 'title' | 'objective' | 'preconditions'>>) => Promise<void>;
  updateStep: (stepId: string, patch: Partial<Pick<TestCaseStep, 'action' | 'expected' | 'included' | 'assertion' | 'assertValue' | 'target'>>) => Promise<void>;
  addStep: () => Promise<void>;
  /** Tick the "I checked these against the spec" box (author while drafting, engineer while reviewing). */
  setChecked: (who: 'author' | 'reviewer', value: boolean) => Promise<void>;
  submit: (author: string) => Promise<boolean>;
  /** Test engineer sign-off. Rejection needs a reason; the author cannot approve their own work. */
  decide: (reviewer: string, decision: 'approved' | 'rejected', comment: string) => Promise<boolean>;
  reopen: () => Promise<void>;
  reset: () => void;
}

async function persist(testCase: TestCase): Promise<void> {
  await db.testCases.put(testCase);
}

const renumber = (steps: TestCaseStep[]): TestCaseStep[] => steps.map((s, i) => ({ ...s, step: i + 1 }));

export const useTestCaseStore = create<TestCaseState>((set, get) => {
  const commit = async (next: TestCase) => {
    set({ testCase: next, error: null });
    await persist(next);
  };
  const editable = (): TestCase | null => {
    const tc = get().testCase;
    if (!tc) return null;
    if (tc.status !== 'draft') {
      set({ error: 'This test case is locked. Reopen it to edit.' });
      return null;
    }
    return tc;
  };

  return {
    testCase: null,
    error: null,

    generate: async (session, actions, checkpoints) => {
      const existing = await db.testCases.get(session.id);
      if (existing) return set({ testCase: existing, error: null });
      await commit(generateTestCase(session, actions, checkpoints));
    },

    load: async (sessionId) => {
      const found = await db.testCases.get(sessionId);
      set({ testCase: found ?? null, error: null });
    },

    updateMeta: async (patch) => {
      const tc = editable();
      if (tc) await commit({ ...tc, ...patch });
    },

    updateStep: async (stepId, patch) => {
      const tc = editable();
      if (!tc) return;
      const textChanged = ['action', 'expected', 'assertion', 'assertValue', 'target'].some((k) => k in patch && k !== 'included');
      await commit({
        ...tc,
        steps: tc.steps.map((s) =>
          s.id === stepId ? { ...s, ...patch, ...(textChanged ? { edited: true } : {}), ...('target' in patch ? { fragile: false } : {}) } : s
        ),
      });
    },

    addStep: async () => {
      const tc = editable();
      if (!tc) return;
      const step: TestCaseStep = {
        id: `tcs-manual-${crypto.randomUUID()}`,
        step: tc.steps.length + 1,
        action: '',
        expected: '',
        assertion: null,
        assertValue: '',
        target: '',
        observed: 'Added during review',
        validation: 'inferred',
        included: true,
        edited: true,
      };
      await commit({ ...tc, steps: renumber([...tc.steps, step]) });
    },

    setChecked: async (who, value) => {
      const tc = get().testCase;
      if (!tc) return;
      if (who === 'author') {
        const draft = editable();
        if (draft) await commit({ ...draft, authorChecked: value });
      } else if (tc.status === 'submitted') {
        await commit({ ...tc, reviewerChecked: value });
      }
    },

    submit: async (author) => {
      const tc = editable();
      if (!tc) return false;
      const name = author.trim();
      const blocker = name ? submitBlocker(tc) : 'Enter your name to submit.';
      if (blocker) {
        set({ error: blocker });
        return false;
      }
      await commit({
        ...tc,
        steps: renumber(tc.steps.filter((s) => s.included)),
        status: 'submitted',
        submittedBy: name,
        submittedAt: Date.now(),
        reviewer: undefined,
        decidedAt: undefined,
        reviewComment: undefined,
        reviewerChecked: false,
      });
      return true;
    },

    decide: async (reviewer, decision, comment) => {
      const tc = get().testCase;
      if (!tc || tc.status !== 'submitted') return false;
      const name = reviewer.trim();
      if (!name) return set({ error: 'Enter the test engineer name.' }), false;
      if (name.toLowerCase() === tc.submittedBy?.toLowerCase()) {
        set({ error: 'The person who submitted this cannot authorize it.' });
        return false;
      }
      if (decision === 'approved' && !tc.reviewerChecked) {
        set({ error: 'Confirm you checked the expected results against the spec before authorizing.' });
        return false;
      }
      if (decision === 'rejected' && !comment.trim()) {
        set({ error: 'Say what needs fixing when rejecting.' });
        return false;
      }
      await commit({
        ...tc,
        status: decision,
        reviewer: name,
        decidedAt: Date.now(),
        reviewComment: comment.trim() || undefined,
      });
      return true;
    },

    reopen: async () => {
      const tc = get().testCase;
      if (!tc || (tc.status !== 'rejected' && tc.status !== 'submitted')) return;
      await commit({ ...tc, status: 'draft', authorChecked: false, reviewerChecked: false });
    },

    reset: () => set({ testCase: null, error: null }),
  };
});

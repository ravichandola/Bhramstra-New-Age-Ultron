import { create } from 'zustand';
import { db } from '../storage/db';
import { useManualStore } from './useManualStore';
import { useSuiteStore } from './useSuiteStore';
import { type AgentStepFacts, enrichTestCase } from '../testcase/agentEnrich';
import { GENERATOR_VERSION, generateTestCase, submitBlocker } from '../testcase/generate';
import { snapshotRecording } from '../testcase/recording';
import type { TestCase, TestCaseRecording, TestCaseStep } from '../testcase/types';
import type { ActionItem, CheckpointItem, RecordingSession } from '../types/session';

type StepPatch = Partial<Pick<TestCaseStep, 'action' | 'expected' | 'included' | 'optional' | 'assertion' | 'assertValue' | 'target'>>;

interface TestCaseState {
  /** Every test case, newest first. One is made per finished recording and kept until deleted. */
  testCases: TestCase[];
  /** The last problem, tied to the test case it happened in so only that card shows it. */
  error: { id: string; message: string } | null;
  loadAll: () => Promise<void>;
  /** Build a draft from a finished recording, unless it already has one. */
  generate: (session: RecordingSession, actions: ActionItem[], checkpoints: CheckpointItem[]) => Promise<void>;
  /**
   * A draft nobody has touched is rebuilt when the generator has improved since it was made, so old
   * wording and filtered-out noise do not linger. Edited or submitted test cases are never changed.
   */
  refreshStale: (session: RecordingSession, actions: ActionItem[], checkpoints: CheckpointItem[]) => Promise<void>;
  /** Throw away a draft's edits and build it again from the recording. */
  regenerate: (id: string, session: RecordingSession, actions: ActionItem[], checkpoints: CheckpointItem[]) => Promise<void>;
  /** Rewrite a fresh draft's steps in the AI tester's own words. Does not mark them as edited by a person. */
  applyAgentRun: (id: string, steps: readonly AgentStepFacts[], meta: { goal?: string; summary?: string }) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** Drop the draft of a recording that was discarded. */
  discardDraftFor: (sessionId: string) => Promise<void>;
  updateMeta: (id: string, patch: Partial<Pick<TestCase, 'title' | 'objective' | 'preconditions'>>) => Promise<void>;
  updateStep: (id: string, stepId: string, patch: StepPatch) => Promise<void>;
  addStep: (id: string) => Promise<void>;
  /** Tick "I checked these against the spec" (author while drafting, engineer while reviewing). */
  setChecked: (id: string, who: 'author' | 'reviewer', value: boolean) => Promise<void>;
  submit: (id: string, author: string) => Promise<boolean>;
  /**
   * Authorized tester sign-off. Rejection needs a reason; the author cannot approve their own work.
   * Authorizing copies the recording into the test case (the live one if given, else the saved run
   * history), so a regression suite does not depend on the 25-run history.
   */
  decide: (
    id: string,
    reviewer: string,
    decision: 'approved' | 'rejected',
    comment: string,
    recording?: TestCaseRecording | null
  ) => Promise<boolean>;
  reopen: (id: string) => Promise<void>;
  /** Forget everything in memory (the database is cleared separately). */
  reset: () => void;
}

const renumber = (steps: TestCaseStep[]): TestCaseStep[] => steps.map((s, i) => ({ ...s, step: i + 1 }));
const newestFirst = (list: TestCase[]) => [...list].sort((a, b) => b.generatedAt - a.generatedAt);
const untouched = (tc: TestCase) =>
  tc.status === 'draft' && !tc.authorChecked && tc.steps.every((s) => !s.edited && s.included);

/** Drop test cases that were deleted or are no longer authorized from every automation and manual suite. */
const syncSuites = async (testCases: readonly TestCase[]) => {
  await useSuiteStore.getState().sync(testCases);
  await useManualStore.getState().sync(testCases);
};

export const useTestCaseStore = create<TestCaseState>((set, get) => {
  const find = (id: string) => get().testCases.find((t) => t.id === id);

  const commit = async (next: TestCase) => {
    set((state) => ({
      testCases: newestFirst([...state.testCases.filter((t) => t.id !== next.id), next]),
      error: null,
    }));
    await db.testCases.put(next);
  };
  const fail = (id: string, message: string) => {
    set({ error: { id, message } });
    return false;
  };
  const editable = (id: string): TestCase | null => {
    const tc = find(id);
    if (!tc) return null;
    if (tc.status !== 'draft') {
      fail(id, 'This test case is locked. Reopen it to edit.');
      return null;
    }
    return tc;
  };

  return {
    testCases: [],
    error: null,

    loadAll: async () => {
      set({ testCases: newestFirst(await db.testCases.toArray()), error: null });
      await Promise.all([useSuiteStore.getState().load(), useManualStore.getState().load()]);
      await syncSuites(get().testCases);
    },

    generate: async (session, actions, checkpoints) => {
      if (find(session.id) ?? (await db.testCases.get(session.id))) return get().loadAll();
      await commit(generateTestCase(session, actions, checkpoints));
    },

    refreshStale: async (session, actions, checkpoints) => {
      const tc = find(session.id);
      if (!tc || (tc.generatorVersion ?? 0) >= GENERATOR_VERSION || !untouched(tc)) return;
      await commit({ ...generateTestCase(session, actions, checkpoints), generatedAt: tc.generatedAt });
    },

    regenerate: async (id, session, actions, checkpoints) => {
      if (!editable(id)) return;
      await commit(generateTestCase(session, actions, checkpoints));
    },

    applyAgentRun: async (id, steps, meta) => {
      const tc = find(id);
      if (tc && tc.status === 'draft') await commit(enrichTestCase(tc, steps, meta));
    },

    remove: async (id) => {
      set((state) => ({ testCases: state.testCases.filter((t) => t.id !== id), error: null }));
      await db.testCases.delete(id);
      await syncSuites(get().testCases);
    },

    discardDraftFor: async (sessionId) => {
      const tc = find(sessionId);
      if (tc && tc.status === 'draft') await get().remove(sessionId);
    },

    updateMeta: async (id, patch) => {
      const tc = editable(id);
      if (tc) await commit({ ...tc, ...patch });
    },

    updateStep: async (id, stepId, patch) => {
      const tc = editable(id);
      if (!tc) return;
      const textChanged = Object.keys(patch).some((k) => k !== 'included' && k !== 'optional');
      await commit({
        ...tc,
        steps: tc.steps.map((s) =>
          s.id === stepId
            ? { ...s, ...patch, ...(textChanged ? { edited: true } : {}), ...('target' in patch ? { fragile: false } : {}) }
            : s
        ),
      });
    },

    addStep: async (id) => {
      const tc = editable(id);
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

    setChecked: async (id, who, value) => {
      const tc = find(id);
      if (!tc) return;
      if (who === 'author') {
        const draft = editable(id);
        if (draft) await commit({ ...draft, authorChecked: value });
      } else if (tc.status === 'submitted') {
        await commit({ ...tc, reviewerChecked: value });
      }
    },

    submit: async (id, author) => {
      const tc = editable(id);
      if (!tc) return false;
      const name = author.trim();
      const blocker = name ? submitBlocker(tc) : 'Enter your name to submit.';
      if (blocker) return fail(id, blocker);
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

    decide: async (id, reviewer, decision, comment, recording) => {
      const tc = find(id);
      if (!tc || tc.status !== 'submitted') return false;
      const name = reviewer.trim();
      if (!name) return fail(id, 'Enter the authorized tester name.');
      if (name.toLowerCase() === tc.submittedBy?.toLowerCase()) {
        return fail(id, 'The person who submitted this cannot authorize it.');
      }
      if (decision === 'approved' && !tc.reviewerChecked) {
        return fail(id, 'Confirm you checked the expected results against the spec before authorizing.');
      }
      if (decision === 'rejected' && !comment.trim()) return fail(id, 'Say what needs fixing when rejecting.');
      let snapshot = decision === 'approved' ? recording ?? undefined : undefined;
      if (decision === 'approved' && !snapshot) {
        const run = await db.sessionRuns.get(tc.sessionId);
        if (run) snapshot = snapshotRecording(run.session, run.actions, run.checkpoints);
      }
      await commit({
        ...tc,
        ...(snapshot ? { recording: snapshot } : {}),
        status: decision,
        reviewer: name,
        decidedAt: Date.now(),
        reviewComment: comment.trim() || undefined,
      });
      await syncSuites(get().testCases);
      return true;
    },

    reopen: async (id) => {
      const tc = find(id);
      if (!tc || (tc.status !== 'rejected' && tc.status !== 'submitted')) return;
      await commit({ ...tc, status: 'draft', authorChecked: false, reviewerChecked: false });
    },

    reset: () => {
      set({ testCases: [], error: null });
      useSuiteStore.getState().reset();
      useManualStore.getState().reset();
    },
  };
});

import { shareBlocksFor } from '../backend/blockSync';
import { create } from 'zustand';
import { db } from '../storage/db';
import { useElementStore } from './useElementStore';
import { useManualStore } from './useManualStore';
import { useSuiteStore } from './useSuiteStore';
import { type AgentStepFacts, enrichTestCase } from '../testcase/agentEnrich';
import { type DataRowPatch, MAX_DATA_ROWS, moveDataRow, newDataRow, patchDataRow, rowsDependingOn } from '../testcase/dataSets';
import { GENERATOR_VERSION, generateTestCase, submitBlocker } from '../testcase/generate';
import { planSave, type SavePlan } from '../apiImport/savePlan';
import { snapshotRecording } from '../testcase/recording';
import { acceptHeal } from '../testcase/heal';
import { activeSteps } from '../testcase/branches';
import { deleteStep, duplicateStep, moveStep, renumber } from '../testcase/steps';
import { transferStep, type TransferMode, withCopied } from '../testcase/transfer';
import { addPageStep } from '../testcase/pages';
import type { ReviewDecision, TestCase, TestCaseRecording, TestCaseStep, TestDataRow } from '../testcase/types';
import { canReview, enqueueShared, shareTarget, type ShareTarget } from '../backend/shareTarget';
import { redactRecordingForUpload, redactTestCaseForUpload } from '../backend/redactForUpload';
import { supabaseSyncClient } from '../backend/syncClient';
import { INLINE_RECORDING_LIMIT, mergeRemoteTestCase, recordingPath } from '../backend/testCaseSync';
import { vitalsForUpload } from '../backend/vitalsForUpload';
import type { HealedLocator } from '../regression/types';
import type { ActionItem, CheckpointItem, RecordingSession } from '../types/session';

type StepPatch = Partial<Pick<TestCaseStep, 'action' | 'expected' | 'included' | 'optional' | 'assertion' | 'assertValue' | 'target' | 'timeoutSec' | 'waitFixed'>>;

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
  /** Save cases imported from an API file. Only adds: a case already saved is left as it is. */
  addImported: (cases: readonly TestCase[]) => Promise<SavePlan>;
  /** Drop the draft of a recording that was discarded. */
  discardDraftFor: (sessionId: string) => Promise<void>;
  updateMeta: (id: string, patch: Partial<Pick<TestCase, 'title' | 'objective' | 'preconditions'>>) => Promise<void>;
  updateStep: (id: string, stepId: string, patch: StepPatch) => Promise<void>;
  addStep: (id: string) => Promise<void>;
  /** Put a step at another position; steps replay in this order. */
  moveStep: (id: string, stepId: string, toIndex: number) => Promise<void>;
  /** Insert a copy of a step right after it (repeat an action, or the same action with another check). */
  duplicateStep: (id: string, stepId: string) => Promise<void>;
  /** Remove a step for good (unlike excluding it, which keeps it in the list). */
  deleteStep: (id: string, stepId: string) => Promise<void>;
  /**
   * Copy or move a step into another draft, with the recorded action it replays. `recording` is the source's, when
   * the caller has it (the live one). Problems show on the source's card. True when it was saved.
   */
  transferStep: (fromId: string, stepId: string, toId: string, atIndex: number, mode: TransferMode, recording?: TestCaseRecording | null) => Promise<boolean>;
  /** Add a step before `stepId` that opens the page it was recorded on. */
  openPageBefore: (id: string, stepId: string, route: string, recording?: TestCaseRecording | null) => Promise<boolean>;
  /**
   * Make the locator that healed a step in a regression run the action's selected one. Only an authorized test case is run,
   * and this changes which recorded locator replays, not what the reviewer approved, so it needs no new review.
   * A shared test case keeps its recording on this computer across pulls, so the choice applies here.
   */
  acceptHeal: (id: string, heal: HealedLocator) => Promise<boolean>;
  /** Data sets: the test runs once per enabled row. Same editing rules as the steps (drafts only). */
  addDataRows: (id: string, rows?: ReadonlyArray<Pick<TestDataRow, 'name' | 'values'>>) => Promise<void>;
  updateDataRow: (id: string, rowId: string, patch: DataRowPatch) => Promise<void>;
  removeDataRow: (id: string, rowId: string) => Promise<void>;
  moveDataRow: (id: string, rowId: string, delta: -1 | 1) => Promise<void>;
  /** Tick "I checked these against the spec" (author while drafting, engineer while reviewing). */
  setChecked: (id: string, who: 'author' | 'reviewer', value: boolean) => Promise<void>;
  /**
   * Share a local draft to the open workspace (or push local draft edits) without submitting for review.
   * Returns true when the server has the draft.
   */
  shareDraft: (id: string, recording?: TestCaseRecording | null) => Promise<boolean>;
  /** Replace unsent local edits of a shared draft with the workspace's version. */
  reloadShared: (id: string) => Promise<boolean>;
  /**
   * Send for authorization. Signed in with a workspace open, the test case is shared with the workspace under the
   * person's account (the typed name is ignored) and the recording goes with it when the workspace attaches recordings.
   */
  submit: (id: string, author: string, recording?: TestCaseRecording | null) => Promise<boolean>;
  /**
   * Authorized tester sign-off. Rejection needs a reason; the author cannot approve their own work.
   * Authorizing copies the recording into the test case (the live one if given, else the saved run
   * history), so a regression suite does not depend on the 25-run history.
   * A shared test case is decided by the server: the decision is sent and the result arrives from the workspace.
   */
  decide: (
    id: string,
    reviewer: string,
    decision: ReviewDecision,
    comment: string,
    recording?: TestCaseRecording | null
  ) => Promise<boolean>;
  reopen: (id: string) => Promise<void>;
  /**
   * Apply a pure edit (e.g. from src/blocks) to a draft the person may change, under the same rules as any other
   * edit. The edit returns the next test case, or `{ error }` to show on the card. True when it was saved.
   */
  applyEdit: (id: string, edit: (tc: TestCase) => TestCase | { error: string }) => Promise<boolean>;
  /** Forget everything in memory (the database is cleared separately). */
  reset: () => void;
}

const newestFirst = (list: TestCase[]) => [...list].sort((a, b) => b.generatedAt - a.generatedAt);
const untouched = (tc: TestCase) =>
  tc.status === 'draft' && !tc.workspaceId && !tc.authorChecked && !tc.restructured && tc.steps.every((s) => !s.edited && s.included);

/** Fields that tie a test case to its shared copy; kept when the steps are rebuilt. */
const sharedFields = (tc: TestCase): Partial<TestCase> =>
  tc.workspaceId
    ? { workspaceId: tc.workspaceId, authorId: tc.authorId, round: tc.round, remoteUpdatedAt: tc.remoteUpdatedAt, reviewer: tc.reviewer, reviewerId: tc.reviewerId, reviewComment: tc.reviewComment, submittedBy: tc.submittedBy, revision: tc.revision, publishedSnapshot: tc.publishedSnapshot }
    : {};

/**
 * For a shared test case: the open workspace if it is the test case's one, else a sentence saying what to do.
 * Null for a test case that lives on this computer only.
 */
function sharedContext(tc: TestCase): ShareTarget | string | null {
  if (!tc.workspaceId) return null;
  const target = shareTarget();
  if (!target || target.workspaceId !== tc.workspaceId) return 'Sign in and open the workspace this test case is shared in to change it.';
  return target;
}

async function recordingFor(tc: TestCase, given?: TestCaseRecording | null): Promise<TestCaseRecording | undefined> {
  if (given) return withCopied(given, tc.recording);
  if (tc.recording) return tc.recording;
  const run = await db.sessionRuns.get(tc.sessionId);
  return run ? snapshotRecording(run.session, run.actions, run.checkpoints) : undefined;
}

/** Drop test cases that were deleted or are no longer authorized from every automation and manual suite. */
const syncSuites = async (testCases: readonly TestCase[]) => {
  await useSuiteStore.getState().sync(testCases);
  await useManualStore.getState().sync(testCases);
};

export const useTestCaseStore = create<TestCaseState>((set, get) => {
  const find = (id: string) => get().testCases.find((t) => t.id === id);

  const commit = async (next: TestCase, markDirty = false) => {
    const saved = markDirty && next.workspaceId && next.status === 'draft' ? { ...next, dirtyLocal: true } : next;
    set((state) => ({
      testCases: newestFirst([...state.testCases.filter((t) => t.id !== saved.id), saved]),
      error: null,
    }));
    await db.testCases.put(saved);
  };
  /**
   * Authorized test cases point at the shared element library, with no step for the person: the library saves the
   * links, and the test cases shown here take them.
   */
  const linkElements = async (cases: readonly TestCase[]) => {
    const linked = new Map((await useElementStore.getState().link(cases)).map((tc) => [tc.id, tc]));
    if (linked.size) set((state) => ({ testCases: state.testCases.map((t) => linked.get(t.id) ?? t) }));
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
    const shared = sharedContext(tc);
    if (typeof shared === 'string') {
      fail(id, shared);
      return null;
    }
    if (shared && tc.authorId && tc.authorId !== shared.userId) {
      fail(id, `Only ${tc.submittedBy ?? 'its author'} can change this test case.`);
      return null;
    }
    return tc;
  };

  return {
    testCases: [],
    error: null,

    loadAll: async () => {
      set({ testCases: newestFirst(await db.testCases.toArray()), error: null });
      // Also links test cases authorized on the server or before the library existed.
      await linkElements(get().testCases);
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
      const tc = editable(id);
      if (!tc) return;
      await commit({ ...generateTestCase(session, actions, checkpoints), ...sharedFields(tc) }, true);
    },

    applyAgentRun: async (id, steps, meta) => {
      const tc = find(id);
      if (tc && tc.status === 'draft') await commit(enrichTestCase(tc, steps, meta), true);
    },

    addImported: async (cases) => {
      const plan = await db.transaction('rw', db.testCases, async () => {
        const saved = await db.testCases.bulkGet(cases.map((c) => c.id));
        const next = planSave(cases, saved.filter((c): c is TestCase => !!c));
        await db.testCases.bulkAdd(next.add);
        return next;
      });
      if (plan.add.length) {
        const added = new Set(plan.add.map((t) => t.id));
        set((state) => ({ testCases: newestFirst([...state.testCases.filter((t) => !added.has(t.id)), ...plan.add]), error: null }));
      }
      return plan;
    },

    remove: async (id) => {
      const tc = find(id);
      const shared = tc ? sharedContext(tc) : null;
      // Removing a shared test case removes it for the workspace; the server checks who may.
      if (tc && shared && typeof shared !== 'string') {
        await enqueueShared({ table: 'test_cases', key: id, workspaceId: tc.workspaceId, op: 'delete', payload: null });
      }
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
      if (tc) await commit({ ...tc, ...patch }, true);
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
      }, true);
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
      await commit({ ...tc, steps: renumber([...tc.steps, step]) }, true);
    },

    moveStep: async (id, stepId, toIndex) => {
      const tc = editable(id);
      // A step that is not here (a stray drop) changes nothing, so the draft is not marked as rearranged.
      if (tc?.steps.some((s) => s.id === stepId)) await commit({ ...tc, steps: moveStep(tc.steps, stepId, toIndex), restructured: true }, true);
    },

    duplicateStep: async (id, stepId) => {
      const tc = editable(id);
      if (tc) await commit({ ...tc, steps: duplicateStep(tc.steps, stepId, `tcs-copy-${crypto.randomUUID()}`), restructured: true }, true);
    },

    deleteStep: async (id, stepId) => {
      const tc = editable(id);
      const rows = tc ? rowsDependingOn(tc, [stepId]) : [];
      if (rows.length) {
        fail(id, `The data rows ${rows.join(', ')} use this step. Change or delete those rows first.`);
        return;
      }
      if (tc) await commit({ ...tc, steps: deleteStep(tc.steps, stepId), restructured: true }, true);
    },

    transferStep: async (fromId, stepId, toId, atIndex, mode, recording) => {
      // A move changes the source, so it has to be editable too; a copy only reads it.
      const source = mode === 'move' ? editable(fromId) : find(fromId);
      if (!source) return false;
      const target = editable(toId);
      if (!target) return fail(fromId, get().error?.message ?? 'That test case cannot be changed.');
      const [from, into] = await Promise.all([recordingFor(source, recording), recordingFor(target)]);
      const result = transferStep({ ...source, recording: from }, { ...target, recording: into }, stepId, atIndex, mode, crypto.randomUUID().slice(0, 8));
      if ('error' in result) return fail(fromId, result.error);
      // The target first: if the second write fails the step exists twice rather than not at all.
      await commit(result.target, true);
      if (mode === 'move') await commit({ ...source, steps: result.source.steps, restructured: true }, true);
      return true;
    },

    openPageBefore: async (id, stepId, route, recording) => {
      const tc = editable(id);
      if (!tc) return false;
      const own = await recordingFor(tc, recording);
      const next = own && addPageStep(tc, own, stepId, route, crypto.randomUUID().slice(0, 8));
      if (!next) return fail(id, 'That page could not be added to this test case.');
      await commit(next, true);
      return true;
    },

    acceptHeal: async (id, heal) => {
      const tc = find(id);
      if (!tc || tc.status !== 'approved') return fail(id, 'Only an authorized test case can take a healed locator.');
      const next = acceptHeal(tc, heal);
      if (next === tc) return fail(id, 'This step or its locator is no longer in the test case.');
      await commit(next);
      return true;
    },

    addDataRows: async (id, rows = [{ name: '', values: {} }]) => {
      const tc = editable(id);
      if (!tc) return;
      const current = tc.dataSets ?? [];
      if (current.length + rows.length > MAX_DATA_ROWS) {
        fail(id, `A test case can have at most ${MAX_DATA_ROWS} data rows.`);
        return;
      }
      const added = rows.map((r) => ({ ...newDataRow(`row-${crypto.randomUUID()}`, r.name), values: { ...r.values } }));
      await commit({ ...tc, dataSets: [...current, ...added] }, true);
    },

    updateDataRow: async (id, rowId, patch) => {
      const tc = editable(id);
      if (tc) await commit({ ...tc, dataSets: patchDataRow(tc.dataSets ?? [], rowId, patch) }, true);
    },

    removeDataRow: async (id, rowId) => {
      const tc = editable(id);
      if (tc) await commit({ ...tc, dataSets: (tc.dataSets ?? []).filter((r) => r.id !== rowId) }, true);
    },

    moveDataRow: async (id, rowId, delta) => {
      const tc = editable(id);
      if (tc) await commit({ ...tc, dataSets: moveDataRow(tc.dataSets ?? [], rowId, delta) }, true);
    },

    setChecked: async (id, who, value) => {
      const tc = find(id);
      if (!tc) return;
      if (who === 'author') {
        const draft = editable(id);
        if (draft) await commit({ ...draft, authorChecked: value }, true);
      } else if (tc.status === 'submitted') {
        await commit({ ...tc, reviewerChecked: value });
      }
    },

    shareDraft: async (id, recording) => {
      const target = shareTarget();
      if (!target) return fail(id, 'Sign in and open a workspace to share this draft.');
      const tc = editable(id);
      if (!tc) return false;
      const unshared = await shareBlocksFor(tc.steps.flatMap((s) => (s.included && s.blockId ? [s.blockId] : [])), target.workspaceId);
      if (unshared) return fail(id, unshared);
      const rec = await recordingFor(tc, recording);
      const wire = redactTestCaseForUpload(tc, rec);
      const wireRec = target.attachRecording && rec ? redactRecordingForUpload(rec) : null;
      try {
        const client = supabaseSyncClient();
        const json = wireRec ? JSON.stringify(wireRec) : null;
        let data: unknown;
        if (json && json.length > INLINE_RECORDING_LIMIT) {
          const path = recordingPath(target.workspaceId, wire.id, tc.publishedSnapshot ? String(Date.now()) : undefined);
          await client.upload(path, new Blob([json], { type: 'application/json' }), 'application/json');
          data = await client.rpc('share_test_case_draft', {
            p_workspace: target.workspaceId,
            p_case: wire,
            p_recording: null,
            p_recording_path: path,
            p_expected_revision: tc.revision ?? null,
          });
        } else {
          data = await client.rpc('share_test_case_draft', {
            p_workspace: target.workspaceId,
            p_case: wire,
            p_recording: wireRec,
            p_recording_path: null,
            p_expected_revision: tc.revision ?? null,
          });
        }
        const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
        // What is on screen now: the person may have typed while the upload ran.
        const latest = find(id) ?? tc;
        const base: TestCase = row
          ? mergeRemoteTestCase({ ...latest, dirtyLocal: false }, row)
          : { ...latest, workspaceId: target.workspaceId, authorId: target.userId, submittedBy: target.userName };
        await commit({
          ...base,
          // The server holds the redacted copy; this computer keeps what the person wrote.
          title: latest.title,
          objective: latest.objective,
          preconditions: latest.preconditions,
          steps: latest.steps,
          dataSets: latest.dataSets,
          authorChecked: latest.authorChecked,
          dirtyLocal: latest !== tc,
          ...(rec ? { recording: rec } : {}),
        });
        return true;
      } catch (err) {
        return fail(id, err instanceof Error ? err.message : 'Could not share this draft. Try again.');
      }
    },

    reloadShared: async (id) => {
      const tc = find(id);
      if (!tc?.workspaceId) return false;
      const shared = sharedContext(tc);
      if (typeof shared === 'string') return fail(id, shared);
      try {
        const rows = await supabaseSyncClient().changes('test_cases', tc.workspaceId, tc.remoteUpdatedAt ?? null, 1000);
        const row = rows.find((r) => r.id === id && !r.deleted_at);
        if (!row) return fail(id, 'The shared version could not be found. It may have been deleted.');
        // Without an author or revision the merge takes the server's text.
        await commit({ ...mergeRemoteTestCase({ ...tc, dirtyLocal: false, authorId: undefined, revision: undefined }, row), dirtyLocal: false });
        return true;
      } catch (err) {
        return fail(id, err instanceof Error ? err.message : 'Could not load the shared version. Try again.');
      }
    },

    submit: async (id, author, recording) => {
      const tc = editable(id);
      if (!tc) return false;
      const target = shareTarget();
      const name = target ? target.userName : author.trim();
      const blocker = name ? submitBlocker(tc) : 'Enter your name to submit.';
      if (blocker) return fail(id, blocker);
      if (target && (!tc.workspaceId || tc.workspaceId === target.workspaceId)) {
        const blockIds = tc.steps.flatMap((s) => (s.included && s.blockId ? [s.blockId] : []));
        const unshared = await shareBlocksFor(blockIds, target.workspaceId);
        if (unshared) return fail(id, unshared);
        const snapshot = await recordingFor(tc, recording);
        const next: TestCase = {
          ...tc,
          ...(snapshot ? { recording: snapshot } : {}),
          steps: renumber(activeSteps(tc.steps)),
          status: 'submitted',
          submittedBy: name,
          submittedAt: Date.now(),
          reviewer: undefined,
          reviewerId: undefined,
          decidedAt: undefined,
          reviewComment: undefined,
          reviewerChecked: false,
          approvals: [],
          workspaceId: target.workspaceId,
          authorId: target.userId,
          dirtyLocal: false,
          // The server starts a new round; knowing it keeps this computer's unredacted text.
          ...(tc.revision ? { round: (tc.round ?? 0) + 1 } : {}),
        };
        await commit(next);
        await enqueueShared({
          table: 'test_cases',
          key: id,
          op: 'submit',
          payload: {
            testCase: { ...redactTestCaseForUpload(next, snapshot), ...(tc.revision ? { expected_revision: tc.revision } : {}) },
            recording: target.attachRecording && snapshot ? redactRecordingForUpload(snapshot) : null,
            ...(tc.publishedSnapshot ? { recordingVersion: String(Date.now()) } : {}),
          },
        });
        // The Web Vitals measured while recording feed the team metrics (page paths and numbers only).
        const run = await db.sessionRuns.get(tc.sessionId);
        const vitals = vitalsForUpload(run?.stepVitals?.length ? run.stepVitals : run?.session.stepVitals);
        if (vitals.length) await enqueueShared({ table: 'test_cases', key: id, op: 'vitals', payload: { vitals } });
        return true;
      }
      await commit({
        ...tc,
        steps: renumber(activeSteps(tc.steps)),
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
      const shared = sharedContext(tc);
      if (typeof shared === 'string') return fail(id, shared.replace('change it', 'review it'));
      if (shared) {
        if (tc.pendingDecision) return false;
        if (!canReview(shared.role)) return fail(id, 'Only reviewers, admins and the owner can review test cases. Ask an admin to change your role.');
        if (decision === 'approved' && tc.authorId === shared.userId && !shared.allowSelfApproval) {
          return fail(id, 'You submitted this test case, so someone else must authorize it.');
        }
        if (decision === 'approved' && !tc.reviewerChecked) {
          return fail(id, 'Confirm you checked the expected results against the spec before authorizing.');
        }
        if (decision !== 'approved' && !comment.trim()) return fail(id, 'Say what needs fixing, so the author knows what to change.');
        await commit({ ...tc, pendingDecision: decision });
        await enqueueShared({ table: 'test_cases', key: id, workspaceId: tc.workspaceId, op: 'review', payload: { decision, comment: comment.trim() } });
        return true;
      }
      const name = reviewer.trim();
      if (!name) return fail(id, 'Enter the authorized tester name.');
      if (name.toLowerCase() === tc.submittedBy?.toLowerCase()) {
        return fail(id, 'The person who submitted this cannot authorize it.');
      }
      if (decision === 'approved' && !tc.reviewerChecked) {
        return fail(id, 'Confirm you checked the expected results against the spec before authorizing.');
      }
      if (decision !== 'approved' && !comment.trim()) return fail(id, 'Say what needs fixing when rejecting.');
      let snapshot = decision === 'approved' ? recording ?? undefined : undefined;
      if (decision === 'approved' && !snapshot) {
        const run = await db.sessionRuns.get(tc.sessionId);
        if (run) snapshot = snapshotRecording(run.session, run.actions, run.checkpoints);
      }
      if (snapshot) snapshot = withCopied(snapshot, tc.recording);
      const decided: TestCase = {
        ...tc,
        ...(snapshot ? { recording: snapshot } : {}),
        status: decision === 'sent_back' ? 'draft' : decision,
        reviewer: name,
        decidedAt: Date.now(),
        reviewComment: comment.trim() || undefined,
      };
      await commit(decided);
      if (decided.status === 'approved') await linkElements([decided]);
      await syncSuites(get().testCases);
      return true;
    },

    reopen: async (id) => {
      const tc = find(id);
      if (!tc || (tc.status !== 'rejected' && tc.status !== 'submitted')) return;
      const shared = sharedContext(tc);
      if (typeof shared === 'string') {
        fail(id, shared);
        return;
      }
      if (shared && tc.authorId && tc.authorId !== shared.userId && shared.role !== 'owner' && shared.role !== 'admin') {
        fail(id, 'Only the person who submitted this test case can withdraw it.');
        return;
      }
      await commit({ ...tc, status: 'draft', authorChecked: false, reviewerChecked: false, pendingDecision: undefined });
      // Taking it out of review is a server change; a rejected one simply becomes editable again here.
      if (shared && tc.status === 'submitted') {
        await enqueueShared({ table: 'test_cases', key: id, workspaceId: tc.workspaceId, op: 'withdraw', payload: null });
      }
    },

    applyEdit: async (id, edit) => {
      const tc = editable(id);
      if (!tc) return false;
      const next = edit(tc);
      if ('error' in next) return fail(id, next.error);
      await commit(next, true);
      return true;
    },

    reset: () => {
      set({ testCases: [], error: null });
      useSuiteStore.getState().reset();
      useManualStore.getState().reset();
      useElementStore.getState().reset();
    },
  };
});

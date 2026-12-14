import { useEffect, useRef, useState } from 'react';
import { useServices } from '../../application/services';
import { isRevisionConflict, toDraft, type DraftContent, type ReviewDecision, type SharedTestCaseStep } from '../../domain/testCase';
import type { TestCaseStep } from '../../shared-kernel/testCases';
import { message, useLoad } from '../../shared/useLoad';

export type SaveState = 'idle' | 'saving' | 'saved' | 'failed' | 'conflict';

/** One shared test case and the changes being made to it: load, edit, save, submit, new revision and review. */
export function useTestCaseDraft(workspaceId: string, id: string) {
  const { testCases } = useServices();
  const tc = useLoad(async () => ({ found: await testCases.get(workspaceId, id) }), [workspaceId, id]);
  const [draft, setDraft] = useState<DraftContent | null>(null);
  const [revision, setRevision] = useState<number>(1);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const edits = useRef(0);

  const loaded = tc.data?.found ?? null;

  useEffect(() => {
    if (!loaded) return;
    if (dirty || saveState === 'conflict') return;
    setDraft(toDraft(loaded));
    setRevision(loaded.revision ?? 1);
    // Only a fresh load replaces the draft: clearing `dirty` must not bring back the text from before a save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  const markDirty = () => {
    edits.current += 1;
    setDirty(true);
    if (saveState === 'saved' || saveState === 'failed') setSaveState('idle');
  };

  const change = (patch: Partial<DraftContent>) => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
    markDirty();
  };

  const changeSteps = (fn: (steps: TestCaseStep[]) => TestCaseStep[]) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return { ...prev, steps: fn(prev.steps as TestCaseStep[]) as SharedTestCaseStep[] };
    });
    markDirty();
  };

  const changeStep = (stepId: string, patch: Partial<SharedTestCaseStep>) => {
    changeSteps((steps) => steps.map((s) => (s.id === stepId ? { ...s, ...patch, edited: true } : s)));
  };

  const fail = (err: unknown) => {
    setSaveError(message(err));
    setSaveState('failed');
  };

  /** The new revision, or null when the draft was not saved. */
  const save = async (): Promise<number | null> => {
    if (!draft) return null;
    const editsAtSave = edits.current;
    setSaveState('saving');
    setSaveError(null);
    try {
      const updated = await testCases.saveDraft(workspaceId, id, draft, revision);
      const next = updated.revision ?? revision + 1;
      setRevision(next);
      // Typing during the save leaves those edits on screen and unsaved.
      const clean = edits.current === editsAtSave;
      setDirty(!clean);
      setSaveState(clean ? 'saved' : 'idle');
      tc.setData({ found: updated });
      return next;
    } catch (err) {
      const msg = message(err);
      setSaveError(msg);
      setSaveState(isRevisionConflict(msg) ? 'conflict' : 'failed');
      return null;
    }
  };

  const submitForReview = async () => {
    let at = revision;
    if (dirty) {
      const saved = await save();
      if (saved === null) return;
      at = saved;
    }
    setSaveState('saving');
    setSaveError(null);
    try {
      await testCases.submit(workspaceId, id, at);
      setDirty(false);
      setSaveState('idle');
      await tc.reload();
    } catch (err) {
      fail(err);
    }
  };

  const startRevision = async () => {
    setSaveError(null);
    try {
      await testCases.startRevision(workspaceId, id);
      setDirty(false);
      setSaveState('idle');
      await tc.reload();
    } catch (err) {
      fail(err);
    }
  };

  const review = async (decision: ReviewDecision, comment: string | null) => {
    await testCases.review(workspaceId, id, decision, comment, revision);
    await tc.reload();
  };

  /** Drops the unsaved edits and takes what is in the workspace now. */
  const reloadLatest = async () => {
    setDirty(false);
    setSaveState('idle');
    setSaveError(null);
    await tc.reload();
  };

  return {
    loading: !tc.data, loadError: tc.error, loaded, draft, dirty, saveState, saveError,
    change, changeSteps, changeStep, save, submitForReview, startRevision, review, reloadLatest,
  };
}

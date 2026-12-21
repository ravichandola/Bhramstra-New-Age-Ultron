import type { SavedRequestContent } from '@bhramastra/api-contracts';
import { useCallback, useRef, useState } from 'react';
import { useServices } from '../../application/services';
import type { OpenedRequest } from '../../domain/savedRequests';
import { DISCARD, useLeaveGuard } from '../../shared/leaveGuard';
import { useFeedback } from '../../shared/feedback';
import { message, useLoad } from '../../shared/useLoad';
import { contentToDraft, draftToContent, isDirty } from './draftContent';
import { EMPTY_DRAFT, type Draft } from './draftRequest';

export interface SaveTarget {
  name: string;
  /** An existing folder, or null to make a collection called `collectionName` first. */
  folderId: string | null;
  collectionName?: string;
}

const isMissingRequestError = (error: unknown): boolean => {
  if (error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === 'P0002') return true;
  return /saved request no longer exists/i.test(message(error));
};

/** The request being edited: the draft on the page, the saved request it came from, and everything that changes them. */
export function useRequestDocument(workspaceId: string) {
  const { savedRequests } = useServices();
  const { confirm, toast } = useFeedback();
  const tree = useLoad(() => savedRequests.tree(workspaceId), [savedRequests, workspaceId]);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [opened, setOpened] = useState<OpenedRequest | null>(null);
  const [saving, setSaving] = useState(false);
  /** The version someone else saved first, when a save found one. */
  const [conflict, setConflict] = useState<OpenedRequest | null>(null);
  const working = useRef(false);
  /** Changes whenever the page switches to another request, so an answer for the old one can be told apart and dropped. */
  const generation = useRef(0);

  // A request this Console cannot read opens empty and read-only, so nothing is saved over it by mistake.
  const unreadable = opened !== null && opened.content === null;
  const dirty = !unreadable && isDirty(draft, opened?.content ?? null);
  useLeaveGuard(dirty);

  const load = useCallback((request: OpenedRequest | null) => {
    generation.current += 1;
    setOpened(request);
    setDraft(request?.content ? contentToDraft(request.content) : EMPTY_DRAFT);
    setConflict(null);
  }, []);

  const discardOk = useCallback(async () => !dirty || confirm(DISCARD), [dirty, confirm]);

  async function openRequest(id: string, revision?: number) {
    if (!(await discardOk())) return;
    const mine = ++generation.current;
    try {
      const request = await savedRequests.open(workspaceId, id, revision);
      if (generation.current === mine) load(request);
    } catch (error) {
      if (generation.current !== mine) return;
      toast(message(error), 'error');
      void tree.reload();
    }
  }

  async function newRequest() {
    if (await discardOk()) load(null);
  }

  /** Opens an in-memory draft (such as a recent run snapshot), detaching any saved request. */
  async function openDraft(next: Draft) {
    if (!(await discardOk())) return;
    generation.current += 1;
    setOpened(null);
    setDraft(next);
    setConflict(null);
  }

  /** Runs one save at a time; a second click while one is running does nothing. */
  async function guarded(work: () => Promise<void>, onMissing?: () => void) {
    if (working.current) return;
    working.current = true;
    setSaving(true);
    try {
      await work();
    } catch (error) {
      if (onMissing && isMissingRequestError(error)) {
        onMissing();
      } else {
        toast(message(error), 'error');
      }
      void tree.reload();
    } finally {
      working.current = false;
      setSaving(false);
    }
  }

  const contentOrToast = (): SavedRequestContent | null => {
    const result = draftToContent(draft);
    if ('error' in result) {
      toast(result.error, 'error');
      return null;
    }
    return result.content;
  };

  /** Saves the open request as its next revision. */
  async function save() {
    if (!opened || unreadable) return;
    const content = contentOrToast();
    if (!content) return;
    const at = generation.current;
    await guarded(async () => {
      const outcome = await savedRequests.save(workspaceId, opened.id, content, opened.headRevision);
      // The person moved to another request while this saved: it is saved, but it is not the open one any more.
      if (generation.current !== at) {
        toast(outcome.status === 'conflict' ? 'Not saved: someone saved a newer version first.' : 'Saved', outcome.status === 'conflict' ? 'error' : undefined);
        return void tree.reload();
      }
      if (outcome.status === 'conflict') return setConflict(outcome.head);
      setOpened(outcome.request);
      setConflict(null);
      toast(outcome.status === 'unchanged' ? 'No changes to save' : 'Saved');
      void tree.reload();
    }, () => {
      if (generation.current !== at) return;
      detach();
      toast('This request was deleted by someone else. Your draft is still open, unsaved — save it to keep a copy.', 'error');
    });
  }

  /** After a conflict: take the version someone else saved, and drop the draft. */
  function loadTheirs() {
    if (conflict) load(conflict);
  }

  /** After a conflict: save the draft as the revision after theirs. A newer save in the meantime is a new conflict. */
  async function keepMine() {
    if (!opened || !conflict) return;
    const content = contentOrToast();
    if (!content) return;
    const theirs = conflict;
    const at = generation.current;
    await guarded(async () => {
      const outcome = await savedRequests.save(workspaceId, opened.id, content, theirs.headRevision);
      if (generation.current !== at) return void tree.reload();
      if (outcome.status === 'conflict') return setConflict(outcome.head);
      setOpened({ ...outcome.request, name: theirs.name, folderId: theirs.folderId });
      setConflict(null);
      toast('Saved over their version. Theirs stays in the history.');
      void tree.reload();
    }, () => {
      if (generation.current !== at) return;
      detach();
      toast('This request was deleted by someone else. Your draft is still open, unsaved — save it to keep a copy.', 'error');
    });
  }

  /** Saves the draft as a new request: the first save, or Save as. Resolves true when it was saved. */
  async function saveAs(target: SaveTarget): Promise<boolean> {
    const content = contentOrToast();
    if (!content) return false;
    let saved = false;
    await guarded(async () => {
      const folderId = target.folderId ?? (await savedRequests.createFolder(workspaceId, null, target.collectionName ?? 'My requests')).id;
      const created = await savedRequests.create(workspaceId, folderId, target.name, content);
      // Keep the draft as typed, like Save does: the saved copy has credential variables emptied, the page still needs them to Send.
      generation.current += 1;
      setOpened(created);
      setConflict(null);
      toast('Saved');
      saved = true;
      void tree.reload();
    });
    return saved;
  }

  /**
   * Loads an older revision into the editor as unsaved changes. Nothing is saved until the person saves,
   * and then it becomes the newest revision: history is never rewritten.
   * Resolves true when it was loaded.
   */
  async function restore(revision: number): Promise<boolean> {
    if (!opened) return false;
    if (unreadable) {
      toast('This request was saved by a newer Console and cannot be edited here.', 'error');
      return false;
    }
    if (!(await discardOk())) return false;
    const at = generation.current;
    try {
      const old = await savedRequests.open(workspaceId, opened.id, revision);
      if (generation.current !== at) return false;
      if (!old.content) {
        toast('This revision was saved by a newer Console and cannot be opened here.', 'error');
        return false;
      }
      setDraft(contentToDraft(old.content));
      setConflict(null);
      toast(`Revision ${revision} loaded. Save to make it the newest.`);
      return true;
    } catch (error) {
      if (generation.current !== at) return false;
      toast(message(error), 'error');
      return false;
    }
  }

  /** Forget the open request after it was deleted elsewhere: the draft stays, unsaved. */
  const detach = useCallback(() => {
    generation.current += 1;
    setOpened(null);
    setConflict(null);
  }, []);

  /** The open request was renamed or moved: keep what the page shows in step. */
  const patchOpened = useCallback((patch: Partial<Pick<OpenedRequest, 'name' | 'folderId'>>) => {
    setOpened((current) => (current ? { ...current, ...patch } : current));
  }, []);

  return { tree, draft, setDraft, opened, unreadable, dirty, saving, conflict, openRequest, openDraft, newRequest, save, saveAs, restore, loadTheirs, keepMine, detach, patchOpened };
}

export type RequestDocument = ReturnType<typeof useRequestDocument>;

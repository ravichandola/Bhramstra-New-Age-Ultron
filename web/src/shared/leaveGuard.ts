import { useEffect } from 'react';

/**
 * Unsaved edits on the open page. The address bar is the router, so `useRoute` and the workspace picker ask
 * `isDirty()` before they leave, and closing the tab asks the browser. One page at a time can have edits.
 */
let dirty = false;

export const isDirty = (): boolean => dirty;
export const clearDirty = (): void => {
  dirty = false;
};

/** Call from a page with a form: while `isDirty` is true, leaving it (or closing the tab) is asked about first. */
export function useLeaveGuard(isDirtyNow: boolean): void {
  useEffect(() => {
    dirty = isDirtyNow;
    if (!isDirtyNow) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Older browsers need a return value; the text is never shown.
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      dirty = false;
    };
  }, [isDirtyNow]);
}

export const DISCARD = {
  title: 'Discard unsaved changes?',
  text: 'Your changes on this page are not saved yet.',
  confirm: 'Discard',
  kind: 'danger',
} as const;

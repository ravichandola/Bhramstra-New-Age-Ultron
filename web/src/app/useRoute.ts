import { useCallback, useEffect, useRef, useState } from 'react';
import type { PageId } from '../application/screen';
import { useFeedback } from '../shared/feedback';
import { clearDirty, DISCARD, isDirty } from '../shared/leaveGuard';
import { PAGES } from './pages';
import { caseFromHash, casesFromHash, focusFromHash, pageFromHash, runFromHash } from './routes';

const read = () => ({ page: pageFromHash(PAGES), openCase: caseFromHash(), openCases: casesFromHash(), openRun: runFromHash(), focus: focusFromHash() });

export function useRoute() {
  const [route, setRoute] = useState(read);
  const { confirm } = useFeedback();
  const settled = useRef(window.location.hash);
  const reverting = useRef(false);

  useEffect(() => {
    const onHash = () => {
      if (reverting.current) {
        reverting.current = false;
        return;
      }
      const next = window.location.hash;
      if (isDirty()) {
        // Put the address back and ask; only a yes moves on, so Cancel keeps the edits.
        reverting.current = true;
        window.location.hash = settled.current;
        void confirm(DISCARD).then((yes) => {
          if (!yes) return;
          clearDirty();
          window.location.hash = next;
        });
        return;
      }
      settled.current = next;
      setRoute(read());
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [confirm]);

  const go = useCallback((page: PageId) => {
    window.location.hash = `/${page}`;
    // With unsaved edits the hash handler asks first and moves on only after a yes.
    if (!isDirty()) setRoute({ page, openCase: null, openCases: page === 'cases' ? {} : null, openRun: null, focus: false });
  }, []);

  return { ...route, go };
}

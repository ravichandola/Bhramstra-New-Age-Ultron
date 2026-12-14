import { useCallback, useEffect, useState } from 'react';
import type { PageId } from '../application/screen';
import { PAGES } from './pages';
import { caseFromHash, casesFromHash, pageFromHash } from './routes';

const read = () => ({ page: pageFromHash(PAGES), openCase: caseFromHash(), openCases: casesFromHash() });

export function useRoute() {
  const [route, setRoute] = useState(read);

  useEffect(() => {
    const onHash = () => setRoute(read());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const go = useCallback((page: PageId) => {
    window.location.hash = `/${page}`;
    setRoute({ page, openCase: null, openCases: page === 'cases' ? {} : null });
  }, []);

  return { ...route, go };
}

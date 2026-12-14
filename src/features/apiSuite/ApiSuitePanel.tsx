import { Badge, EmptyState } from '@bhramastra/ui';
import { Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { HttpClient } from '../../apiRun/http';
import { useApiSuiteStore } from '../../store/useApiSuiteStore';
import { useSessionStore } from '../../store/useSessionStore';
import { listCard } from '../repository/ui';
import { countVerdicts } from './report';
import { SuiteDetail } from './SuiteDetail';

/** Automated API suites: one per imported file. */
export function ApiSuitePanel({ initialId = null, http }: { initialId?: string | null; http?: HttpClient }) {
  const suites = useApiSuiteStore((s) => s.suites);
  const lastRuns = useApiSuiteStore((s) => s.lastRuns);
  const load = useApiSuiteStore((s) => s.load);
  const setActiveTab = useSessionStore((s) => s.setActiveTab);
  const [openId, setOpenId] = useState(initialId);
  useEffect(() => {
    void load();
  }, [load]);

  const open = suites.find((s) => s.id === openId);
  if (open) return <SuiteDetail suite={open} http={http} onBack={() => setOpenId(null)} />;
  if (!suites.length) {
    return <EmptyState icon={Zap} testId="api-suites-empty" title="No API suites yet" hint="Import a Postman, Swagger or OpenAPI file and its suite appears here." action={{ label: 'Go to Review', onClick: () => setActiveTab('review') }} />;
  }
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {suites.map((suite) => {
        const run = lastRuns[suite.id];
        const counts = run && countVerdicts(run);
        return (
          <li key={suite.id}>
            <button type="button" data-testid="api-suite-row" className={`${listCard} flex w-full items-center gap-2 p-3 text-left`} onClick={() => setOpenId(suite.id)}>
              <span className="min-w-0 flex-1 text-[13px] font-semibold text-text [overflow-wrap:anywhere]">
                {suite.name}
                <span className="block text-[11.5px] font-normal text-muted">
                  {suite.items.length} cases{counts ? ` · ${counts.passed} passed, ${counts.failed} failed` : ' · not run yet'}
                </span>
              </span>
              {counts && <Badge size="small" tone={counts.failed ? 'danger' : counts.review ? 'warning' : 'success'}>{counts.failed ? 'Failing' : counts.review ? 'Review' : 'Green'}</Badge>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

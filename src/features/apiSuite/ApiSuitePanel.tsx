import { Badge, Button, EmptyState } from '@bhramastra/ui';
import { Download, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { HttpClient } from '../../apiRun/http';
import { teamSuites } from '../../backend/apiSuiteSync';
import { useSyncStore } from '../../store/useSyncStore';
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

  const target = useSyncStore((s) => s.target);
  const save = useApiSuiteStore((s) => s.save);
  const [note, setNote] = useState('');
  const fetchTeam = async () => {
    try {
      // A suite already here keeps its own setup.
      const fresh = (await teamSuites()).filter((s) => !suites.some((mine) => mine.id === s.id));
      for (const suite of fresh) await save(suite);
      setNote(fresh.length ? `${fresh.length} added from ${target!.workspaceName}.` : 'Nothing new from the team.');
    } catch {
      setNote('The team suites could not be read.');
    }
  };
  const teamButton = target && (
    <div className="flex items-center gap-2">
      <Button size="small" data-testid="api-team-fetch" onClick={() => void fetchTeam()}><Download size={13} aria-hidden="true" /> Get team suites</Button>
      {note && <span role="status" className="text-[12px] text-muted">{note}</span>}
    </div>
  );

  const open = suites.find((s) => s.id === openId);
  if (open) return <SuiteDetail suite={open} http={http} onBack={() => setOpenId(null)} />;
  if (!suites.length) {
    return (
      <div className="flex flex-col gap-2">
        <EmptyState icon={Zap} testId="api-suites-empty" title="No API suites yet" hint="Import a Postman, Swagger or OpenAPI file and its suite appears here." action={{ label: 'Go to Review', onClick: () => setActiveTab('review') }} />
        {teamButton}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
    {teamButton}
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
    </div>
  );
}

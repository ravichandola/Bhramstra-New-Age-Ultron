import { Button } from '@bhramastra/ui';
import { ArrowLeft, Play, Square, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { baseUrlProblem, isWrite } from '../../apiRun/runner';
import type { HttpClient } from '../../apiRun/http';
import type { ApiSuite } from '../../apiRun/types';
import { confirmAction, confirmAndDelete } from '../../shared/confirm';
import { useApiSuiteStore } from '../../store/useApiSuiteStore';
import { listCard, progressBar } from '../repository/ui';
import { RulesEditor } from './RulesEditor';
import { RunResults } from './RunResults';
import { ShareActions } from './ShareActions';
import { TestDataEditor } from './TestDataEditor';
import { sessionSecrets, type SecretStore } from './secretStore';
import { SuiteSetup } from './SuiteSetup';
import { useApiRun } from './useApiRun';

export function SuiteDetail({ suite, onBack, http, secretStore = sessionSecrets }: {
  suite: ApiSuite;
  onBack(): void;
  http?: HttpClient;
  secretStore?: SecretStore;
}) {
  const save = useApiSuiteStore((s) => s.save);
  const remove = useApiSuiteStore((s) => s.remove);
  const lastRun = useApiSuiteStore((s) => s.lastRuns[suite.id]);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [writes, setWrites] = useState(false);
  const { run, stop, progress, error } = useApiRun(http, secretStore);
  const writeCount = suite.items.filter((i) => isWrite(i.method)).length;
  const urlProblem = baseUrlProblem(suite.baseUrl);

  useEffect(() => {
    void secretStore.read(suite.id).then(setSecrets);
  }, [suite.id, secretStore]);

  const keepSecrets = (next: Record<string, string>) => {
    setSecrets(next);
    void secretStore.write(suite.id, next);
  };

  const start = async () => {
    if (writes && writeCount) {
      const ok = await confirmAction({
        title: 'Run cases that change data?',
        description: `${writeCount} cases send POST, PUT, PATCH or DELETE to ${suite.baseUrl}. Use a test environment.`,
        confirmLabel: 'Run them',
        tone: 'warning',
      });
      if (!ok) return;
    }
    await run(suite, secrets, writes);
  };

  return (
    <div className="flex flex-col gap-3" data-testid="api-suite">
      <div className="flex items-center justify-between gap-2">
        <Button size="small" disabled={!!progress} onClick={onBack}><ArrowLeft size={14} aria-hidden="true" /> Suites</Button>
        <Button size="small" disabled={!!progress} aria-label={`Delete suite ${suite.name}`} onClick={() => void confirmAndDelete({ title: 'Delete this API suite?', description: 'The suite and its run history are removed. The test cases are kept.', details: [suite.name], confirmLabel: 'Delete suite' }, async () => { await remove(suite.id); onBack(); }, 'Suite deleted')}>
          <Trash2 size={14} aria-hidden="true" />
        </Button>
      </div>
      <h2 className="m-0 text-[15px] font-bold text-text [overflow-wrap:anywhere]">{suite.name} · {suite.items.length} cases</h2>

      <details className={`${listCard} p-3`} open={!lastRun}>
        <summary className="cursor-pointer text-[12.5px] font-semibold text-text">Setup</summary>
        <div className="mt-2"><SuiteSetup suite={suite} secrets={secrets} onSuite={(next) => void save(next)} onSecrets={keepSecrets} /></div>
      </details>

      <TestDataEditor suite={suite} onSuite={(next) => void save(next)} />
      <RulesEditor suite={suite} onSuite={(next) => void save(next)} />
      <ShareActions suite={suite} />

      {writeCount > 0 && (
        <label className="flex cursor-pointer items-start gap-2.5 text-[12.5px] leading-snug text-text">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" data-testid="api-allow-writes" checked={writes} onChange={(e) => setWrites(e.target.checked)} />
          Also run the {writeCount} cases that create, change or delete data.
        </label>
      )}

      {progress ? (
        <div className="flex items-center gap-2" role="status">
          <progress className={progressBar} value={progress.done} max={progress.total} />
          <span className="text-[12px] text-muted">{progress.done} of {progress.total}</span>
          <Button size="small" onClick={stop}><Square size={13} aria-hidden="true" /> Stop</Button>
        </div>
      ) : (
        <Button variant="primary" block data-testid="api-run" disabled={!!urlProblem} onClick={() => void start()}>
          <Play size={15} aria-hidden="true" /> Run suite
        </Button>
      )}
      {(error || urlProblem) && <p role="alert" data-testid="api-run-error" className="m-0 text-[12.5px] text-danger">{error || urlProblem}</p>}
      {lastRun && !progress && <RunResults run={lastRun} suite={suite} onSuite={(next) => void save(next)} />}
    </div>
  );
}

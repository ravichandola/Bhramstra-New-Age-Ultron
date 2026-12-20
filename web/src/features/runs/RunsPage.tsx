import { useMemo, useState } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { PageHead, Tabs } from '../../shared/layout';
import { useLoad } from '../../shared/useLoad';
import { RunHistory } from './RunHistory';
import { RunSuites } from './RunSuites';

const TABS = [
  { id: 'run', label: 'Run tests' },
  { id: 'history', label: 'History' },
] as const;
type Tab = (typeof TABS)[number]['id'];

/** Run the team's automation suites, and see every run that was shared. */
export function RunsPage({ workspace }: ScreenProps) {
  const { reports, members } = useServices();
  const runs = useLoad(() => reports.runs(workspace.id, 100), [workspace.id]);
  const team = useLoad(() => members.list(workspace.id), [workspace.id]);
  const names = useMemo(() => new Map((team.data ?? []).map((p) => [p.userId, p.name])), [team.data]);
  const [tab, setTab] = useState<Tab>('run');

  return (
    <>
      <PageHead title="Test runs" lead="Run an automation suite on your computer, and see every run of the team." />
      <Tabs name="runs" label="Test runs" tabs={TABS} current={tab} onPick={setTab} />
      {/* Both stay mounted: a run asked for keeps being followed while the history is open. */}
      <div role="tabpanel" id="runs-panel-run" aria-labelledby="runs-tab-run" className="flex flex-col gap-6" hidden={tab !== 'run'}>
        <RunSuites workspaceId={workspace.id} onRunEnded={runs.reload} />
      </div>
      <div role="tabpanel" id="runs-panel-history" aria-labelledby="runs-tab-history" className="flex flex-col gap-4" hidden={tab !== 'history'}>
        <RunHistory runs={runs.data} names={names} error={runs.error} onRetry={() => void runs.reload()} />
      </div>
    </>
  );
}

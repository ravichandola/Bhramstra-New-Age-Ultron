import { Button, Card, Note, Pill } from '@bhramastra/ui';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { passRate, type SharedApiSuite } from '../../domain/apiSuites';
import { when } from '../../domain/time';
import { isAdmin } from '../../domain/workspace';
import { useFeedback } from '../../shared/feedback';
import { H2, PageHead } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';
import { secretEnv, secretKeys, workflowYaml } from '../../shared-kernel/features';

const fileName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'suite';

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** One bar per run, oldest on the left; the height is the share that passed. */
function Trend({ entry }: { entry: SharedApiSuite }) {
  const runs = [...entry.runs].reverse();
  return (
    <div className="flex h-10 items-end gap-1" role="img" aria-label={`Pass rate of the last ${runs.length} runs: ${runs.map((r) => `${passRate(r) ?? 0}%`).join(', ')}`}>
      {runs.map((r) => (
        <span key={r.id} title={`${when(r.at)}: ${r.passed} passed, ${r.failed} failed`} className={`w-2.5 rounded-sm ${r.failed ? 'bg-danger' : 'bg-success'}`} style={{ height: `${Math.max(10, passRate(r) ?? 0)}%` }} />
      ))}
    </div>
  );
}

function SuiteCard({ entry, onRemove }: { entry: SharedApiSuite; onRemove?: () => void }) {
  const last = entry.runs[0];
  const secrets = secretKeys(entry.suite);
  const base = fileName(entry.name);
  return (
    <Card as="section" aria-label={entry.name} data-testid="api-suite">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className={H2}>{entry.name}</h2>
          <p className="m-0 mt-1 text-[12.5px] text-muted">{entry.suite.items.length} cases · shared by {entry.updatedBy} · {when(entry.updatedAt)}</p>
        </div>
        {entry.runs.length > 0 && <Trend entry={entry} />}
      </div>
      {!last && <p className="m-0 mt-3 text-[13px] text-muted">No run yet. Runs of this suite appear here.</p>}
      {last && (
        <>
          <p className="m-0 mt-3 flex flex-wrap items-center gap-2 text-[13px]">
            <Pill>{last.passed} passed</Pill><Pill>{last.failed} failed</Pill><Pill>{last.review} to review</Pill><Pill>{last.skipped} skipped</Pill>
            <span className="text-muted">{when(last.at)} by {last.by}</span>
          </p>
          {last.failures.length > 0 && (
            <ul className="m-0 mt-2 pl-4 text-[12.5px] text-danger">
              {last.failures.slice(0, 10).map((title, i) => <li key={i}>{title}</li>)}
              {last.failures.length > 10 && <li>and {last.failures.length - 10} more</li>}
            </ul>
          )}
        </>
      )}
      <details className="mt-3 text-[13px]">
        <summary className="cursor-pointer font-semibold text-accent-text">Run it in CI</summary>
        <p className="m-0 my-2 text-muted">
          Put both files in your repository (the suite in a <code>bhramastra/</code> folder, the workflow in <code>.github/workflows/</code>).
          {secrets.length > 0 && <> Add these repository secrets: {secrets.map(secretEnv).join(', ')}.</>}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => download(`${base}.suite.json`, JSON.stringify(entry.suite, null, 2))}>Download suite</Button>
          <Button onClick={() => download(`${base}.yml`, workflowYaml(entry.suite, `${base}.suite.json`))}>Download workflow</Button>
        </div>
      </details>
      {onRemove && <div className="mt-3"><Button variant="danger" onClick={onRemove}>Remove from workspace</Button></div>}
    </Card>
  );
}

/** API suites the team shared from the extension, with their runs. Suites are run by the extension or CI. */
export function ApiSuitesPage({ workspace }: ScreenProps) {
  const { apiSuites } = useServices();
  const { confirm, toast } = useFeedback();
  const list = useLoad(() => apiSuites.list(workspace.id), [workspace.id]);

  const remove = async (entry: SharedApiSuite) => {
    if (!(await confirm({ title: `Remove ${entry.name}?`, text: 'The shared suite and its run history are deleted. Copies on people’s computers stay.', confirm: 'Yes, remove', kind: 'danger' }))) return;
    try {
      await apiSuites.remove(workspace.id, entry.id);
      await list.reload();
    } catch (err) {
      toast(message(err), 'error');
    }
  };

  return (
    <>
      <PageHead title="API suites" lead={`Automated API suites shared with ${workspace.name}.`} />
      {list.error && <Note tone="error" live="assertive">{list.error}</Note>}
      {!list.error && !list.data && <p className="m-0 text-muted">Loading suites…</p>}
      {list.data?.length === 0 && (
        <Card as="section"><Note>No shared suites yet. In the extension, open Repository → API suites, open a suite and share it with the team.</Note></Card>
      )}
      {list.data?.map((entry) => <SuiteCard key={entry.id} entry={entry} {...(isAdmin(workspace.role) ? { onRemove: () => void remove(entry) } : {})} />)}
    </>
  );
}

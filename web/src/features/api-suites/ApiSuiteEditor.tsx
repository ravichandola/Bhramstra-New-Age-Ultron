import type { SuiteDefinition, SuiteStep } from '@bhramastra/api-contracts';
import { Button, Note, Pill, Select } from '@bhramastra/ui';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { ApiSuiteRepository } from '../../application/ports';
import { useServices } from '../../application/services';
import {
  approvalBanner, canApproveSuite, flaggedStepIds, moveStep, newStepId, type ApiSuiteRevision, type OpenedApiSuite,
} from '../../domain/apiSuites';
import type { SavedTree } from '../../domain/savedRequests';
import { buildTree, folderOptions } from '../../domain/savedRequests';
import type { WorkspaceRole } from '../../domain/workspace';
import { useFeedback } from '../../shared/feedback';
import { H3, LoadError, Loading } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';
import { ApiRunsPanel } from './ApiRunsPanel';
import { DataFileSection } from './DataFileSection';

const EMPTY: SuiteDefinition = { format: 1, steps: [], data: null };

/** One suite: its steps in order, its data file, the revision it is on, and the approval. */
export function ApiSuiteEditor({ workspaceId, role, suite: initial, tree, onChanged }: {
  workspaceId: string;
  role: WorkspaceRole;
  suite: OpenedApiSuite;
  tree: SavedTree;
  onChanged: () => void;
}) {
  const repository = useServices().apiSuites as ApiSuiteRepository;
  const { toast } = useFeedback();
  const [suite, setSuite] = useState(initial);
  const [draft, setDraft] = useState<SuiteDefinition>(initial.definition ?? EMPTY);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const revisions = useLoad<ApiSuiteRevision[]>(() => repository.revisions(workspaceId, suite.id), [workspaceId, suite.id, suite.headRevision, suite.approvedRevision]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(suite.definition ?? EMPTY);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const requests = useMemo(() => new Map(tree.requests.map((r) => [r.id, r])), [tree]);
  const paths = useMemo(() => new Map(folderOptions(tree).map((f) => [f.id, f.path])), [tree]);
  const flagged = flaggedStepIds(suite);
  const banner = approvalBanner(suite);
  const readOnlyOld = suite.revision !== suite.headRevision;

  const patchStep = (id: string, patch: Partial<SuiteStep>) =>
    setDraft((d) => ({ ...d, steps: d.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));

  const addStep = () => {
    const request = requests.get(pick);
    if (!request) return;
    setDraft((d) => ({ ...d, steps: [...d.steps, { id: newStepId(d.steps.map((s) => s.id)), requestId: request.id, requestRevision: request.revision, onFail: 'stop' }] }));
    setPick('');
  };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setNote(null);
    try {
      await work();
    } catch (err) {
      setNote(message(err));
    } finally {
      setBusy(false);
    }
  };

  const save = () => run(async () => {
    const outcome = await repository.save(workspaceId, suite.id, draft, suite.headRevision);
    if (outcome.status === 'conflict') {
      setNote(`Someone saved revision ${outcome.head.revision} first. Your changes are still here; open the latest revision to compare.`);
      setSuite((s) => ({ ...s, headRevision: outcome.head.headRevision, approvedRevision: outcome.head.approvedRevision }));
      return;
    }
    setSuite(outcome.suite);
    setDraft(outcome.suite.definition ?? EMPTY);
    toast(outcome.status === 'saved' ? `Saved as revision ${outcome.suite.revision}.` : 'Nothing changed.');
    onChanged();
  });

  const approve = () => run(async () => {
    const next = await repository.approve(workspaceId, suite.id, suite.revision);
    setSuite(next);
    toast(`Revision ${next.revision} approved.`);
    onChanged();
  });

  const open = (revision: number) => run(async () => {
    const next = await repository.open(workspaceId, suite.id, revision);
    setSuite(next);
    setDraft(next.definition ?? EMPTY);
  });

  return (
    <div className="flex flex-col gap-5">
      {banner && <Note tone="info" icon role="status">{banner}</Note>}
      {readOnlyOld && (
        <Note tone="info">
          This is revision {suite.revision}; the latest is {suite.headRevision}. Saving makes a new revision from what you see here.
        </Note>
      )}
      {suite.definition === null && <Note tone="error">This suite was saved by a newer version and cannot be read here.</Note>}

      <section aria-labelledby="suite-steps-title" className="flex flex-col gap-3">
        <h3 id="suite-steps-title" className={H3}>Steps</h3>
        {draft.steps.length === 0 && <p className="m-0 text-[13px] text-muted">No steps yet. Add a saved request below.</p>}
        <ol className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Suite steps">
          {draft.steps.map((step, index) => {
            const request = requests.get(step.requestId);
            const gone = flagged.has(step.id);
            const title = gone ? 'Deleted request' : request?.name ?? 'Saved request';
            return (
              <li key={step.id} className="flex flex-wrap items-center gap-2 rounded border border-line bg-card px-3 py-2">
                <span className="w-6 text-[12px] text-muted">{index + 1}.</span>
                <span className="min-w-0 flex-1">
                  <b className="text-[13.5px]">{title}</b>
                  <span className="block text-[12px] text-muted">
                    {request ? `${request.method} · ${paths.get(request.folderId) ?? ''} · ` : ''}pinned to revision {step.requestRevision}
                  </span>
                  {gone && <span className="block text-[12px] font-semibold text-danger">This request was deleted. Remove the step or replace it before approving.</span>}
                </span>
                <Select size="small" aria-label={`If step ${index + 1} fails`} value={step.onFail} onChange={(e) => patchStep(step.id, { onFail: e.target.value as 'stop' | 'continue' })}>
                  <option value="stop">Stop the run</option>
                  <option value="continue">Continue</option>
                </Select>
                <Button size="small" aria-label={`Move step ${index + 1} up`} disabled={index === 0} onClick={() => setDraft((d) => ({ ...d, steps: moveStep(d.steps, index, -1) }))}>
                  <ArrowUp size={14} aria-hidden="true" />
                </Button>
                <Button size="small" aria-label={`Move step ${index + 1} down`} disabled={index === draft.steps.length - 1} onClick={() => setDraft((d) => ({ ...d, steps: moveStep(d.steps, index, 1) }))}>
                  <ArrowDown size={14} aria-hidden="true" />
                </Button>
                <Button size="small" aria-label={`Remove step ${index + 1}`} onClick={() => setDraft((d) => ({ ...d, steps: d.steps.filter((s) => s.id !== step.id) }))}>
                  <Trash2 size={14} aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ol>
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label="Saved request to add" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Choose a saved request…</option>
            {buildTree(tree).flatMap(function list(node): JSX.Element[] {
              return [
                ...node.requests.map((r) => <option key={r.id} value={r.id}>{`${paths.get(node.id) ?? node.name} / ${r.name}`}</option>),
                ...node.folders.flatMap(list),
              ];
            })}
          </Select>
          <Button disabled={!pick} onClick={addStep}>Add step</Button>
        </div>
      </section>

      <DataFileSection data={draft.data} onChange={(data) => setDraft((d) => ({ ...d, data }))} />

      {note && <Note tone="error" live="assertive">{note}</Note>}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" disabled={busy || !dirty} onClick={() => void save()}>{busy ? 'Working…' : 'Save as new revision'}</Button>
        {canApproveSuite(role, suite) && (
          <Button disabled={busy || dirty} onClick={() => void approve()} title={dirty ? 'Save your changes first.' : undefined}>
            Approve revision {suite.revision}
          </Button>
        )}
        {dirty && <Pill tone="warning">Unsaved changes</Pill>}
      </div>

      {!dirty && <ApiRunsPanel workspaceId={workspaceId} suite={suite} />}

      <section aria-labelledby="suite-history-title" className="flex flex-col gap-2">
        <h3 id="suite-history-title" className={H3}>Revision history</h3>
        {revisions.error && <LoadError what="the revisions" error={revisions.error} stale={revisions.stale} onRetry={() => void revisions.reload()} />}
        {!revisions.data && !revisions.error && <Loading>Loading revisions…</Loading>}
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {revisions.data?.map((r) => (
            <li key={r.revision} className="flex flex-wrap items-center gap-2 text-[13px]">
              <b>Revision {r.revision}</b>
              <span className="text-muted">{r.stepCount} {r.stepCount === 1 ? 'step' : 'steps'}{r.rowCount ? `, ${r.rowCount} rows` : ''} · {r.createdByName ?? 'Unknown'}</span>
              {r.revision === suite.approvedRevision && <Pill tone="success">Approved{r.approvedByName ? ` by ${r.approvedByName}` : ''}</Pill>}
              {r.revision === suite.revision ? <Pill>Open</Pill> : <Button size="small" disabled={busy} onClick={() => void open(r.revision)}>Open revision {r.revision}</Button>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

import { Button, Card, Field, Input, Note, Pill } from '@bhramastra/ui';
import { Layers, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import type { OpenedApiSuite } from '../../domain/apiSuites';
import { isAdmin } from '../../domain/workspace';
import { Drawer } from '../../shared/drawer';
import { CARD, CARDS, LinkButton, LoadError, Loading, PageHead } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';
import { ApiSuiteEditor } from './ApiSuiteEditor';

/** API suites: ordered saved requests (pinned to a revision), an optional data file, and a reviewer's approval. */
export function ApiSuitesPage({ workspace, workbench, go }: ScreenProps) {
  const services = useServices();
  const repository = services.apiSuites;
  const enabled = workbench?.access.state === 'ready' && workbench.access.enabled;
  const suites = useLoad(() => (repository && enabled ? repository.list(workspace.id) : Promise.resolve([])), [workspace.id, enabled]);
  const tree = useLoad(() => (enabled ? services.savedRequests.tree(workspace.id) : Promise.resolve({ folders: [], requests: [] })), [workspace.id, enabled]);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [open, setOpen] = useState<OpenedApiSuite | null>(null);

  if (!repository || !enabled) {
    return (
      <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-5 px-8 pt-8 pb-12">
        <PageHead title="API suites" lead="Run saved requests in order, with approval before CI uses them." />
        <Note>
          API Workbench is off for this workspace.{' '}
          {isAdmin(workspace.role) ? <LinkButton onClick={() => go('features')}>Open workspace features</LinkButton> : 'Ask a workspace admin to enable it.'}
        </Note>
      </div>
    );
  }

  const show = async (id: string) => {
    try {
      setOpen(await repository.open(workspace.id, id));
    } catch (err) {
      setNote(message(err));
    }
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const cleaned = name.trim();
    if (!cleaned) return setNote('Give the suite a name.');
    setBusy(true);
    setNote(null);
    try {
      const created = await repository.create(workspace.id, cleaned, { format: 1, steps: [], data: null });
      setName('');
      setAdding(false);
      await suites.reload();
      setOpen(created);
    } catch (err) {
      setNote(message(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-5 px-8 pt-8 pb-12 max-[860px]:px-4 max-[860px]:pt-5">
      <PageHead title="API suites" lead="Run saved requests in order, with approval before CI uses them.">
        <Button variant="primary" onClick={() => { setNote(null); setAdding(true); }}>
          <Plus size={15} aria-hidden="true" />
          New API suite
        </Button>
      </PageHead>
      {suites.error && <LoadError what="the suites" error={suites.error} stale={suites.stale} onRetry={() => void suites.reload()} />}
      {tree.error && <LoadError what="the saved requests" error={tree.error} stale={tree.stale} onRetry={() => void tree.reload()} />}
      {note && !adding && <Note tone="error" live="assertive">{note}</Note>}
      {!suites.data && !suites.error && <Loading>Loading suites…</Loading>}
      {suites.data?.length === 0 && <Card as="section"><Note>No API suites yet. Create one with New API suite.</Note></Card>}

      <div className={CARDS}>
        {suites.data?.map((s) => (
          <button key={s.id} type="button" className={`${CARD} cursor-pointer`} onClick={() => void show(s.id)}>
            <span className="flex w-full items-center justify-between gap-2">
              <span className="dialog-icon"><Layers size={19} aria-hidden="true" /></span>
              {s.approvedRevision === null
                ? <Pill tone="warning">Not approved</Pill>
                : <Pill tone={s.approvedRevision === s.headRevision ? 'success' : 'accent'}>Approved r{s.approvedRevision}</Pill>}
            </span>
            <b className="mt-2 max-w-full truncate text-[14.5px]">{s.name}</b>
            <span className="text-[12.5px] text-muted">{s.stepCount} {s.stepCount === 1 ? 'step' : 'steps'}{s.rowCount ? `, ${s.rowCount} data rows` : ''}</span>
            <span className="text-[12px] text-muted">Revision {s.headRevision}</span>
          </button>
        ))}
      </div>

      {adding && (
        <Drawer title="New API suite" lead={`In ${workspace.name}`} onClose={() => setAdding(false)}>
          <form className="flex flex-col gap-4" onSubmit={(e) => void create(e)} aria-label="New API suite">
            <Field label="Suite name" id="api-suite-name">
              <Input value={name} maxLength={200} placeholder="Checkout smoke" onChange={(e) => setName(e.target.value)} />
            </Field>
            <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Creating…' : 'Create suite'}</Button>
            {note && <Note tone="error" live="assertive">{note}</Note>}
          </form>
        </Drawer>
      )}

      {open && tree.data && (
        <Drawer wide title={open.name} lead="Steps, data file and approval" onClose={() => setOpen(null)}>
          <ApiSuiteEditor
            key={open.id}
            workspaceId={workspace.id}
            role={workspace.role}
            suite={open}
            tree={tree.data}
            onChanged={() => void suites.reload()}
          />
        </Drawer>
      )}
    </div>
  );
}

import { Button, Card, Field, Input, Note, Pill } from '@bhramastra/ui';
import { Layers, Plus } from 'lucide-react';
import { useCallback, useRef, useState, type FormEvent } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { cleanSuiteName, createSuite, enabledItems } from '../../domain/suite';
import { Drawer } from '../../shared/drawer';
import { useFeedback } from '../../shared/feedback';
import { CARD, CARDS, LoadError, Loading, PageHead } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';
import { SuiteEditor } from './SuiteEditor';

/** Prepare automation suites: a card for each, edited in a drawer. */
export function SuitesPage({ workspace }: ScreenProps) {
  const { suites: repository } = useServices();
  const suites = useLoad(() => repository.list(workspace.id), [workspace.id]);
  const cases = useLoad(() => repository.candidates(workspace.id), [workspace.id]);
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const creating = useRef(false);
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const current = suites.data?.find((s) => s.id === open);
  const { confirm, toast } = useFeedback();
  const unsaved = useRef(false);
  const onDirty = useCallback((dirty: boolean) => { unsaved.current = dirty; }, []);

  const close = async () => {
    if (unsaved.current && !(await confirm({ title: 'Discard unsaved changes?', text: `Your changes to "${current?.name}" are not saved yet.`, confirm: 'Discard', kind: 'danger' }))) return;
    setOpen(null);
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    // A second press while the first is still saving would create a second suite.
    if (creating.current) return;
    const cleaned = cleanSuiteName(name);
    if (!cleaned) return setNote('Give the suite a name.');
    setNote(null);
    creating.current = true;
    setBusy(true);
    try {
      const suite = createSuite(cleaned);
      await repository.create(workspace.id, suite);
      setName('');
      setAdding(false);
      toast(`"${cleaned}" created.`);
      await suites.reload();
      setOpen(suite.id);
    } catch (err) {
      setNote(message(err));
    } finally {
      creating.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <PageHead title="Test suites" lead="Choose which test cases a suite runs, and in what order. The extension gets every change.">
        <Button variant="primary" onClick={() => { setNote(null); setAdding(true); }}>
          <Plus size={15} aria-hidden="true" />
          New suite
        </Button>
      </PageHead>
      {suites.error && <LoadError what="the suites" error={suites.error} stale={suites.stale} onRetry={() => void suites.reload()} />}
      {cases.error && <LoadError what="the test cases" error={cases.error} stale={cases.stale} onRetry={() => void cases.reload()} />}
      {!suites.data && !suites.error && <Loading>Loading suites…</Loading>}
      {suites.data?.length === 0 && <Card as="section"><Note>No suites yet. Create your first one with New suite.</Note></Card>}

      <div className={CARDS}>
        {suites.data?.map((suite) => (
          <button key={suite.id} type="button" data-testid="suite-card" className={`${CARD} cursor-pointer`} onClick={() => setOpen(suite.id)}>
            <span className="flex w-full items-center justify-between gap-2">
              <span className="dialog-icon"><Layers size={19} aria-hidden="true" /></span>
              <Pill tone={enabledItems(suite).length ? 'success' : 'neutral'}>{enabledItems(suite).length ? 'Ready' : 'Empty'}</Pill>
            </span>
            <b className="mt-2 max-w-full truncate text-[14.5px]">{suite.name}</b>
            <span className="text-[12.5px] text-muted">{enabledItems(suite).length} of {suite.items.length} test cases on</span>
            <span className="max-w-full truncate text-[12px] text-muted">{suite.baseUrl || 'Each test’s recorded address'}</span>
          </button>
        ))}
      </div>

      {adding && (
        <Drawer title="New suite" lead={`In ${workspace.name}`} onClose={() => setAdding(false)}>
          <form className="flex flex-col gap-4" onSubmit={(e) => void create(e)} aria-label="New suite">
            <Field label="New suite name" id="suite-name">
              <Input value={name} maxLength={60} placeholder="Checkout smoke" onChange={(e) => setName(e.target.value)} />
            </Field>
            <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Creating…' : 'Create suite'}</Button>
            {note && <Note tone="error" live="assertive">{note}</Note>}
          </form>
        </Drawer>
      )}

      {current && cases.data && (
        <Drawer wide title={current.name} lead="Test cases, order and address" onClose={() => void close()}>
          {/* Keyed by version: after a save the editor starts from what is stored. */}
          <SuiteEditor key={`${current.id}:${current.updatedAt}`} workspaceId={workspace.id} suite={current} candidates={cases.data} onChanged={suites.reload} onDirty={onDirty} />
        </Drawer>
      )}
    </>
  );
}

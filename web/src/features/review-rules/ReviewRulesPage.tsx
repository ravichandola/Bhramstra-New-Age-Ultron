import { useFeedback } from '../../shared/feedback';
import { Badge, Button, Card, Field, Input, Note, RadioCard, RadioCardGroup, Select, Switch } from '@bhramastra/ui';
import { useEffect, useState, type FormEvent } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { parseDomain, type Settings } from '../../domain/workspace';
import { GRID2, H2, LineItem, LoadError, Loading, PageHead } from '../../shared/layout';
import { useLeaveGuard } from '../../shared/leaveGuard';
import { message, useLoad } from '../../shared/useLoad';

const METHODS = [
  { id: 'google', label: 'Google', detail: 'Work or personal Google accounts' },
  { id: 'microsoft', label: 'Microsoft', detail: 'Work, school or personal Microsoft accounts' },
  { id: 'github', label: 'GitHub', detail: 'Any GitHub account' },
  { id: 'email', label: 'Email and password', detail: 'People confirm their address with a 6-digit code' },
];

const CREATORS = [
  { id: 'owner', label: 'Only the owner', detail: 'The owner decides every new workspace.' },
  { id: 'admins', label: 'Owner and admins', detail: 'Recommended for most teams.' },
  { id: 'anyone', label: 'Anyone in this workspace', detail: 'Each person can start their own workspace.' },
] as const;

export function ReviewRulesPage({ workspace }: ScreenProps) {
  const { confirm } = useFeedback();
  const { workspaces } = useServices();
  const isOwner = workspace.role === 'owner';
  const loaded = useLoad(() => workspaces.settings(workspace.id), [workspace.id]);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [domain, setDomain] = useState('');
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => setDraft(loaded.data), [loaded.data]);

  const dirty = !!draft && !!loaded.data && JSON.stringify(draft) !== JSON.stringify(loaded.data);
  useLeaveGuard(dirty);

  if (!draft || !loaded.data) {
    // The page header stays, so the title and the way back to the other pages never vanish.
    return (
      <>
        <PageHead title="Sign-in and review rules" lead={`These rules apply to everyone in ${workspace.name}.`} />
        {loaded.error ? <LoadError what="the rules" error={loaded.error} onRetry={() => void loaded.reload()} /> : <Loading>Loading rules…</Loading>}
      </>
    );
  }

  const change = (patch: Partial<Settings>) => {
    setDraft({ ...draft, ...patch });
    setNote(null);
  };

  const toggleMethod = (id: string) => {
    const next = draft.sign_in_methods.includes(id) ? draft.sign_in_methods.filter((m) => m !== id) : [...draft.sign_in_methods, id];
    if (next.length === 0) return setNote({ text: 'Keep at least one sign-in method on, or nobody can sign in.', error: true });
    change({ sign_in_methods: next });
  };

  const addDomain = (e: FormEvent) => {
    e.preventDefault();
    const d = parseDomain(domain);
    if (!d) return setNote({ text: 'Enter a domain like company.com, without the @.', error: true });
    if (draft.allowed_domains.includes(d)) return setNote({ text: `${d} is already on the list.`, error: true });
    change({ allowed_domains: [...draft.allowed_domains, d] });
    setDomain('');
  };

  const save = async () => {
    setSaving(true);
    try {
      const { workspace_creators, ...rest } = draft;
      const saved = await workspaces.saveSettings(workspace.id, isOwner ? draft : rest);
      loaded.setData(saved);
      setNote({ text: 'Saved. The extension uses the new rules the next time someone opens it.' });
    } catch (err) {
      setNote({ text: message(err), error: true });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHead title="Sign-in and review rules" lead={`These rules apply to everyone in ${workspace.name}.`}>
        <div className="flex flex-wrap items-center gap-3">
          {dirty && <span className="text-[13px] text-warning">Unsaved changes</span>}
          <Button variant="primary" disabled={!dirty || saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save changes'}</Button>
        </div>
      </PageHead>
      {note && (
        // The error class stays as a hook for the end-to-end tests; the tone gives the colour.
        <Note tone={note.error ? 'error' : 'success'} live="polite" data-testid="rules-note" className={note.error ? 'error' : 'ok'}>
          {note.text}
        </Note>
      )}

      <Card as="section" aria-labelledby="h-methods">
        <h2 id="h-methods" className={H2}>Sign-in methods</h2>
        <Note>A member whose only sign-in method is switched off loses access to this workspace until it is back on. The owner always keeps access.</Note>
        {METHODS.map((m) => (
          <LineItem key={m.id} titleId={`m-${m.id}`} title={m.label} detail={m.detail}>
            <Switch aria-labelledby={`m-${m.id}`} checked={draft.sign_in_methods.includes(m.id)} onCheckedChange={() => toggleMethod(m.id)} />
          </LineItem>
        ))}
      </Card>

      <div className={GRID2}>
        <Card as="section" aria-labelledby="h-domains">
          <h2 id="h-domains" className={H2}>Who can join</h2>
          <Note>{draft.allowed_domains.length ? 'Only email addresses from these domains can be invited and join.' : 'Anyone you invite can join. Add a domain to allow only your company’s addresses.'}</Note>
          {draft.allowed_domains.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {draft.allowed_domains.map((d) => (
                <Badge key={d} tone="accent" className="gap-1.5 py-1 pr-1.5 pl-3 text-[13.5px]">
                  {d}
                  <button
                    type="button"
                    aria-label={`Remove ${d}`}
                    className="size-6 cursor-pointer rounded-full border-0 bg-transparent text-[15px] leading-none text-inherit hover:bg-accent/20"
                    onClick={() => void (async () => {
                      const yes = await confirm({ title: `Remove ${d}?`, text: 'It leaves the allowed domains when you save.', confirm: 'Remove domain', kind: 'danger' });
                      if (yes) change({ allowed_domains: draft.allowed_domains.filter((x) => x !== d) });
                    })()}
                  >
                    ×
                  </button>
                </Badge>
              ))}
            </div>
          )}
          <form className="flex items-end gap-3" onSubmit={addDomain}>
            <Field label="Add a domain" id="dom" hideLabel className="flex-1">
              <Input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="company.com" />
            </Field>
            <Button type="submit">Add</Button>
          </form>
        </Card>

        <Card as="section" aria-labelledby="h-create">
          <h2 id="h-create" className={H2}>Who can create workspaces</h2>
          <Note>{isOwner ? 'A workspace is a separate team space with its own members and test cases.' : 'Only the owner can change this.'}</Note>
          <RadioCardGroup
            aria-labelledby="h-create"
            value={draft.workspace_creators}
            disabled={!isOwner}
            onValueChange={(value) => change({ workspace_creators: value as Settings['workspace_creators'] })}
          >
            {CREATORS.map((c) => (
              <RadioCard key={c.id} value={c.id} label={c.label} description={c.detail} />
            ))}
          </RadioCardGroup>
        </Card>
      </div>

      <Card as="section" aria-labelledby="h-review">
        <h2 id="h-review" className={H2}>Review rules</h2>
        <Note>What happens when a tester submits a test case from the extension. These take effect when shared review arrives in the extension.</Note>
        <LineItem title={<label htmlFor="approvals">Approvals needed</label>} detail="A test case joins the shared library after this many reviewers approve it.">
          <Select id="approvals" value={draft.approvals_required} onChange={(e) => change({ approvals_required: Number(e.target.value) })}>
            <option value={0}>None, publish straight away</option>
            <option value={1}>1 reviewer</option>
            <option value={2}>2 reviewers</option>
          </Select>
        </LineItem>
        <LineItem titleId="r-self" title="Let people approve their own test cases" detail="Off means someone else must review it.">
          <Switch aria-labelledby="r-self" checked={draft.allow_self_approval} onCheckedChange={(on) => change({ allow_self_approval: on })} />
        </LineItem>
        <LineItem titleId="r-rec" title="Attach the recording to submitted test cases" detail="Reviewers can replay the steps. Recordings are never shared on their own.">
          <Switch aria-labelledby="r-rec" checked={draft.attach_recording} onCheckedChange={(on) => change({ attach_recording: on })} />
        </LineItem>
      </Card>
    </>
  );
}

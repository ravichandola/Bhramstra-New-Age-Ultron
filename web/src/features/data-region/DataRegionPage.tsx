import { Button, Card, Field, Input, Note, Select } from '@bhramastra/ui';
import { useState, type FormEvent } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import type { Settings } from '../../domain/workspace';
import { H2, H3, LineItem, LoadError, PageHead, PROSE, ROW } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';

const REGION_NAMES: Record<string, string> = {
  'ap-northeast-1': 'Tokyo, Japan',
  'ap-south-1': 'Mumbai, India',
  'ap-southeast-1': 'Singapore',
  'eu-central-1': 'Frankfurt, Germany',
  'eu-west-1': 'Ireland',
  'eu-west-2': 'London, UK',
  'us-east-1': 'North Virginia, USA',
  'us-west-1': 'North California, USA',
};

const KEEP: Array<{ key: 'keep_run_days' | 'keep_recording_days' | 'keep_log_days'; label: string; detail: string }> = [
  { key: 'keep_run_days', label: 'Test run results', detail: 'Pass and fail history, screenshots and logs from each run.' },
  { key: 'keep_recording_days', label: 'Recordings attached to test cases', detail: 'Removed from the server for test cases that were not authorized. Authorized ones keep theirs, because test runs replay it.' },
  { key: 'keep_log_days', label: 'Activity log', detail: 'Who did what. Many audits ask for at least one year.' },
];

export function DataRegionPage({ workspace, me, reloadWorkspaces }: ScreenProps) {
  const { workspaces, config } = useServices();
  const REGION = config.region;
  const isOwner = workspace.role === 'owner';
  const loaded = useLoad(() => workspaces.settings(workspace.id), [workspace.id]);
  const [keepNote, setKeepNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [confirm, setConfirm] = useState('');
  const [delNote, setDelNote] = useState<string | null>(null);
  const matches = confirm.trim() === workspace.name;

  const setKeep = async (key: keyof Settings, value: number) => {
    try {
      loaded.setData(await workspaces.saveSettings(workspace.id, { [key]: value }));
      setKeepNote({ text: 'Saved.' });
    } catch (err) {
      setKeepNote({ text: message(err), error: true });
    }
  };

  const remove = async (e: FormEvent) => {
    e.preventDefault();
    if (!matches) return setDelNote(`Type the workspace name exactly: ${workspace.name}`);
    try {
      await workspaces.remove(workspace.id, confirm.trim());
      await reloadWorkspaces();
    } catch (err) {
      setDelNote(message(err));
    }
  };

  return (
    <>
      <PageHead title="Data and region" lead={`Where ${workspace.name}’s shared data lives, and how long it is kept.`} />

      <Card as="section" aria-labelledby="h-region">
        <h2 id="h-region" className={H2}>{REGION ? `Stored in ${REGION_NAMES[REGION] ?? REGION}` : 'Region not shown'}</h2>
        <Note className={PROSE}>
          {REGION
            ? <>Shared test cases, suites, run results and attached recordings are stored in the <b className="text-text">{REGION}</b> region. The region is fixed when the Supabase project is created and cannot be moved.</>
            : 'Add WXT_SUPABASE_REGION to .env (for example ap-northeast-1) to show it here.'}
        </Note>
      </Card>

      <Card as="section" variant="dashed" aria-labelledby="h-local">
        <h2 id="h-local" className={H3}>What never leaves a tester’s computer</h2>
        <Note className={PROSE}>Recordings that were not submitted, drafts, AI keys and saved logins for test sites stay in the extension. The server only gets what someone submits for review.</Note>
      </Card>

      <Card as="section" aria-labelledby="h-keep">
        <h2 id="h-keep" className={H2}>How long to keep things</h2>
        {loaded.error && <LoadError what="the retention settings" error={loaded.error} stale={loaded.stale} onRetry={() => void loaded.reload()} />}
        {loaded.data && KEEP.map((k) => (
          <LineItem key={k.key} title={<label htmlFor={k.key}>{k.label}</label>} detail={k.detail}>
            <Select id={k.key} value={loaded.data![k.key]} onChange={(e) => void setKeep(k.key, Number(e.target.value))}>
              <option value={30}>30 days</option>
              <option value={90}>90 days</option>
              <option value={365}>1 year</option>
              <option value={0}>Keep forever</option>
            </Select>
          </LineItem>
        ))}
        {keepNote && <Note tone={keepNote.error ? 'error' : 'success'} live="polite">{keepNote.text}</Note>}
      </Card>

      <Card as="section" variant="danger" aria-labelledby="h-danger">
        <h2 id="h-danger" className={`${H2} text-danger`}>Delete this workspace</h2>
        {isOwner ? (
          <>
            <Note className={`${PROSE} text-text`}>
              Removes all {workspace.memberCount} {workspace.memberCount === 1 ? 'member' : 'members'} and everything shared in it. Recordings on people’s own computers stay. This cannot be undone.
            </Note>
            <form className={ROW} onSubmit={(e) => void remove(e)}>
              <Field label={<>Type <b>{workspace.name}</b> to confirm</>} id="confirm" className="flex-[1_1_260px]">
                <Input autoComplete="off" value={confirm} onChange={(e) => { setConfirm(e.target.value); setDelNote(null); }} />
              </Field>
              <Button type="submit" variant="danger" aria-disabled={!matches} className="aria-disabled:opacity-50">Delete workspace</Button>
            </form>
            {delNote && <Note tone="error" live="assertive">{delNote}</Note>}
          </>
        ) : (
          <Note>Only the owner can delete the workspace. You are signed in as {me.email}.</Note>
        )}
      </Card>
    </>
  );
}

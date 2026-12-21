import { Card, Note, Switch } from '@bhramastra/ui';
import { useState } from 'react';
import type { WorkbenchSettings } from '../../application/screen';
import { H2, LineItem, LoadError, Loading } from '../../shared/layout';
import { message } from '../../shared/useLoad';

export function WorkbenchSetting({ settings }: { settings: WorkbenchSettings }) {
  const { access, reload, save } = settings;
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const change = async (enabled: boolean) => {
    setSaving(true);
    setProblem(null);
    try {
      await save(enabled);
    } catch (error) {
      setProblem(message(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card as="section" aria-labelledby="workspace-features-title">
      <h2 id="workspace-features-title" className={H2}>Workspace features</h2>
      {access.state === 'loading' && <Loading>Loading workspace features…</Loading>}
      {access.state === 'error' && <LoadError error={access.error} onRetry={reload} what="workspace features" />}
      {access.state === 'ready' && (
        <LineItem title="API Workbench" titleId="workbench-toggle" detail="Allow workspace members to draft and validate API requests.">
          <Switch aria-labelledby="workbench-toggle" checked={access.enabled} disabled={saving} onCheckedChange={(value) => void change(value)} />
        </LineItem>
      )}
      {problem && <Note tone="error" live="assertive">{problem}</Note>}
    </Card>
  );
}

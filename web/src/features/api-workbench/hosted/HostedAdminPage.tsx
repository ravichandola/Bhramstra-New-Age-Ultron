import { Note } from '@bhramastra/ui';
import { useState } from 'react';
import type { ScreenProps } from '../../../application/screen';
import { useServices } from '../../../application/services';
import { isAdmin } from '../../../domain/workspace';
import { LinkButton, PageHead, Tabs } from '../../../shared/layout';
import { DomainsPanel } from './DomainsPanel';
import { RetentionPanel } from './RetentionPanel';
import { SecretsPanel } from './SecretsPanel';
import { UsagePanel } from './UsagePanel';

const TABS = [
  { id: 'secrets', label: 'Secrets' },
  { id: 'usage', label: 'Usage' },
  { id: 'retention', label: 'Retention' },
  { id: 'domains', label: 'Domains' },
] as const;
type Tab = (typeof TABS)[number]['id'];

/** Workspace admins manage what hosted and scheduled Workbench runs need. Nothing here can show a stored secret. */
export function HostedAdminPage({ workspace, workbench, go }: ScreenProps) {
  const { hostedAdmin } = useServices();
  const [tab, setTab] = useState<Tab>('secrets');
  const access = workbench?.access;
  const off = access?.state === 'ready' && !access.enabled;

  return (
    <>
      <PageHead title="Workbench hosted settings" lead="Secrets for cloud and scheduled runs, what the workspace has used, how long response bodies are kept, and proof that you control a host." />
      {off && (
        <Note>API Workbench is off for this workspace. <LinkButton onClick={() => go('features')}>Open workspace features</LinkButton></Note>
      )}
      {!isAdmin(workspace.role) && <Note tone="error" live="assertive">Only workspace owners and admins can use this page.</Note>}
      {hostedAdmin && !off && isAdmin(workspace.role) && (
        <>
          <Tabs name="hosted" label="Hosted settings" tabs={TABS} current={tab} onPick={setTab} />
          <div role="tabpanel" id={`hosted-panel-${tab}`} aria-labelledby={`hosted-tab-${tab}`} className="flex flex-col gap-5">
            {tab === 'secrets' && <SecretsPanel workspaceId={workspace.id} />}
            {tab === 'usage' && <UsagePanel workspaceId={workspace.id} />}
            {tab === 'retention' && <RetentionPanel workspaceId={workspace.id} />}
            {tab === 'domains' && <DomainsPanel workspaceId={workspace.id} />}
          </div>
        </>
      )}
    </>
  );
}

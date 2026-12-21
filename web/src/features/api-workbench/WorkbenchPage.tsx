import { Note } from '@bhramastra/ui';
import type { ScreenProps } from '../../application/screen';
import { isAdmin } from '../../domain/workspace';
import { LinkButton, LoadError, Loading, PageHead } from '../../shared/layout';
import { SavedWorkbench } from './SavedWorkbench';
import { useWorkbenchSecrets } from './useWorkbenchSecrets';
import { useWorkbenchSend } from './useWorkbenchSend';
import { ExtensionConnectionCard } from './ExtensionConnectionCard';

export function WorkbenchPage({ workspace, workbench, me, go }: ScreenProps) {
  const send = useWorkbenchSend(me.id, workspace.id);
  const secrets = useWorkbenchSecrets(me.id, workspace.id);
  const access = workbench?.access;
  return (
    <>
      <PageHead title="API Workbench" lead="Draft an HTTP request and check what it resolves to before sending." />
      {(!access || access.state === 'loading') && <Loading>Checking workspace access…</Loading>}
      {access?.state === 'error' && workbench && <LoadError what="API Workbench access" error={access.error} onRetry={workbench.reload} />}
      {access?.state === 'ready' && (access.enabled ? (
        <>
          <ExtensionConnectionCard key={workspace.id} userId={me.id} workspaceId={workspace.id} />
          <SavedWorkbench key={workspace.id} workspaceId={workspace.id} send={send} secrets={secrets} />
        </>
      ) : (
        <Note>
          API Workbench is off for this workspace.{' '}
          {isAdmin(workspace.role) ? <LinkButton onClick={() => go('features')}>Open workspace features</LinkButton> : 'Ask a workspace admin to enable it.'}
        </Note>
      ))}
    </>
  );
}

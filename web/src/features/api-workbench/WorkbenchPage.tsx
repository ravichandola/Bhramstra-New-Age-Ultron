import { Note } from '@bhramastra/ui';
import type { ScreenProps } from '../../application/screen';
import { isAdmin } from '../../domain/workspace';
import { LinkButton, LoadError, Loading, PageHead } from '../../shared/layout';
import { SavedWorkbench } from './SavedWorkbench';
import { useWorkbenchSecrets } from './useWorkbenchSecrets';
import { useWorkbenchSend } from './useWorkbenchSend';

function runWithViewTransition(action: () => void) {
  const reduced = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const doc = document as Document & { startViewTransition?: (cb: () => void) => void };
  if (!reduced && typeof doc.startViewTransition === 'function') {
    doc.startViewTransition(action);
    return;
  }
  action();
}

export function WorkbenchPage({ workspace, workbench, me, go, standalone = false }: ScreenProps) {
  const send = useWorkbenchSend(me.id, workspace.id);
  const secrets = useWorkbenchSecrets(me.id, workspace.id);
  const access = workbench?.access;
  if (access?.state === 'ready' && access.enabled) {
    return (
      <div className="flex h-screen min-h-[600px] w-full flex-col overflow-hidden">
        <SavedWorkbench
          key={workspace.id}
          workspaceId={workspace.id}
          workspaceRole={workspace.role}
          userId={me.id}
          send={send}
          secrets={secrets}
          standalone={standalone}
          onExitStandalone={standalone ? () => runWithViewTransition(() => go('workbench')) : undefined}
        />
      </div>
    );
  }
  return (
    <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-5 px-8 pt-8 pb-12 max-[860px]:px-4 max-[860px]:pt-5">
      <PageHead title="API Workbench" lead="Draft an HTTP request and check what it resolves to before sending." />
      {(!access || access.state === 'loading') && <Loading>Checking workspace access…</Loading>}
      {access?.state === 'error' && workbench && <LoadError what="API Workbench access" error={access.error} onRetry={workbench.reload} />}
      {access?.state === 'ready' && !access.enabled && (
        <Note>
          API Workbench is off for this workspace.{' '}
          {isAdmin(workspace.role) ? <LinkButton onClick={() => go('features')}>Open workspace features</LinkButton> : 'Ask a workspace admin to enable it.'}
        </Note>
      )}
    </div>
  );
}

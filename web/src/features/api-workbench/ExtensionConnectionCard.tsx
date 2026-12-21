import { Button, Card, Note } from '@bhramastra/ui';
import { Plug } from 'lucide-react';
import { useState } from 'react';
import type { ExtensionConnectionStatus } from '../../application/ports';
import { useServices } from '../../application/services';
import { H2 } from '../../shared/layout';
import { CONNECTION_MESSAGE } from './connectionMessages';

export function ExtensionConnectionCard({ userId, workspaceId }: { userId: string; workspaceId: string }) {
  const { workbenchConnection } = useServices();
  const [status, setStatus] = useState<ExtensionConnectionStatus | 'checking' | null>(null);

  async function check() {
    if (!workbenchConnection) return;
    setStatus('checking');
    try {
      setStatus(await workbenchConnection.check(userId, workspaceId));
    } catch {
      setStatus('check_failed');
    }
  }

  return (
    <Card as="section" aria-labelledby="workbench-extension-title" className="!flex-row flex-wrap items-center justify-between !gap-3 !px-4 !py-3">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
        <span className="flex size-7 flex-none items-center justify-center rounded-lg border border-line bg-bg text-muted" aria-hidden="true">
          <Plug size={14} />
        </span>
        <h2 id="workbench-extension-title" className={`${H2} !text-[13.5px]`}>Browser extension</h2>
        {!workbenchConnection && <Note className="!py-1 !text-[12px]">This Console build has no extension configured for API Workbench.</Note>}
        {status && status !== 'checking' && (
          <Note tone={status === 'ready' ? 'success' : 'info'} live="polite" className="!py-1 !text-[12px]">
            {CONNECTION_MESSAGE[status]}
          </Note>
        )}
      </div>
      {workbenchConnection && (
        <Button size="small" variant="ghost" disabled={status === 'checking'} onClick={() => void check()}>
          {status === 'checking' ? 'Checking connection…' : 'Check extension connection'}
        </Button>
      )}
    </Card>
  );
}

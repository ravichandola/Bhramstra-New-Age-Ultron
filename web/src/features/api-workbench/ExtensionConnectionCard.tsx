import { Button, Card, Note } from '@bhramastra/ui';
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
    <Card as="section" aria-labelledby="workbench-extension-title" className="!flex-row flex-wrap items-center justify-between">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <h2 id="workbench-extension-title" className={H2}>Browser extension</h2>
        {!workbenchConnection && <Note>This Console build has no extension configured for API Workbench.</Note>}
        {status && status !== 'checking' && <Note tone={status === 'ready' ? 'success' : 'info'} live="polite">{CONNECTION_MESSAGE[status]}</Note>}
      </div>
      {workbenchConnection && (
        <Button variant="ghost" disabled={status === 'checking'} onClick={() => void check()}>
          {status === 'checking' ? 'Checking connection…' : 'Check extension connection'}
        </Button>
      )}
    </Card>
  );
}

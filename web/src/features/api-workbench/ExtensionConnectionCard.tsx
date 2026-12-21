import { Button, Card, Note } from '@bhramastra/ui';
import { useState } from 'react';
import type { ExtensionConnectionStatus } from '../../application/ports';
import { useServices } from '../../application/services';
import { H2 } from '../../shared/layout';

const MESSAGE: Record<ExtensionConnectionStatus, string> = {
  ready: 'The extension account matches and can access this workspace.',
  sign_in_required: 'Sign in to the Bhramastra extension and check again.',
  account_mismatch: 'Use the same account in the Console and the extension.',
  workspace_unavailable: 'The extension cannot access API Workbench in this workspace.',
  check_failed: 'The extension could not verify workspace access. Try again.',
  incompatible: 'Update the Bhramastra extension to check the connection.',
  unavailable: 'The extension did not respond. Check that it is installed in this browser and enabled for this Console.',
};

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
        {status && status !== 'checking' && <Note tone={status === 'ready' ? 'success' : 'info'} live="polite">{MESSAGE[status]}</Note>}
      </div>
      {workbenchConnection && (
        <Button variant="ghost" disabled={status === 'checking'} onClick={() => void check()}>
          {status === 'checking' ? 'Checking connection…' : 'Check extension connection'}
        </Button>
      )}
    </Card>
  );
}

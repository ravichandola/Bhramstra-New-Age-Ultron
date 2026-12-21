import { useMemo } from 'react';
import type { ExtensionConnectionStatus, SecretStatusResult } from '../../application/ports';
import { useServices } from '../../application/services';

/** What the editor may ask about secrets. Names and addresses only: a value never reaches this page. */
export interface WorkbenchSecrets {
  status(origin: string, names: string[]): Promise<SecretStatusResult>;
  setup(origin: string, name: string): Promise<ExtensionConnectionStatus | 'opened' | 'busy'>;
}

/** The secret questions for the signed-in person and the selected workspace, or undefined without an extension. */
export function useWorkbenchSecrets(userId: string, workspaceId: string): WorkbenchSecrets | undefined {
  const { workbenchConnection } = useServices();
  return useMemo(() => workbenchConnection && {
    status: (origin, names) => workbenchConnection.secretStatus({ userId, workspaceId, origin, names }),
    setup: (origin, name) => workbenchConnection.openSecretSetup({ userId, workspaceId, origin, name }),
  }, [workbenchConnection, userId, workspaceId]);
}

import { useMemo } from 'react';
import type { ExtensionConnectionStatus, OAuthStartResult, OAuthStatusResult, SecretStatusResult } from '../../application/ports';
import type { ResolvedOAuth } from './draftRequest';
import { useServices } from '../../application/services';

/** What the editor may ask about secrets. Names and addresses only: a value never reaches this page. */
export interface WorkbenchSecrets {
  status(origin: string, names: string[]): Promise<SecretStatusResult>;
  setup(origin: string, name: string): Promise<ExtensionConnectionStatus | 'opened' | 'busy'>;
  /** OAuth 2.0 tokens for one request's settings. The settings carry the client secret's name, never a value. */
  oauthStatus(target: ResolvedOAuth): Promise<OAuthStatusResult>;
  oauthStart(target: ResolvedOAuth): Promise<OAuthStartResult>;
  oauthClear(target: ResolvedOAuth): Promise<ExtensionConnectionStatus | 'invalid_settings'>;
}

/** The secret questions for the signed-in person and the selected workspace, or undefined without an extension. */
export function useWorkbenchSecrets(userId: string, workspaceId: string): WorkbenchSecrets | undefined {
  const { workbenchConnection } = useServices();
  return useMemo(() => workbenchConnection && {
    status: (origin, names) => workbenchConnection.secretStatus({ userId, workspaceId, origin, names }),
    setup: (origin, name) => workbenchConnection.openSecretSetup({ userId, workspaceId, origin, name }),
    oauthStatus: (target) => workbenchConnection.oauthStatus({ userId, workspaceId, origin: target.apiOrigin, oauth: target.oauth }),
    oauthStart: (target) => workbenchConnection.oauthStart({ userId, workspaceId, origin: target.apiOrigin, oauth: target.oauth }),
    oauthClear: (target) => workbenchConnection.oauthClear({ userId, workspaceId, origin: target.apiOrigin, oauth: target.oauth }),
  }, [workbenchConnection, userId, workspaceId]);
}

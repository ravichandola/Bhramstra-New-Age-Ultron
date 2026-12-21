import {
  WORKBENCH_BRIDGE_VERSION,
  workbenchHelloRequestSchema,
  type WorkbenchHelloResponse,
} from '@bhramastra/api-contracts';
import { backendConfigured, supabase } from '../backend/supabase';
import { listWorkspaces } from '../backend/workspaces';
import { consoleBridgeOrigin } from './consoleBridgeOrigin';

interface ExtensionHelloAccess {
  currentUserId(): Promise<string | null>;
  workspaces(): Promise<readonly { id: string; signInAllowed: boolean }[]>;
  workspaceEnabled(workspaceId: string): Promise<boolean>;
}

type Sender = Pick<chrome.runtime.MessageSender, 'id' | 'origin' | 'frameId' | 'documentLifecycle'>;
type CheckStatus = WorkbenchHelloResponse['status'];

/** One diagnostic only. An external page cannot pass an API request through this listener. */
export function createExtensionHelloListener(origin: string, access: ExtensionHelloAccess) {
  async function check(userId: string, workspaceId: string): Promise<CheckStatus> {
    try {
      const currentUserId = await access.currentUserId();
      if (!currentUserId) return 'sign_in_required';
      if (currentUserId !== userId) return 'account_mismatch';
      const workspaces = await access.workspaces();
      if (!workspaces.some((workspace) => workspace.id === workspaceId && workspace.signInAllowed === true)) {
        return 'workspace_unavailable';
      }
      if (!(await access.workspaceEnabled(workspaceId))) return 'workspace_unavailable';
      // The extension session can change while the workspace reads are in flight.
      const checkedUserId = await access.currentUserId();
      if (!checkedUserId) return 'sign_in_required';
      return checkedUserId === userId ? 'ready' : 'account_mismatch';
    } catch {
      return 'check_failed';
    }
  }

  return (message: unknown, sender: Sender, respond: (response: WorkbenchHelloResponse) => void): true | undefined => {
    if (sender.id !== undefined || sender.origin !== origin || sender.frameId !== 0) return;
    if (sender.documentLifecycle !== undefined && sender.documentLifecycle !== 'active') return;
    const parsed = workbenchHelloRequestSchema.safeParse(message);
    if (!parsed.success) return;

    const { version, userId, workspaceId } = parsed.data;
    const reply = (status: CheckStatus) => respond({
      type: 'BHRAMASTRA_WORKBENCH_HELLO_RESULT', version: WORKBENCH_BRIDGE_VERSION, status,
    });
    if (version !== WORKBENCH_BRIDGE_VERSION) {
      reply('incompatible');
      return;
    }
    void check(userId, workspaceId).then(reply);
    return true;
  };
}

export function registerWorkbenchHello(): void {
  const origin = consoleBridgeOrigin(import.meta.env.WXT_ADMIN_URL, import.meta.env.WXT_WORKBENCH_BRIDGE);
  if (!origin || !backendConfigured()) return;
  chrome.runtime.onMessageExternal?.addListener(createExtensionHelloListener(origin, {
    async currentUserId() {
      const { data, error } = await supabase().auth.getUser();
      if (error?.name === 'AuthSessionMissingError' || error?.code === 'session_not_found' || error?.status === 401) return null;
      if (error) throw error;
      return data.user?.id ?? null;
    },
    workspaces: listWorkspaces,
    async workspaceEnabled(workspaceId) {
      const { data, error } = await supabase().from('workspace_settings').select('api_workbench')
        .eq('workspace_id', workspaceId).maybeSingle();
      if (error) throw error;
      return data?.api_workbench === true;
    },
  }));
}

import type { WorkbenchHelloResponse } from '@bhramastra/api-contracts';
import { backendConfigured, supabase } from '../backend/supabase';
import { listWorkspaces } from '../backend/workspaces';

export interface WorkbenchAccess {
  currentUserId(): Promise<string | null>;
  workspaces(): Promise<readonly { id: string; name?: string; signInAllowed: boolean }[]>;
  workspaceEnabled(workspaceId: string): Promise<boolean>;
}

export type ConsoleSender = Pick<chrome.runtime.MessageSender, 'id' | 'origin' | 'frameId' | 'documentLifecycle'>;
export type AccessStatus = WorkbenchHelloResponse['status'];

/** True only for the top frame of an active page at the one Console origin this build allows. */
export function isConsoleSender(origin: string, sender: ConsoleSender | undefined): boolean {
  if (!sender || sender.id !== undefined || sender.origin !== origin || sender.frameId !== 0) return false;
  return sender.documentLifecycle === undefined || sender.documentLifecycle === 'active';
}

/**
 * Compares the Console's claim with the extension's own session, then checks workspace membership, sign-in
 * eligibility and the Workbench switch. Reads the session again at the end in case the account changed.
 */
export async function verifyWorkbenchAccess(
  access: WorkbenchAccess,
  userId: string,
  workspaceId: string,
): Promise<AccessStatus> {
  try {
    const currentUserId = await access.currentUserId();
    if (!currentUserId) return 'sign_in_required';
    if (currentUserId !== userId) return 'account_mismatch';
    const workspaces = await access.workspaces();
    if (!workspaces.some((workspace) => workspace.id === workspaceId && workspace.signInAllowed === true)) {
      return 'workspace_unavailable';
    }
    if (!(await access.workspaceEnabled(workspaceId))) return 'workspace_unavailable';
    const checkedUserId = await access.currentUserId();
    if (!checkedUserId) return 'sign_in_required';
    return checkedUserId === userId ? 'ready' : 'account_mismatch';
  } catch {
    return 'check_failed';
  }
}

/** The extension's Supabase-backed access reads. Undefined when the build has no backend. */
export function createSupabaseWorkbenchAccess(): WorkbenchAccess | undefined {
  if (!backendConfigured()) return undefined;
  return {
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
  };
}

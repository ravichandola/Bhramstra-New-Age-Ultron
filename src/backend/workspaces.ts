import { supabase } from './supabase';

/** Calls to the workspace functions in supabase/migrations. The database enforces every rule; this only calls it. */

export type WorkspaceRole = 'owner' | 'admin' | 'reviewer' | 'tester';

export interface Workspace {
  id: string;
  name: string;
  role: WorkspaceRole;
  memberCount: number;
  /** False when the workspace has switched off every sign-in method this person uses. */
  signInAllowed: boolean;
}

export interface Invite {
  id: string;
  workspaceId: string;
  workspaceName: string;
  role: WorkspaceRole;
  invitedBy: string;
  expiresAt: string;
}

export const ROLE_LABEL: Record<WorkspaceRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  reviewer: 'Reviewer',
  tester: 'Tester',
};

interface RpcError {
  message: string;
  code?: string;
}

/** The database's own messages are written for people; network and server faults are not. */
export function friendlyRpcError(error: RpcError): Error {
  const securityMessages: Record<string, string> = {
    mfa_required: 'Verify your authenticator in Security Center before requesting this sensitive change.',
    fresh_challenge_unavailable: 'This sensitive change is unavailable until secure action verification is configured. Contact your administrator.',
    shared_execution_disabled: 'Shared execution is unavailable until its security requirements are validated.',
    retention_cleanup_unavailable: 'Cleanup is unavailable until reliable deletion tracking is configured. No cleanup was performed.',
  };
  if (Object.hasOwn(securityMessages, error.message)) return new Error(securityMessages[error.message]);
  const known = ['28000', '40001', '42501', '22023', 'P0002'];
  if (error.code && known.includes(error.code)) return new Error(error.message);
  if (/fetch|network/i.test(error.message)) return new Error('Could not reach the server. Check your connection and try again.');
  if (error.code === 'PGRST202') return new Error('The server is missing the workspace update. Run the latest migration in Supabase.');
  return new Error('Something went wrong on the server. Try again in a moment.');
}

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase().rpc(fn, args);
  if (error) throw friendlyRpcError(error);
  return data as T;
}

export async function listWorkspaces(): Promise<Workspace[]> {
  const rows = await rpc<Array<{ id: string; name: string; role: WorkspaceRole; member_count: number; sign_in_allowed: boolean }>>('my_workspaces');
  return (rows ?? []).map((r) => ({ id: r.id, name: r.name, role: r.role, memberCount: r.member_count, signInAllowed: r.sign_in_allowed }));
}

export async function listMyInvites(): Promise<Invite[]> {
  const rows = await rpc<Array<{ id: string; workspace_id: string; workspace_name: string; role: WorkspaceRole; invited_by_name: string | null; expires_at: string }>>('my_invites');
  return (rows ?? []).map((r) => ({
    id: r.id,
    workspaceId: r.workspace_id,
    workspaceName: r.workspace_name,
    role: r.role,
    invitedBy: r.invited_by_name ?? 'Someone',
    expiresAt: r.expires_at,
  }));
}

export function createWorkspace(name: string): Promise<string> {
  return rpc<string>('create_workspace', { p_name: name });
}

export function acceptInvite(inviteId: string): Promise<string> {
  return rpc<string>('accept_invite', { p_invite: inviteId });
}

export async function declineInvite(inviteId: string): Promise<void> {
  await rpc<null>('decline_invite', { p_invite: inviteId });
}

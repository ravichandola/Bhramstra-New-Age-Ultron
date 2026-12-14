import type { MemberRepository } from '../../application/ports';
import type { WorkspaceRole } from '../../domain/workspace';
import { check, type ClientProvider } from './client';

export function supabaseMemberRepository(db: ClientProvider): MemberRepository {
  return {
    async list(workspaceId) {
      const rows = check(await db().rpc('workspace_people', { p_workspace: workspaceId })) as Array<{
        user_id: string; display_name: string | null; email: string | null; avatar_url: string | null; role: WorkspaceRole;
        joined_at: string; last_sign_in_at: string | null; sign_in_methods: string[];
      }>;
      return (rows ?? []).map((r) => ({
        userId: r.user_id,
        name: r.display_name || r.email || 'Unnamed',
        email: r.email ?? '',
        avatarUrl: r.avatar_url,
        role: r.role,
        joinedAt: r.joined_at,
        lastSignInAt: r.last_sign_in_at,
        methods: r.sign_in_methods ?? [],
      }));
    },

    async pendingInvites(workspaceId) {
      const rows = check(
        await db().from('invites').select('id, email, role, created_at, expires_at')
          .eq('workspace_id', workspaceId).is('accepted_at', null).is('closed_at', null)
          .order('created_at', { ascending: false }),
      ) as Array<{ id: string; email: string; role: WorkspaceRole; created_at: string; expires_at: string }>;
      return (rows ?? []).map((r) => ({ id: r.id, email: r.email, role: r.role, createdAt: r.created_at, expiresAt: r.expires_at }));
    },

    async invite(workspaceId, emails, role) {
      const rows = check(await db().rpc('invite_members', { p_workspace: workspaceId, p_emails: emails, p_role: role })) as Array<{
        id: string; email: string; role: WorkspaceRole; created_at: string; expires_at: string;
      }> | null;
      return (rows ?? []).map((r) => ({ id: r.id, email: r.email, role: r.role, createdAt: r.created_at, expiresAt: r.expires_at }));
    },

    async emailInvites(workspaceId, inviteIds) {
      if (!inviteIds.length) return { status: 'sent', sent: [], skipped: [] };
      const { data, error } = await db().functions.invoke('send-invites', { body: { workspaceId, inviteIds } });
      if (error) {
        const response = (error as { context?: unknown }).context;
        if (response instanceof Response) {
          if (response.status === 404) return { status: 'off', message: 'Invite emails are not set up yet.' };
          try {
            const body = (await response.json()) as { message?: unknown };
            if (typeof body.message === 'string') return { status: 'failed', message: body.message };
          } catch {
            // Not JSON.
          }
        }
        return { status: 'failed', message: 'Could not reach the email service.' };
      }
      const body = (data ?? {}) as { status?: string; message?: string; sent?: string[]; skipped?: Array<{ reason: string }> };
      if (body.status === 'not_configured') return { status: 'off', message: body.message ?? 'Invite emails are not set up yet.' };
      if (body.status === 'sent') return { status: 'sent', sent: body.sent ?? [], skipped: (body.skipped ?? []).map((s) => s.reason) };
      return { status: 'failed', message: body.message ?? 'The email service gave an unexpected answer.' };
    },

    async revokeInvite(id) {
      check(await db().rpc('revoke_invite', { p_invite: id }));
    },

    async setRole(workspaceId, userId, role) {
      check(await db().rpc('set_member_role', { p_workspace: workspaceId, p_user: userId, p_role: role }));
    },

    async remove(workspaceId, userId) {
      check(await db().rpc('remove_member', { p_workspace: workspaceId, p_user: userId }));
    },

    async transferOwnership(workspaceId, userId) {
      check(await db().rpc('transfer_ownership', { p_workspace: workspaceId, p_user: userId }));
    },
  };
}

import type { CiTokenRepository } from '../../application/ports';
import { check, type ClientProvider } from './client';

export function supabaseCiTokenRepository(db: ClientProvider): CiTokenRepository {
  return {
    async list(workspaceId) {
      const rows = check(await db().rpc('list_ci_tokens', { p_workspace: workspaceId })) as Array<{
        id: string; name: string; hint: string; created_by_name: string | null; created_at: string; last_used_at: string | null; revoked_at: string | null;
      }> | null;
      return (rows ?? []).map((r) => ({
        id: r.id, name: r.name, hint: r.hint, createdBy: r.created_by_name, createdAt: r.created_at, lastUsedAt: r.last_used_at, revokedAt: r.revoked_at,
      }));
    },

    async create(workspaceId, name) {
      const rows = check(await db().rpc('create_ci_token', { p_workspace: workspaceId, p_name: name })) as Array<{ id: string; token: string }> | null;
      if (!rows?.[0]) throw new Error('Could not create the token. Try again.');
      return rows[0];
    },

    async revoke(workspaceId, id) {
      check(await db().rpc('revoke_ci_token', { p_workspace: workspaceId, p_id: id }));
    },
  };
}

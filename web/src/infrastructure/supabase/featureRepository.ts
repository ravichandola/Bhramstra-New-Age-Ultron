import type { FeatureRepository } from '../../application/ports';
import { check, type ClientProvider } from './client';

export function supabaseFeatureRepository(db: ClientProvider): FeatureRepository {
  return {
    async mine(workspaceId) {
      return (check(await db().rpc('my_features', { p_workspace: workspaceId })) as string[] | null) ?? [];
    },
    async access(workspaceId) {
      const rows = (check(await db().rpc('feature_access', { p_workspace: workspaceId })) as Array<{ userId: string; disabled: string[] }> | null) ?? [];
      return Object.fromEntries(rows.map((r) => [r.userId, r.disabled]));
    },
    async set(workspaceId, userId, feature, enabled) {
      check(await db().rpc('set_feature', { p_workspace: workspaceId, p_user: userId, p_feature: feature, p_enabled: enabled }));
    },
  };
}

import type { HostedAdminRepository } from '../../application/ports';
import type { DomainProof, HostedSecret, UsageDay } from '../../domain/hostedAdmin';
import { check, type ClientProvider } from './client';

type Json = Record<string, unknown>;
const rows = (data: unknown): Json[] => (Array.isArray(data) ? (data as Json[]) : []);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const nullable = (v: unknown): string | null => (typeof v === 'string' ? v : null);

export function supabaseHostedAdminRepository(db: ClientProvider): HostedAdminRepository {
  const rpc = async (fn: string, args: Record<string, unknown>): Promise<unknown> => check(await db().rpc(fn, args));
  const proof = (r: Json): DomainProof => ({
    id: text(r.id),
    host: text(r.host),
    status: (['pending', 'verified', 'failed', 'expired'].includes(text(r.status)) ? text(r.status) : 'pending') as DomainProof['status'],
    verifiedAt: nullable(r.verifiedAt),
    expiresAt: nullable(r.expiresAt),
    txtName: text(r.txtName),
    txtValue: text(r.txtValue),
    wellKnownUrl: text(r.wellKnownUrl),
    wellKnownBody: text(r.wellKnownBody),
  });

  return {
    async listSecrets(workspaceId, environmentId): Promise<HostedSecret[]> {
      // Only the listed fields are copied, so a value could not pass through even if the server sent one.
      return rows(await rpc('api_secret_list', { p_workspace: workspaceId, p_environment: environmentId })).map((r) => ({
        key: text(r.key),
        hasValue: r.hasValue === true,
        updatedAt: text(r.updatedAt),
        updatedByName: nullable(r.updatedByName),
      }));
    },
    async setSecret(workspaceId, environmentId, key, value) {
      await rpc('api_secret_set', { p_workspace: workspaceId, p_environment: environmentId, p_key: key, p_value: value });
    },
    async deleteSecret(workspaceId, environmentId, key) {
      await rpc('api_secret_delete', { p_workspace: workspaceId, p_environment: environmentId, p_key: key });
    },
    async usage(workspaceId, days = 30): Promise<UsageDay[]> {
      return rows(await rpc('api_usage_list', { p_workspace: workspaceId, p_days: days })).map((r) => ({
        day: text(r.day),
        sends: Number(r.sends) || 0,
        runSeconds: Number(r.runSeconds) || 0,
        storedBytes: Number(r.storedBytes) || 0,
      }));
    },
    async retentionDays(workspaceId) {
      return Number(await rpc('api_retention_get', { p_workspace: workspaceId })) || 0;
    },
    async setRetentionDays(workspaceId, days) {
      return Number(await rpc('api_retention_set', { p_workspace: workspaceId, p_days: days })) || 0;
    },
    async listDomains(workspaceId) {
      return rows(await rpc('api_domain_proof_list', { p_workspace: workspaceId })).map(proof);
    },
    async startDomainProof(workspaceId, host) {
      return proof((await rpc('api_domain_proof_start', { p_workspace: workspaceId, p_host: host })) as Json);
    },
    async removeDomain(workspaceId, host) {
      await rpc('api_domain_proof_remove', { p_workspace: workspaceId, p_host: host });
    },
  };
}

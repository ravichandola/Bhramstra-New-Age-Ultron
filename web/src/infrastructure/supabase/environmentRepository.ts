import { environmentSummarySchema, openedEnvironmentSchema, scanPayloadForSecrets } from '@bhramastra/api-contracts';
import type { EnvironmentRepository } from '../../application/ports';
import type { EnvironmentSaveOutcome, EnvironmentSummary, OpenedEnvironment } from '../../domain/environments';
import { check, type ClientProvider } from './client';

export function supabaseEnvironmentRepository(db: ClientProvider): EnvironmentRepository {
  const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => check(await db().rpc(fn, args)) as T;

  return {
    async list(workspaceId): Promise<EnvironmentSummary[]> {
      const rows = (await rpc<unknown>('api_environment_list', { p_workspace: workspaceId })) ?? [];
      return Array.isArray(rows) ? rows.map((row) => environmentSummarySchema.parse(row)) : [];
    },
    async get(workspaceId, id, revision): Promise<OpenedEnvironment> {
      const row = await rpc<unknown>('api_environment_get', {
        p_workspace: workspaceId,
        p_id: id,
        p_revision: revision ?? null,
      });
      return openedEnvironmentSchema.parse(row);
    },
    async save(workspaceId, input): Promise<EnvironmentSaveOutcome> {
      const scan = scanPayloadForSecrets(input.values, { source: 'environment' });
      if (!scan.allowed) {
        throw new Error(scan.findings.find((f) => f.action === 'block')?.message ?? 'Blocked possible secret.');
      }
      const result = await rpc<{ status: 'saved' | 'unchanged' | 'conflict'; environment?: unknown; head?: unknown }>(
        'api_environment_save',
        {
          p_workspace: workspaceId,
          p_id: input.id,
          p_name: input.name,
          p_runner: input.runner,
          p_allowed_hosts: input.allowedHosts,
          p_kind: input.kind,
          p_disposable: input.disposable,
          p_values: input.values,
          p_expected_revision: input.expectedRevision ?? null,
          ...(input.authProfiles === undefined ? {} : { p_auth_profiles: input.authProfiles }),
        },
      );
      if (result.status === 'conflict' && result.head) {
        return { status: 'conflict', head: openedEnvironmentSchema.parse(result.head) };
      }
      if (result.environment && (result.status === 'saved' || result.status === 'unchanged')) {
        return { status: result.status, environment: openedEnvironmentSchema.parse(result.environment) };
      }
      throw new Error('Something went wrong saving the environment. Try again in a moment.');
    },
    async remove(workspaceId, id) {
      await rpc('api_environment_delete', { p_workspace: workspaceId, p_id: id });
    },
  };
}

import { scanPayloadForSecrets, suiteDefinitionSchema } from '@bhramastra/api-contracts';
import type { ApiSuiteRepository } from '../../application/ports';
import type { ApiSuiteSaveOutcome, OpenedApiSuite } from '../../domain/apiSuites';
import { check, type ClientProvider } from './client';

type OpenedRow = Omit<OpenedApiSuite, 'definition'> & { definition: unknown };

/** A definition this Console cannot read (a newer format, or damaged) opens as null instead of failing the page. */
function opened(row: OpenedRow): OpenedApiSuite {
  const parsed = suiteDefinitionSchema.safeParse(row.definition);
  return { ...row, definition: parsed.success ? parsed.data : null };
}

function assertNoSecrets(definition: unknown): void {
  const result = scanPayloadForSecrets(definition, { source: 'suite' });
  if (!result.allowed) throw new Error(result.findings.find((f) => f.action === 'block')?.message ?? 'Blocked possible secret.');
}

export function supabaseApiSuiteRepository(db: ClientProvider): ApiSuiteRepository {
  const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => check(await db().rpc(fn, args)) as T;

  return {
    async list(workspaceId) {
      return (await rpc<Awaited<ReturnType<ApiSuiteRepository['list']>> | null>('api_suite_list', { p_workspace: workspaceId })) ?? [];
    },
    async open(workspaceId, id, revision) {
      return opened(await rpc<OpenedRow>('api_suite_open', { p_workspace: workspaceId, p_id: id, p_revision: revision ?? null }));
    },
    async create(workspaceId, name, definition) {
      assertNoSecrets(definition);
      return opened(await rpc<OpenedRow>('api_suite_create', { p_workspace: workspaceId, p_name: name, p_definition: definition }));
    },
    async save(workspaceId, id, definition, expectedRevision): Promise<ApiSuiteSaveOutcome> {
      assertNoSecrets(definition);
      const result = await rpc<{ status: 'saved' | 'unchanged' | 'conflict'; suite?: OpenedRow; head?: OpenedRow }>('api_suite_save', {
        p_workspace: workspaceId, p_id: id, p_definition: definition, p_expected_revision: expectedRevision,
      });
      if (result.status === 'conflict' && result.head) return { status: 'conflict', head: opened(result.head) };
      if (result.suite && (result.status === 'saved' || result.status === 'unchanged')) return { status: result.status, suite: opened(result.suite) };
      throw new Error('Something went wrong on the server. Try again in a moment.');
    },
    async approve(workspaceId, id, revision) {
      return opened(await rpc<OpenedRow>('api_suite_approve', { p_workspace: workspaceId, p_id: id, p_revision: revision }));
    },
    async rename(workspaceId, id, name) {
      await rpc('api_suite_rename', { p_workspace: workspaceId, p_id: id, p_name: name });
    },
    async remove(workspaceId, id) {
      await rpc('api_suite_delete', { p_workspace: workspaceId, p_id: id });
    },
    async revisions(workspaceId, id, before) {
      return (await rpc<Awaited<ReturnType<ApiSuiteRepository['revisions']>> | null>('api_suite_revisions', {
        p_workspace: workspaceId, p_id: id, p_before: before ?? null,
      })) ?? [];
    },
  };
}

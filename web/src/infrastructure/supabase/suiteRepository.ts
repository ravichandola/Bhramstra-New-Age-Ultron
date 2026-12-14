import type { SuiteRepository } from '../../application/ports';
import type { SharedSuite } from '../../domain/suite';
import { check, type ClientProvider } from './client';

interface SuiteRow {
  id: string;
  name: string;
  base_url: string | null;
  items: SharedSuite['items'] | null;
  login: SharedSuite['login'] | null;
  created_at: string;
  updated_at: string;
}

export function supabaseSuiteRepository(db: ClientProvider): SuiteRepository {
  const row = (workspaceId: string, s: { id: string; name: string; baseUrl: string; items: SharedSuite['items'] }) => ({
    workspace_id: workspaceId, id: s.id, name: s.name, base_url: s.baseUrl, items: s.items,
  });

  return {
    async list(workspaceId) {
      const rows = check(
        await db().from('suites').select('id, name, base_url, items, login, created_at, updated_at')
          .eq('workspace_id', workspaceId).is('deleted_at', null).order('name'),
      ) as SuiteRow[] | null;
      return (rows ?? []).map((r) => ({
        id: r.id,
        name: r.name,
        baseUrl: r.base_url ?? '',
        items: (r.items ?? []).map((i, n) => ({ ...i, order: i.order ?? n, mode: i.mode ?? 'isolated', enabled: i.enabled !== false })),
        ...(r.login ? { login: r.login } : {}),
        createdAt: Date.parse(r.created_at),
        updatedAt: r.updated_at,
      }));
    },

    async candidates(workspaceId) {
      const rows = check(
        await db().from('test_cases')
          .select('id, title, status, steps, recording_path, recorded:recording->session->>origin, published:published_snapshot->>revision')
          .eq('workspace_id', workspaceId).is('deleted_at', null).order('title'),
      ) as unknown as Array<{ id: string; title: string; status: string; steps: unknown; recording_path: string | null; recorded: string | null; published: string | null }> | null;
      return (rows ?? []).map((r) => {
        const usesBlocks = Array.isArray(r.steps) && r.steps.some((s) => !!(s as { blockId?: string }).blockId);
        return {
          id: r.id,
          title: r.title || 'Untitled test case',
          runnable: (r.status === 'approved' || !!r.published) && (!!r.recorded || !!r.recording_path || usesBlocks),
        };
      });
    },

    async create(workspaceId, suite) {
      check(await db().from('suites').insert(row(workspaceId, suite)));
    },

    async save(workspaceId, suite) {
      const saved = check(
        await db().from('suites').update(row(workspaceId, suite))
          .eq('workspace_id', workspaceId).eq('id', suite.id).eq('updated_at', suite.updatedAt).select('id'),
      ) as unknown[] | null;
      if (!saved?.length) throw new Error('Someone else changed this suite. Reload the page and make your change again.');
    },

    async remove(workspaceId, id) {
      check(await db().from('suites').update({ deleted_at: new Date().toISOString() }).eq('workspace_id', workspaceId).eq('id', id));
    },
  };
}

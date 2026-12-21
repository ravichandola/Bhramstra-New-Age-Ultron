import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import type { SavedRequestRepository, Services } from '../../application/ports';
import { ServicesProvider } from '../../application/services';
import type { OpenedRequest, RevisionSummary, SavedTree } from '../../domain/savedRequests';
import { FeedbackProvider } from '../../shared/feedback';

export const content = (url = 'https://api.test/items') => ({
  format: 1 as const,
  definition: {
    method: 'GET', url, query: [], headers: [], auth: { type: 'none' as const }, body: { kind: 'none' as const },
    settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 } },
    source: { kind: 'manual' as const },
  },
  variables: [],
});

export const opened = (over: Partial<OpenedRequest> = {}): OpenedRequest => ({
  id: 'r1', name: 'List items', folderId: 'f1', revision: 1, headRevision: 1, contentHash: 'h',
  createdAt: '2026-12-21T00:00:00Z', createdByName: 'Asha Rao', content: content(), ...over,
});

export const emptyTree: SavedTree = { folders: [], requests: [] };
export const sampleTree: SavedTree = {
  folders: [{ id: 'f1', parentId: null, name: 'Shop' }],
  requests: [{ id: 'r1', folderId: 'f1', name: 'List items', method: 'GET', revision: 1, updatedAt: '2026-12-21T00:00:00Z', updatedByName: 'Asha Rao' }],
};

/** A repository whose every call can be seen and answered by the test. */
export function fakeRepository(tree: SavedTree = emptyTree) {
  const repo = {
    tree: vi.fn(async () => tree),
    createFolder: vi.fn(async (_w: string, parentId: string | null, name: string) => ({ id: 'new-folder', parentId, name })),
    renameFolder: vi.fn(async () => undefined),
    deleteFolder: vi.fn(async () => 0),
    open: vi.fn(async (_w: string, _id: string, _revision?: number) => opened()),
    create: vi.fn(async (_w: string, folderId: string, name: string, c: unknown) => opened({ name, folderId, content: c as never })),
    save: vi.fn(async (_w: string, _id: string, c: unknown, expected: number) => ({
      status: 'saved' as const, request: opened({ revision: expected + 1, headRevision: expected + 1, content: c as never }),
    })),
    rename: vi.fn(async () => undefined),
    move: vi.fn(async () => undefined),
    duplicate: vi.fn(async () => opened({ id: 'r2', name: 'copy' })),
    remove: vi.fn(async () => undefined),
    revisions: vi.fn(async (_w: string, _id: string, _before?: number): Promise<RevisionSummary[]> => []),
  } satisfies SavedRequestRepository;
  return repo;
}

export function renderWithServices(ui: ReactNode, repo: SavedRequestRepository) {
  const services = { savedRequests: repo } as unknown as Services;
  return render(<ServicesProvider services={services}><FeedbackProvider>{ui}</FeedbackProvider></ServicesProvider>);
}

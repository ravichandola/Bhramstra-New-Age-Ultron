import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedRequestContent } from '@bhramastra/api-contracts';
import type { SavedRequestRepository, Services, SpecHubRepository } from '../../application/ports';
import { ServicesProvider } from '../../application/services';
import { toSpecSummary, type SpecDocument } from '../../domain/specHub';
import { FeedbackProvider } from '../../shared/feedback';
import { SpecHubPage } from './SpecHubPage';

function makeSpecHubStub(): SpecHubRepository {
  const docs = new Map<string, SpecDocument>();
  return {
    list: async (workspaceId) => [...docs.values()].filter((d) => d.workspaceId === workspaceId).map(toSpecSummary),
    get: async (_workspaceId, id) => docs.get(id) ?? null,
    create: async (workspaceId, input) => {
      const id = `spec-${docs.size + 1}`;
      const now = new Date().toISOString();
      const doc: SpecDocument = {
        id,
        workspaceId,
        title: input.title,
        updatedAt: now,
        revisions: [{
          revision: 1,
          version: input.snapshot.version,
          contentHash: input.contentHash,
          format: input.format,
          note: input.note ?? '',
          operationCount: input.snapshot.operations.length,
          errorCount: input.validation.errors,
          warningCount: input.validation.warnings,
          createdAt: now,
          createdByName: input.createdByName ?? null,
          source: input.source,
          snapshot: input.snapshot,
          validation: input.validation,
        }],
      };
      docs.set(id, doc);
      return doc;
    },
    saveRevision: async (_workspaceId, id, input) => {
      const existing = docs.get(id)!;
      const nextRev = existing.revisions.length + 1;
      const now = new Date().toISOString();
      const updated: SpecDocument = {
        ...existing,
        updatedAt: now,
        revisions: [
          ...existing.revisions,
          {
            revision: nextRev,
            version: input.snapshot.version,
            contentHash: input.contentHash,
            format: input.format,
            note: input.note ?? '',
            operationCount: input.snapshot.operations.length,
            errorCount: input.validation.errors,
            warningCount: input.validation.warnings,
            createdAt: now,
            createdByName: input.createdByName ?? null,
            source: input.source,
            snapshot: input.snapshot,
            validation: input.validation,
          },
        ],
      };
      docs.set(id, updated);
      return updated;
    },
    rename: async (_workspaceId, id, title) => {
      const existing = docs.get(id);
      if (existing) docs.set(id, { ...existing, title });
    },
    remove: async (_workspaceId, id) => {
      docs.delete(id);
    },
  };
}

function makeSavedRequestsStub(): SavedRequestRepository & { created: Array<{ name: string; content: SavedRequestContent }> } {
  const created: Array<{ name: string; content: SavedRequestContent }> = [];
  const loginReqContent: SavedRequestContent = {
    format: 1,
    definition: {
      method: 'POST',
      url: '{{baseUrl}}/api/login',
      query: [],
      headers: [],
      auth: { type: 'none' },
      body: { kind: 'raw', mime: 'application/json', text: '{"email":"qa@example.com","password":""}' },
      settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5000, headersMs: 15000, totalMs: 30000 } },
    },
    variables: [{ key: 'baseUrl', value: 'https://api.example.com' }],
    assertions: [{ type: 'jsonPath', path: '$.userId', op: 'exists' }],
  };

  return {
    created,
    tree: vi.fn().mockResolvedValue({
      folders: [{ id: 'folder-1', parentId: null, name: 'Auth' }],
      requests: [{ id: 'req-1', folderId: 'folder-1', name: 'Login smoke', method: 'POST', revision: 1, updatedAt: '2026-12-22T00:00:00Z', updatedByName: 'Ravi' }],
    }),
    createFolder: vi.fn().mockResolvedValue({ id: 'folder-gen', parentId: null, name: 'Generated' }),
    renameFolder: vi.fn(),
    deleteFolder: vi.fn(),
    open: vi.fn().mockResolvedValue({
      id: 'req-1',
      name: 'Login smoke',
      folderId: 'folder-1',
      revision: 1,
      headRevision: 1,
      contentHash: 'abc',
      createdAt: '2026-12-22T00:00:00Z',
      createdByName: 'Ravi',
      content: loginReqContent,
    }),
    create: vi.fn().mockImplementation(async (_ws, _folder, name, content) => {
      created.push({ name, content });
      return {
        id: `new-${created.length}`,
        name,
        folderId: 'folder-gen',
        revision: 1,
        headRevision: 1,
        contentHash: 'def',
        createdAt: '2026-12-22T00:00:00Z',
        createdByName: 'Ravi',
        content,
      };
    }),
    save: vi.fn(),
    rename: vi.fn(),
    move: vi.fn(),
    duplicate: vi.fn(),
    remove: vi.fn(),
    revisions: vi.fn().mockResolvedValue([]),
  };
}

describe('SpecHubPage', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('creates starter blueprint, edits userId -> customerId, detects breaking impact, and generates tests', async () => {
    const user = userEvent.setup();
    const savedRequests = makeSavedRequestsStub();
    const services = {
      specHub: makeSpecHubStub(),
      savedRequests,
    } as unknown as Services;

    render(
      <ServicesProvider services={services}>
        <FeedbackProvider>
          <SpecHubPage
            workspace={{ id: 'ws-1', name: 'QA Team', role: 'admin', region: 'global' } as never}
            me={{ id: 'u-1', name: 'Ravi', email: 'ravi@example.com' } as never}
            reloadWorkspaces={async () => {}}
            go={() => {}}
            workbench={{ access: { state: 'ready', enabled: true }, reload: () => {}, save: async () => {} }}
          />
        </FeedbackProvider>
      </ServicesProvider>,
    );

    // 1. Empty state -> create starter /api/login blueprint
    expect(await screen.findByText('No API specifications yet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Starter blueprint' }));

    expect(await screen.findByText('/api/login')).toBeInTheDocument();
    expect(screen.getByText(/Contract validation passed/i)).toBeInTheDocument();

    // 2. Editor -> rename userId -> customerId and save Rev 2
    await user.click(screen.getByRole('tab', { name: 'Editor' }));
    const fieldInput = await screen.findByDisplayValue('userId');
    await user.clear(fieldInput);
    await user.type(fieldInput, 'customerId');
    await user.type(screen.getByLabelText('Revision note'), 'Renamed userId to customerId');
    await user.click(screen.getByRole('button', { name: 'Save new revision' }));

    expect(await screen.findByText(/Rev 2 \/ 2/i)).toBeInTheDocument();

    // 3. Compare & Impact -> detects breaking rename and impacted Login smoke request
    await user.click(screen.getByRole('tab', { name: 'Compare & Impact' }));
    expect(await screen.findByText(/breaking change detected/i)).toBeInTheDocument();
    expect(screen.getAllByText(/appears renamed to "customerId"/i).length).toBeGreaterThanOrEqual(1);
    await waitFor(() => {
      expect(screen.getByText('Login smoke')).toBeInTheDocument();
    });
    expect(screen.getByText(/Assertion checks JSONPath "\$\.userId"/i)).toBeInTheDocument();

    // 4. Generate Tests -> saves runnable drafts into savedRequests
    await user.click(screen.getByRole('tab', { name: 'Generate Tests' }));
    const saveBtn = await screen.findByRole('button', { name: /Save \d+ test/i });
    await user.click(saveBtn);

    await waitFor(() => {
      expect(savedRequests.created.length).toBeGreaterThanOrEqual(2);
    });
    expect(screen.getByText(/Credential fields were kept empty/i)).toBeInTheDocument();
  });
});

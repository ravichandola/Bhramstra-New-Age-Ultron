import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { GitRepository } from '@bhramastra/api-contracts';
import type { NativeGitRepository, SavedRequestRepository, Services } from '../../application/ports';
import { ServicesProvider } from '../../application/services';
import { FeedbackProvider } from '../../shared/feedback';
import { NativeGitPage } from './NativeGitPage';

function makeNativeGitStub(): NativeGitRepository {
  const store = new Map<string, GitRepository>();
  return {
    load: async (workspaceId) => store.get(workspaceId) ?? null,
    save: async (workspaceId, repo) => {
      store.set(workspaceId, repo);
      return repo;
    },
    initStarter: async (workspaceId, authorName, authorEmail) => {
      const { createStarterRepository } = await import('@bhramastra/api-core');
      const starter = createStarterRepository(workspaceId, authorName, authorEmail);
      store.set(workspaceId, starter);
      return starter;
    },
    reset: async (workspaceId, authorName, authorEmail) => {
      const { createStarterRepository } = await import('@bhramastra/api-core');
      const starter = createStarterRepository(workspaceId, authorName, authorEmail);
      store.set(workspaceId, starter);
      return starter;
    },
  };
}

function renderPage(servicesOverride?: Partial<Services>) {
  const savedRequests: SavedRequestRepository = {
    tree: vi.fn(async () => ({ folders: [], requests: [] })),
    open: vi.fn(),
    createFolder: vi.fn(),
    renameFolder: vi.fn(),
    deleteFolder: vi.fn(),
    create: vi.fn(),
    save: vi.fn(),
    rename: vi.fn(),
    move: vi.fn(),
    duplicate: vi.fn(),
    remove: vi.fn(),
    revisions: vi.fn(async () => []),
  };
  const services = {
    nativeGit: makeNativeGitStub(),
    savedRequests,
    ...servicesOverride,
  } as unknown as Services;

  return render(
    <ServicesProvider services={services}>
      <FeedbackProvider>
        <NativeGitPage
          workspace={{ id: 'ws-1', name: 'QA Workspace', role: 'owner', createdAt: '2026-12-22T00:00:00Z' } as never}
          me={{ id: 'u-1', name: 'Ravi', email: 'ravi@example.com' }}
          reloadWorkspaces={async () => {}}
          go={() => {}}
          workbench={{
            access: { state: 'ready', enabled: true },
            reload: () => {},
            save: async () => {},
          }}
        />
      </FeedbackProvider>
    </ServicesProvider>,
  );
}

describe('NativeGitPage', () => {
  it('supports initializing a repo, branching, editing, committing, PR review, merge pipeline, and remote setup', async () => {
    const user = userEvent.setup();
    renderPage();

    // 1. Initialize starter repository
    const initBtn = await screen.findByRole('button', { name: /Initialize starter repository/i });
    await user.click(initBtn);

    await waitFor(() => {
      expect(screen.getByText(/requests\/auth\/login\.yaml/)).toBeInTheDocument();
    });

    // 2. Create feature branch
    await user.click(screen.getByRole('tab', { name: 'Branches' }));
    await user.type(screen.getByLabelText('New branch name'), 'feature/login-test-update');
    await user.click(screen.getByRole('button', { name: /Create branch/i }));
    await waitFor(() => {
      expect(screen.getByText(/Active:/)).toBeInTheDocument();
    });

    // 3. Edit Login API YAML and commit
    await user.click(screen.getByRole('tab', { name: 'Files & Changes' }));
    await user.click(screen.getByText(/requests\/auth\/login\.yaml/));
    const editor = await screen.findByLabelText(/Editor for bhramastra-api\/requests\/auth\/login\.yaml/i);
    await user.clear(editor);
    await user.type(editor, 'name: Login API\nmethod: POST\nurl: "{{{{baseUrl}}}}/api/v1/auth/login"\nassertions:\n  - type: status\n    expected: 200\n');
    await user.type(screen.getByLabelText('Commit message'), 'Update Login API assertions');
    await user.click(screen.getByRole('button', { name: /Commit to feature\/login-test-update/i }));

    await waitFor(() => {
      expect(screen.getByText(/Working tree clean/i)).toBeInTheDocument();
    });

    // 4. Compare branches shows change
    await user.click(screen.getByRole('tab', { name: 'Compare' }));
    await user.click(screen.getByRole('combobox', { name: 'Comparison mode' }));
    await user.click(await screen.findByRole('option', { name: 'Branch vs branch' }));
    expect(await screen.findByText(/1 modified/i)).toBeInTheDocument();

    // 5. Raise PR, approve, merge, and verify post-merge pipeline runs
    await user.click(screen.getByRole('tab', { name: 'Pull Requests' }));
    await user.click(screen.getByRole('button', { name: /New Pull Request/i }));
    await user.type(screen.getByLabelText('Pull Request title'), 'Login API test update');
    await user.click(screen.getByRole('button', { name: /Raise Pull Request/i }));

    expect(await screen.findByRole('heading', { name: /#1 Login API test update/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Approve$/i }));
    await waitFor(() => {
      expect(screen.getAllByText(/^Approved$/).length).toBeGreaterThanOrEqual(1);
    });

    await user.click(screen.getByRole('button', { name: /Merge Pull Request/i }));
    await user.click(await screen.findByRole('button', { name: /Merge & run pipeline/i }));

    await waitFor(() => {
      expect(screen.getByText(/Post-merge/)).toBeInTheDocument();
    });

    // 6. Check History tab shows merge commit
    await user.click(screen.getByRole('tab', { name: 'History & Rollback' }));
    expect(await screen.findByRole('heading', { name: /Merge PR #1/ })).toBeInTheDocument();

    // 7. Remotes tab auto-parses GitHub URL
    await user.click(screen.getByRole('tab', { name: 'Remotes' }));
    await user.type(screen.getByLabelText(/Repository URL/i), 'https://github.com/acme/api-tests.git');
    await user.click(screen.getByRole('button', { name: /Auto-fill from URL/i }));
    expect(screen.getByLabelText(/Owner \/ Organization/i)).toHaveValue('acme');
    expect(screen.getByLabelText(/Repository name/i)).toHaveValue('api-tests');
  });
});

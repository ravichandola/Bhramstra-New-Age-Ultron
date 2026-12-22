import type { GitRepository } from '@bhramastra/api-contracts';
import { createStarterRepository } from '@bhramastra/api-core';
import type { NativeGitRepository } from '../../application/ports';

const STORAGE_PREFIX = 'bhramastra-native-git:v1:';

function storageKey(workspaceId: string): string {
  return `${STORAGE_PREFIX}${workspaceId}`;
}

function readRepo(workspaceId: string): GitRepository | null {
  try {
    const raw = globalThis.localStorage.getItem(storageKey(workspaceId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GitRepository;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.branches) || !Array.isArray(parsed.commits)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeRepo(workspaceId: string, repo: GitRepository): void {
  try {
    globalThis.localStorage.setItem(storageKey(workspaceId), JSON.stringify(repo));
  } catch {
    throw new Error('Browser storage is full. Export the repository or clear older history and try again.');
  }
}

/**
 * Browser-durable Native Git repository scoped per workspace (`localStorage`).
 * Implements the `NativeGitRepository` port so a server/companion-backed Git adapter can replace it later.
 * Access tokens are NEVER stored here — they stay in session memory only.
 */
export function createLocalNativeGitRepository(): NativeGitRepository {
  return {
    async load(workspaceId) {
      return readRepo(workspaceId);
    },

    async save(workspaceId, repo) {
      const next: GitRepository = {
        ...repo,
        workspaceId,
        updatedAt: new Date().toISOString(),
      };
      writeRepo(workspaceId, next);
      return next;
    },

    async initStarter(workspaceId, authorName, authorEmail) {
      const existing = readRepo(workspaceId);
      if (existing) return existing;
      const starter = createStarterRepository(workspaceId, authorName, authorEmail);
      writeRepo(workspaceId, starter);
      return starter;
    },

    async reset(workspaceId, authorName, authorEmail) {
      const starter = createStarterRepository(workspaceId, authorName, authorEmail);
      writeRepo(workspaceId, starter);
      return starter;
    },
  };
}

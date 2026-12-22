import { MOCK_SERVER_LIMITS, type MockHistoryEntry, type MockServerConfig, type SimulatorEnvironment } from '@bhramastra/api-contracts';
import type { MockServerRepository, SimulatorRepository } from '../../application/ports';

const MOCK_PREFIX = 'bhramastra-mock-servers:v1:';
const MOCK_HISTORY_PREFIX = 'bhramastra-mock-history:v1:';
const SIM_PREFIX = 'bhramastra-simulator:v1:';
const SIM_HISTORY_PREFIX = 'bhramastra-sim-history:v1:';

function readArray<T>(key: string): T[] {
  try {
    const raw = globalThis.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeArray<T>(key: string, items: T[]): void {
  try {
    globalThis.localStorage.setItem(key, JSON.stringify(items));
  } catch {
    throw new Error('Browser storage is full. Clear older mock servers or request history and try again.');
  }
}

/** Browser-durable localStorage repository for Mock Servers (scoped per workspace). */
export function createLocalMockServerRepository(): MockServerRepository {
  return {
    async list(workspaceId) {
      return readArray<MockServerConfig>(`${MOCK_PREFIX}${workspaceId}`)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    async save(workspaceId, server) {
      const updated: MockServerConfig = { ...server, workspaceId, updatedAt: new Date().toISOString() };
      const all = readArray<MockServerConfig>(`${MOCK_PREFIX}${workspaceId}`);
      const idx = all.findIndex((s) => s.id === updated.id);
      if (idx >= 0) all[idx] = updated;
      else all.unshift(updated);
      writeArray(`${MOCK_PREFIX}${workspaceId}`, all);
      return updated;
    },
    async remove(workspaceId, serverId) {
      const next = readArray<MockServerConfig>(`${MOCK_PREFIX}${workspaceId}`).filter((s) => s.id !== serverId);
      writeArray(`${MOCK_PREFIX}${workspaceId}`, next);
      try {
        globalThis.localStorage.removeItem(`${MOCK_HISTORY_PREFIX}${workspaceId}:${serverId}`);
      } catch {
        // Ignore cleanup errors.
      }
    },
    async history(workspaceId, serverId) {
      return readArray<MockHistoryEntry>(`${MOCK_HISTORY_PREFIX}${workspaceId}:${serverId}`);
    },
    async saveHistory(workspaceId, serverId, entries) {
      writeArray(
        `${MOCK_HISTORY_PREFIX}${workspaceId}:${serverId}`,
        entries.slice(0, MOCK_SERVER_LIMITS.maxHistoryEntries),
      );
    },
  };
}

/** Browser-durable localStorage repository for Multi-service Simulator environments. */
export function createLocalSimulatorRepository(): SimulatorRepository {
  return {
    async list(workspaceId) {
      return readArray<SimulatorEnvironment>(`${SIM_PREFIX}${workspaceId}`)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    async save(workspaceId, env) {
      const updated: SimulatorEnvironment = { ...env, workspaceId, updatedAt: new Date().toISOString() };
      const all = readArray<SimulatorEnvironment>(`${SIM_PREFIX}${workspaceId}`);
      const idx = all.findIndex((e) => e.id === updated.id);
      if (idx >= 0) all[idx] = updated;
      else all.unshift(updated);
      writeArray(`${SIM_PREFIX}${workspaceId}`, all);
      return updated;
    },
    async remove(workspaceId, envId) {
      const next = readArray<SimulatorEnvironment>(`${SIM_PREFIX}${workspaceId}`).filter((e) => e.id !== envId);
      writeArray(`${SIM_PREFIX}${workspaceId}`, next);
      try {
        globalThis.localStorage.removeItem(`${SIM_HISTORY_PREFIX}${workspaceId}:${envId}`);
      } catch {
        // Ignore cleanup errors.
      }
    },
    async history(workspaceId, envId) {
      return readArray<MockHistoryEntry>(`${SIM_HISTORY_PREFIX}${workspaceId}:${envId}`);
    },
    async saveHistory(workspaceId, envId, entries) {
      writeArray(
        `${SIM_HISTORY_PREFIX}${workspaceId}:${envId}`,
        entries.slice(0, MOCK_SERVER_LIMITS.maxHistoryEntries),
      );
    },
  };
}

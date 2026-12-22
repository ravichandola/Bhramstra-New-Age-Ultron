import { SPEC_HUB_LIMITS } from '@bhramastra/api-contracts';
import type { SpecHubRepository } from '../../application/ports';
import { toSpecSummary, type SpecDocument, type SpecRevision } from '../../domain/specHub';

const STORAGE_PREFIX = 'bhramastra-spec-hub:v1:';

function storageKey(workspaceId: string): string {
  return `${STORAGE_PREFIX}${workspaceId}`;
}

function makeId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `spec-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function readAll(workspaceId: string): SpecDocument[] {
  try {
    const raw = globalThis.localStorage.getItem(storageKey(workspaceId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as SpecDocument[];
  } catch {
    return [];
  }
}

function writeAll(workspaceId: string, docs: SpecDocument[]): void {
  try {
    globalThis.localStorage.setItem(storageKey(workspaceId), JSON.stringify(docs));
  } catch {
    throw new Error('Browser storage is full. Delete an older specification or revision and try again.');
  }
}

function buildRevision(
  revision: number,
  input: Parameters<SpecHubRepository['create']>[1],
): SpecRevision {
  return {
    revision,
    version: input.snapshot.version,
    contentHash: input.contentHash,
    format: input.format,
    note: (input.note ?? '').trim().slice(0, SPEC_HUB_LIMITS.maxNoteChars),
    operationCount: input.snapshot.operations.length,
    errorCount: input.validation.errors,
    warningCount: input.validation.warnings,
    createdAt: new Date().toISOString(),
    createdByName: input.createdByName ?? null,
    source: input.source,
    snapshot: input.snapshot,
    validation: input.validation,
  };
}

/**
 * Browser-durable Spec Hub storage scoped per workspace (`localStorage`).
 * Implements the `SpecHubRepository` port so a Supabase-backed team adapter can replace it cleanly later.
 */
export function createLocalSpecHubRepository(): SpecHubRepository {
  return {
    async list(workspaceId) {
      return readAll(workspaceId)
        .filter((doc) => doc.revisions.length > 0)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map(toSpecSummary);
    },

    async get(workspaceId, specId) {
      return readAll(workspaceId).find((doc) => doc.id === specId) ?? null;
    },

    async create(workspaceId, input) {
      const docs = readAll(workspaceId);
      const now = new Date().toISOString();
      const firstRev = buildRevision(1, input);
      const doc: SpecDocument = {
        id: makeId(),
        workspaceId,
        title: (input.title.trim() || input.snapshot.title || 'Untitled API').slice(0, SPEC_HUB_LIMITS.maxTitleChars),
        revisions: [firstRev],
        updatedAt: now,
      };
      docs.unshift(doc);
      writeAll(workspaceId, docs);
      return doc;
    },

    async saveRevision(workspaceId, specId, input) {
      const docs = readAll(workspaceId);
      const index = docs.findIndex((d) => d.id === specId);
      if (index < 0) throw new Error('Specification not found.');
      const existing = docs[index]!;
      const latest = existing.revisions[existing.revisions.length - 1];
      if (latest && latest.contentHash === input.contentHash && (!input.note || input.note.trim() === latest.note)) {
        return existing;
      }
      const nextRevNumber = (latest?.revision ?? 0) + 1;
      const nextRev = buildRevision(nextRevNumber, { ...input, title: existing.title });
      const revisions = [...existing.revisions, nextRev].slice(-SPEC_HUB_LIMITS.maxRevisions);
      const updated: SpecDocument = {
        ...existing,
        title: (input.snapshot.title || existing.title).slice(0, SPEC_HUB_LIMITS.maxTitleChars),
        revisions,
        updatedAt: nextRev.createdAt,
      };
      docs[index] = updated;
      writeAll(workspaceId, docs);
      return updated;
    },

    async rename(workspaceId, specId, title) {
      const cleaned = title.trim().slice(0, SPEC_HUB_LIMITS.maxTitleChars);
      if (!cleaned) throw new Error('Enter a specification name.');
      const docs = readAll(workspaceId);
      const index = docs.findIndex((d) => d.id === specId);
      if (index < 0) throw new Error('Specification not found.');
      docs[index] = { ...docs[index]!, title: cleaned, updatedAt: new Date().toISOString() };
      writeAll(workspaceId, docs);
    },

    async remove(workspaceId, specId) {
      const docs = readAll(workspaceId).filter((d) => d.id !== specId);
      writeAll(workspaceId, docs);
    },
  };
}

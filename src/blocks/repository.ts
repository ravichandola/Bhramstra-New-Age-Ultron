import { db } from '../storage/db';
import type { ReusableBlock } from './types';

/** Where blocks are kept. The store depends on this, not on Dexie, so tests and other storage can stand in. */
export interface BlockRepository {
  list(): Promise<ReusableBlock[]>;
  get(id: string): Promise<ReusableBlock | undefined>;
  put(block: ReusableBlock): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Blocks in the panel's IndexedDB (Dexie table `blocks`, version 11). */
export const dexieBlockRepository: BlockRepository = {
  list: () => db.blocks.toArray(),
  get: (id) => db.blocks.get(id),
  put: async (block) => {
    await db.blocks.put(block);
  },
  remove: (id) => db.blocks.delete(id),
};

/** Blocks kept in memory only, for tests. */
export function memoryBlockRepository(initial: readonly ReusableBlock[] = []): BlockRepository {
  const rows = new Map(initial.map((b) => [b.id, structuredClone(b)]));
  return {
    list: async () => [...rows.values()].map((b) => structuredClone(b)),
    get: async (id) => (rows.has(id) ? structuredClone(rows.get(id)!) : undefined),
    put: async (block) => {
      rows.set(block.id, structuredClone(block));
    },
    remove: async (id) => {
      rows.delete(id);
    },
  };
}

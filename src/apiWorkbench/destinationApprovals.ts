import { parseHttpUrl } from '@bhramastra/api-contracts';

export const APPROVALS_KEY = 'bhramastra:workbench:destinations';
export const MAX_APPROVALS = 500;

export interface DestinationApproval {
  userId: string;
  /** A canonical HTTP(S) origin. Never a path or query, which can hold secrets. */
  origin: string;
  approvedAt: number;
}

export interface ApprovalStore {
  v: 1;
  items: DestinationApproval[];
}

const EMPTY: ApprovalStore = { v: 1, items: [] };

/** Reads what storage holds. Anything malformed counts as empty, so the person is asked again. */
export function parseApprovals(value: unknown): ApprovalStore {
  if (typeof value !== 'object' || value === null || (value as { v?: unknown }).v !== 1) return EMPTY;
  const raw = (value as { items?: unknown }).items;
  if (!Array.isArray(raw)) return EMPTY;
  const items: DestinationApproval[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const { userId, origin, approvedAt } = item as Record<string, unknown>;
    if (typeof userId !== 'string' || !userId || typeof origin !== 'string' || typeof approvedAt !== 'number') continue;
    if (parseHttpUrl(origin)?.origin !== origin) continue;
    items.push({ userId, origin, approvedAt });
  }
  return { v: 1, items: items.slice(-MAX_APPROVALS) };
}

export function isApproved(store: ApprovalStore, userId: string, origin: string): boolean {
  return store.items.some((item) => item.userId === userId && item.origin === origin);
}

/** Adds an approval (or refreshes its time). The oldest items go first when the list is full. */
export function withApproval(store: ApprovalStore, userId: string, origin: string, now: number): ApprovalStore {
  if (parseHttpUrl(origin)?.origin !== origin) throw new TypeError('Expected a canonical HTTP(S) origin.');
  const items = [...withoutApproval(store, userId, origin).items, { userId, origin, approvedAt: now }];
  return { v: 1, items: items.slice(-MAX_APPROVALS) };
}

export function withoutApproval(store: ApprovalStore, userId: string, origin: string): ApprovalStore {
  return { v: 1, items: store.items.filter((item) => !(item.userId === userId && item.origin === origin)) };
}

export function approvedOriginsFor(store: ApprovalStore, userId: string): string[] {
  return store.items.filter((item) => item.userId === userId).map((item) => item.origin);
}

/** Storage adapter. Writes go one at a time, so two quick approvals cannot overwrite each other. */
export function createApprovalStorage(area: Pick<chrome.storage.StorageArea, 'get' | 'set'> = chrome.storage.local) {
  let writes: Promise<unknown> = Promise.resolve();

  async function read(): Promise<ApprovalStore> {
    return parseApprovals((await area.get(APPROVALS_KEY))[APPROVALS_KEY]);
  }

  function update(change: (store: ApprovalStore) => ApprovalStore): Promise<ApprovalStore> {
    const run = writes.then(async () => {
      const next = change(await read());
      await area.set({ [APPROVALS_KEY]: next });
      return next;
    });
    writes = run.catch(() => {});
    return run;
  }

  return {
    read,
    approve: (userId: string, origin: string, now = Date.now()) => update((s) => withApproval(s, userId, origin, now)),
    remove: (userId: string, origin: string) => update((s) => withoutApproval(s, userId, origin)),
  };
}

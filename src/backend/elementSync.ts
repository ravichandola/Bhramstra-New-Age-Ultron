import type { SharedElement } from '../elements/types';
import type { LocatorPlan } from '../locators/types';
import { db } from '../storage/db';
import { redactElementForUpload } from './redactForUpload';
import { enqueueShared, shareTarget } from './shareTarget';
import type { Row, TableAdapter } from './sync';

/**
 * The element library shared per workspace (`shared_elements`).
 *
 * Elements made by linking are sent with `add`: the server keeps the copy it already has, so a computer that links
 * the same button later (same id, see linkElements) does not overwrite a teammate's choice of locator. A person's
 * edit (rename, another candidate, an accepted heal) is an `upsert`: last write wins, like suites.
 */

const ms = (value: unknown) => (typeof value === 'string' ? Date.parse(value) : undefined);

export function elementToRow(element: SharedElement, workspaceId: string): Row {
  const e = redactElementForUpload(element);
  return { workspace_id: workspaceId, id: e.id, name: e.name, origin: e.origin, locator: e.locator, selector: e.selector, frame_selector: e.frameSelector ?? null };
}

export function elementFromRow(row: Row): SharedElement {
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    origin: String(row.origin ?? ''),
    locator: row.locator as LocatorPlan,
    selector: String(row.selector ?? ''),
    ...(row.frame_selector ? { frameSelector: String(row.frame_selector) } : {}),
    updatedAt: ms(row.updated_at) ?? Date.now(),
    workspaceId: String(row.workspace_id),
  };
}

const ofOpenWorkspace = (elements: readonly SharedElement[]) => {
  const target = shareTarget();
  return target ? elements.filter((e) => e.workspaceId === target.workspaceId) : [];
};

/** Queue elements made by linking for the open workspace; the server keeps any copy it already has. */
export async function shareNewElements(elements: readonly SharedElement[]): Promise<void> {
  const shared = ofOpenWorkspace(elements);
  if (shared.length) await enqueueShared({ table: 'shared_elements', key: shared[0]!.id, op: 'add', payload: shared });
}

/** Queue a person's change to an element of the open workspace. */
export async function shareElementChange(element: SharedElement): Promise<void> {
  if (ofOpenWorkspace([element]).length) await enqueueShared({ table: 'shared_elements', key: element.id, op: 'upsert', payload: element });
}

export function elementAdapter(afterApply: () => Promise<void>): TableAdapter {
  return {
    table: 'shared_elements',

    async push(client, entry) {
      const rows = (entry.payload as SharedElement[]).map((e) => elementToRow(e, entry.workspaceId));
      return (await client.rpc('add_shared_elements', { p_workspace: entry.workspaceId, p_elements: rows })) as Row[];
    },

    async pushBatch(client, entries) {
      const rows = entries.map((entry) => ({
        ...elementToRow(entry.payload as SharedElement, entry.workspaceId),
        deleted_at: entry.op === 'tombstone' ? new Date().toISOString() : null,
      }));
      return client.upsert('shared_elements', rows);
    },

    async applyRemote(rows, ctx) {
      let changed = false;
      for (const row of rows) {
        const id = String(row.id);
        if (ctx.pending.has(id)) continue;
        const local = await db.elements.get(id);
        if (local && local.workspaceId !== ctx.workspaceId) continue;
        if (row.deleted_at) {
          if (local) await db.elements.delete(id);
          changed ||= !!local;
          continue;
        }
        await db.elements.put(elementFromRow(row));
        changed = true;
      }
      if (changed) await afterApply();
    },

    async onRejected() {
      await afterApply();
    },
  };
}

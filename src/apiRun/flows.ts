/**
 * Create, read, update, delete as one journey, built from the cases of a suite. Pure: the runner sends it.
 */
import type { ApiSuiteItem } from './types';

export interface FlowStep {
  label: string;
  item: ApiSuiteItem;
  /** Signed in as the second user. */
  actor?: 'other';
  expectStatus?: string;
  /** The fields of this request body must come back in the answer. */
  echoes?: unknown;
  /** Makes a record, so its id is remembered and the record removed afterwards. */
  creates?: boolean;
  removes?: boolean;
  /** Only that the server does not fail. */
  robust?: boolean;
}

export interface Flow {
  id: string;
  title: string;
  /** The `{name}` of the record in the paths, such as orderId. */
  idName: string;
  steps: FlowStep[];
  remove?: ApiSuiteItem;
}

export function buildFlows(items: readonly ApiSuiteItem[], withOtherUser: boolean): Flow[] {
  const main = items.filter((i) => i.kind === 'happy');
  return main
    .filter((i) => i.method === 'POST')
    .flatMap((create): Flow[] => {
      const collection = create.path.replace(/\/$/, '');
      const one = (method: string) =>
        main.find((i) => i.method === method && i.path.startsWith(`${collection}/`) && /^\{[\w.-]+\}$/.test(i.path.slice(collection.length + 1)));
      const read = one('GET');
      const update = one('PUT') ?? one('PATCH');
      const remove = one('DELETE');
      const anyOfThem = read ?? update ?? remove;
      if (!anyOfThem) return [];
      const idName = anyOfThem.path.slice(collection.length + 2, -1);
      const steps: FlowStep[] = [{ label: 'create', item: create, creates: true }];
      if (read) steps.push({ label: 'read what was created', item: read, echoes: create.body });
      if (read && withOtherUser) steps.push({ label: 'another user cannot read it', item: read, actor: 'other', expectStatus: '403,404' });
      steps.push({ label: 'creating the same again does not break', item: create, creates: true, robust: true });
      if (update) {
        steps.push({ label: 'update it', item: update });
        if (read) steps.push({ label: 'read the update', item: read, echoes: update.body });
      }
      if (remove) {
        steps.push({ label: 'delete it', item: remove, removes: true });
        if (read) steps.push({ label: 'it is gone', item: read, expectStatus: '404,410' });
      }
      return [{ id: `flow:${collection}`, title: `Flow ${collection}`, idName, steps, ...(remove ? { remove } : {}) }];
    });
}

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authorized, click } from '../../elements/__tests__/fixtures';
import { linkElements } from '../../elements/link';
import type { SharedElement } from '../../elements/types';
import { db } from '../../storage/db';
import { elementAdapter, elementFromRow, elementToRow, shareElementChange, shareNewElements } from '../elementSync';
import { redactElementForUpload } from '../redactForUpload';
import { setShareTarget, type SharedChange } from '../shareTarget';
import type { OutboxEntry, SyncClient } from '../sync';

const queued: SharedChange[] = [];
const target = { workspaceId: 'w1', workspaceName: 'Acme QA', userId: 'u1', userName: 'Asha', role: 'tester' as const, allowSelfApproval: false, approvalsRequired: 1, attachRecording: true };

const element = (over: Partial<SharedElement> = {}): SharedElement => ({
  ...linkElements(authorized('t1', [click('t1')], [], { workspaceId: 'w1' }), [], 1).created[0]!,
  ...over,
});

beforeEach(async () => {
  queued.length = 0;
  await db.elements.clear();
  setShareTarget(target, async (entry) => {
    queued.push(entry);
  });
});
afterEach(() => setShareTarget(null, null));

describe('element redaction', () => {
  it('redacts the name and drops alternative candidates that hold personal data, keeping the selected one', () => {
    const e = element({ name: 'Hello asha@acme.in link' });
    e.locator.candidates.push({ id: 'candidate-9', steps: [{ kind: 'role', role: 'link', name: 'Mail asha@acme.in' }], matchCount: 1, fragile: false, reason: '' });
    const out = redactElementForUpload(e);
    expect(out.name).toBe('Hello [email] link');
    expect(out.locator.candidates.map((c) => c.id)).toEqual(['candidate-0', 'candidate-1', 'candidate-2']);
    const selected = redactElementForUpload({ ...e, locator: { ...e.locator, selectedId: 'candidate-9' } });
    expect(selected.locator.candidates.map((c) => c.id)).toContain('candidate-9');
    expect(e.name).toBe('Hello asha@acme.in link');
  });

  it('round-trips through a row', () => {
    const e = element({ frameSelector: 'iframe[name="pay"]' });
    const row = elementToRow(e, 'w1');
    expect(row).toMatchObject({ workspace_id: 'w1', id: e.id, frame_selector: 'iframe[name="pay"]' });
    expect(elementFromRow({ ...row, updated_at: '2026-12-14T00:00:00.000Z' })).toEqual({ ...e, updatedAt: Date.parse('2026-12-14T00:00:00.000Z') });
  });
});

describe('queueing', () => {
  it('sends linked elements with add and edits with upsert, only for the open workspace', async () => {
    await shareNewElements([element(), element({ id: 'local', workspaceId: undefined })]);
    expect(queued).toEqual([{ table: 'shared_elements', key: element().id, op: 'add', payload: [element()] }]);
    await shareElementChange(element({ name: 'Login' }));
    expect(queued[1]).toMatchObject({ op: 'upsert', key: element().id });
    await shareElementChange(element({ workspaceId: 'w2' }));
    await shareNewElements([element({ workspaceId: undefined })]);
    expect(queued).toHaveLength(2);
    setShareTarget(null, null);
    await shareElementChange(element());
    expect(queued).toHaveLength(2);
  });
});

describe('elementAdapter', () => {
  const entry = (op: string, payload: unknown): OutboxEntry => ({ seq: 1, workspaceId: 'w1', table: 'shared_elements', key: 'k', op, payload, at: 0, attempts: 0, nextAt: 0 });
  const client = () => ({ rpc: vi.fn(async () => [] as unknown), upsert: vi.fn(async () => []), changes: vi.fn(), upload: vi.fn(), download: vi.fn() }) as unknown as SyncClient & { rpc: ReturnType<typeof vi.fn>; upsert: ReturnType<typeof vi.fn> };

  it('adds through the server function, which keeps a teammate’s copy, and upserts edits', async () => {
    const adapter = elementAdapter(async () => {});
    const c = client();
    await adapter.push!(c, entry('add', [element({ name: 'Mail asha@acme.in' })]));
    expect(c.rpc).toHaveBeenCalledWith('add_shared_elements', { p_workspace: 'w1', p_elements: [expect.objectContaining({ name: 'Mail [email]' })] });
    await adapter.pushBatch!(c, [entry('upsert', element()), entry('tombstone', element({ id: 'gone' }))]);
    const rows = c.upsert.mock.calls[0]![1] as Record<string, unknown>[];
    expect(rows.map((r) => [r.id, r.deleted_at === null])).toEqual([[element().id, true], ['gone', false]]);
  });

  it('applies a teammate change, skips a pending one and another workspace’s element, and deletes tombstones', async () => {
    const afterApply = vi.fn(async () => {});
    const adapter = elementAdapter(afterApply);
    await db.elements.bulkPut([element({ id: 'other', workspaceId: 'w2' }), element({ id: 'old' })]);
    const row = (id: string, extra: Record<string, unknown> = {}) => ({ ...elementToRow(element({ id, name: `From server ${id}` }), 'w1'), updated_at: '2026-12-14T00:00:00Z', deleted_at: null, ...extra });
    await adapter.applyRemote([row('new'), row('mine'), row('other'), row('old', { deleted_at: '2026-12-14T00:00:00Z' })], { workspaceId: 'w1', pending: new Set(['mine']) } as never);
    expect((await db.elements.get('new'))?.name).toBe('From server new');
    expect(await db.elements.get('mine')).toBeUndefined();
    expect((await db.elements.get('other'))?.name).toBe('Sign in button');
    expect(await db.elements.get('old')).toBeUndefined();
    expect(afterApply).toHaveBeenCalledTimes(1);
  });
});

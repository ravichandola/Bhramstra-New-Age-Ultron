import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlockFromSteps } from '../../blocks/model';
import type { ReusableBlock } from '../../blocks/types';
import { shopJourney } from '../../blocks/__tests__/fixtures';
import { db } from '../../storage/db';
import { blockAdapter, blockRecordingPath, blockToRow, mergeRemoteBlock } from '../blockSync';
import type { OutboxEntry, Row, SyncClient } from '../sync';
import { INLINE_RECORDING_LIMIT } from '../testCaseSync';

const WS = 'w1';

function signIn(): ReusableBlock {
  const { testCase } = shopJourney('rec');
  const made = createBlockFromSteps(testCase, testCase.steps.slice(0, 5).map((s) => s.id), 'Sign in', 1_700, 'blk');
  if ('error' in made) throw new Error(made.error);
  return { ...made.block, workspaceId: WS };
}

function fakeClient(rows: Row[] = []): SyncClient {
  return {
    rpc: vi.fn(async () => null),
    upsert: vi.fn(async (_table, sent: Row[]) => sent.map((r) => ({ ...r, updated_at: '2026-12-14T10:00:00Z' }))),
    changes: vi.fn(async () => rows),
    upload: vi.fn(async () => undefined),
    // jsdom's Blob has no text(); the browser's does.
    download: vi.fn(async () => ({ text: async () => JSON.stringify(signIn().recording) }) as unknown as Blob),
  };
}

const entry = (block: ReusableBlock, op: 'upsert' | 'tombstone' = 'upsert'): OutboxEntry => ({ workspaceId: WS, table: 'reusable_blocks', key: block.id, op, payload: block, at: 0, attempts: 0, nextAt: 0 });
const ctx = (client: SyncClient, pending: string[] = []) => ({ workspaceId: WS, client, pending: new Set(pending) });

beforeEach(async () => {
  await db.open();
  await db.blocks.clear();
});

describe('reusable block sync', () => {
  it('sends a block through the test case redaction: typed personal values leave as variables without a value', () => {
    const row = blockToRow(signIn(), WS);
    expect(row).toMatchObject({ workspace_id: WS, id: 'blk', name: 'Sign in', recording_path: null, revision: 1_700 });
    const json = JSON.stringify(row);
    expect(json).not.toContain('asha@shop.test');
    const recording = row.recording as ReusableBlock['recording'];
    expect(recording.actions.find((a) => a.label === 'Email')?.dataRef).toBeTruthy();
    expect(recording.session.testData?.every((v) => v.defaultValue === '')).toBe(true);
  });

  it('sends small recordings inline and large ones to the workspace bucket', async () => {
    const client = fakeClient();
    const adapter = blockAdapter({ afterApply: async () => undefined });
    const small = signIn();
    const big = { ...signIn(), id: 'big/1', recording: { ...small.recording, actions: small.recording.actions.map((a) => ({ ...a, selector: `#${'x'.repeat(INLINE_RECORDING_LIMIT / 4)}` })) } };
    await adapter.pushBatch!(client, [entry(small), entry(big), entry({ ...small, id: 'gone' }, 'tombstone')]);
    const sent = vi.mocked(client.upsert).mock.calls[0]![1];
    expect(sent[0]).toMatchObject({ id: 'blk', recording_path: null, deleted_at: null });
    expect(sent[0]!.recording).toBeTruthy();
    expect(sent[1]).toMatchObject({ id: 'big/1', recording: null, recording_path: blockRecordingPath(WS, 'big/1', Number(sent[1]!.revision)) });
    expect(blockRecordingPath(WS, 'big/1', 7)).toBe('w1/blocks/big_1-7.json');
    expect(client.upload).toHaveBeenCalledWith('w1/blocks/big_1-1700.json', expect.any(Blob), 'application/json');
    expect(sent[2]).toMatchObject({ id: 'gone', steps: [], recording: null, deleted_at: expect.any(String) });
  });

  it('keeps the unredacted local copy when the row is the revision this computer wrote', async () => {
    const local = signIn();
    await db.blocks.put(local);
    const row = { ...blockToRow(local, WS), updated_at: '2026-12-14T10:00:00Z' };
    const merged = mergeRemoteBlock(local, row);
    expect(merged.recording.actions.find((a) => a.label === 'Email')?.inputValue).toBe('asha@shop.test');
    expect(merged.remoteUpdatedAt).toBe('2026-12-14T10:00:00Z');
    // A teammate's newer edit replaces it.
    const theirs = mergeRemoteBlock(local, { ...row, name: 'Log in', revision: 9_999 });
    expect(theirs).toMatchObject({ name: 'Log in', updatedAt: 9_999, workspaceId: WS });
  });

  it('applies teammates\' blocks, downloads a recording kept as a file, and removes tombstoned ones', async () => {
    const afterApply = vi.fn(async () => undefined);
    const adapter = blockAdapter({ afterApply });
    const client = fakeClient();
    const row = { ...blockToRow(signIn(), WS), id: 'file', recording: null, recording_path: `${WS}/blocks/file.json`, updated_at: 't1' };
    await adapter.applyRemote([row, { ...blockToRow(signIn(), WS), id: 'skip', updated_at: 't1' }], ctx(client, ['skip']));
    const stored = await db.blocks.get('file');
    expect(stored?.recording.actions).toHaveLength(5);
    expect(stored?.recordingPath).toBeUndefined();
    expect(await db.blocks.get('skip')).toBeUndefined();
    expect(afterApply).toHaveBeenCalledTimes(1);

    await adapter.applyRemote([{ ...row, deleted_at: 't2' }], ctx(client));
    expect(await db.blocks.get('file')).toBeUndefined();
  });

  it('leaves a block of another workspace alone and reports a refusal', async () => {
    await db.blocks.put({ ...signIn(), workspaceId: 'other' });
    const onRejected = vi.fn();
    const adapter = blockAdapter({ afterApply: async () => undefined, onRejected });
    await adapter.applyRemote([{ ...blockToRow(signIn(), WS), name: 'Changed', revision: 5, updated_at: 't' }], ctx(fakeClient()));
    expect((await db.blocks.get('blk'))?.name).toBe('Sign in');
    await adapter.onRejected!(entry(signIn(), 'tombstone'), 'Used by a shared test case');
    expect(onRejected).toHaveBeenCalledWith('blk', 'tombstone', 'Used by a shared test case');
  });
});

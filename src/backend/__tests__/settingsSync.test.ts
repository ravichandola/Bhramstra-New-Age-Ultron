import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sharedCaseLink } from '../adminConsole';
import { pageKey, scanReportPaths, settingsAdapters, shareEnvironment, sharePage } from '../settingsSync';
import { setShareTarget, type SharedChange } from '../shareTarget';
import { db } from '../../storage/db';
import { useSessionStore } from '../../store/useSessionStore';

const queued: SharedChange[] = [];
const target = { workspaceId: 'w1', workspaceName: 'Acme QA', userId: 'u1', userName: 'Asha', role: 'tester' as const, allowSelfApproval: false, approvalsRequired: 1, attachRecording: true };

beforeEach(async () => {
  queued.length = 0;
  await db.sharedSettings.clear();
  setShareTarget(target, async (entry) => {
    queued.push(entry);
  });
  useSessionStore.setState({ targets: [], customTargetIds: [], sharedTargetIds: [], pages: [], sharedPageNames: [], selectedTargetId: null });
});
afterEach(() => {
  setShareTarget(null, null);
  vi.unstubAllEnvs();
});

describe('shared environments and pages', () => {
  it('queues an environment for the workspace and keeps a local copy', async () => {
    expect(await shareEnvironment({ id: 'uat', label: 'UAT', origin: 'uat.acme.test', entryRoute: '/' })).toBe(true);
    expect(queued).toEqual([{ table: 'environments', key: 'uat', op: 'upsert', payload: expect.objectContaining({ workspace_id: 'w1', label: 'UAT', entry_route: '/', deleted_at: null }) }]);
    expect(await db.sharedSettings.count()).toBe(1);
    await shareEnvironment({ id: 'uat', label: 'UAT', origin: 'uat.acme.test', entryRoute: '/' }, true);
    expect(queued[1]).toMatchObject({ op: 'tombstone', payload: { deleted_at: expect.any(String) } });
    expect(await db.sharedSettings.count()).toBe(0);
  });

  it('keys a page label by its lower-case name', async () => {
    expect(pageKey('  Checkout Page ')).toBe('checkout page');
    await sharePage(' Checkout ');
    expect(queued[0]).toMatchObject({ table: 'page_labels', key: 'checkout', payload: { name: 'Checkout' } });
  });

  it('does nothing without an open workspace', async () => {
    setShareTarget(null, null);
    expect(await shareEnvironment({ id: 'x', label: 'X', origin: 'x', entryRoute: '/' })).toBe(false);
    expect(await sharePage('Home')).toBe(false);
    expect(queued).toEqual([]);
  });

  it('applies a teammate change, skips one with a local edit pending, and refreshes the lists', async () => {
    const afterApply = vi.fn(() => useSessionStore.getState().refreshShared());
    const [envs, pages] = settingsAdapters(afterApply);
    const ctx = { workspaceId: 'w1', pending: new Set(['mine']) };
    await envs!.applyRemote([
      { id: 'uat', label: 'UAT', origin: 'uat.acme.test', entry_route: '/start', deleted_at: null },
      { id: 'mine', label: 'Mine', origin: 'm', entry_route: '/', deleted_at: null },
    ], ctx as never);
    await pages!.applyRemote([{ id: 'cart', name: 'Cart', deleted_at: null }], ctx as never);
    expect(afterApply).toHaveBeenCalledTimes(2);
    const s = useSessionStore.getState();
    expect(s.targets).toEqual([{ id: 'uat', label: 'UAT', origin: 'uat.acme.test', entryRoute: '/start' }]);
    expect(s.customTargetIds).toEqual(['uat']);
    expect(s.pages).toEqual(['Cart']);

    await envs!.applyRemote([{ id: 'uat', label: 'UAT', origin: 'uat.acme.test', entry_route: '/', deleted_at: '2026-12-10T00:00:00Z' }], ctx as never);
    expect(useSessionStore.getState().targets).toEqual([]);
    expect(useSessionStore.getState().customTargetIds).toEqual([]);
  });

  it('drops the shared lists when the workspace closes, keeping local ones', async () => {
    useSessionStore.setState({ targets: [{ id: 'local', label: 'Local', origin: 'l', entryRoute: '/' }], pages: ['Home'] });
    await sharePage('Cart');
    await useSessionStore.getState().refreshShared();
    expect(useSessionStore.getState().pages).toEqual(['Home', 'Cart']);
    setShareTarget(null, null);
    await useSessionStore.getState().refreshShared();
    expect(useSessionStore.getState().pages).toEqual(['Home']);
    expect(useSessionStore.getState().targets.map((t) => t.id)).toEqual(['local']);
  });
});

describe('scan reports and links', () => {
  it('stores a scan under the workspace scans folder with a safe file name', () => {
    expect(scanReportPaths('w1', 'run/1 x')).toEqual({ json: 'w1/scans/run_1_x.json', html: 'w1/scans/run_1_x.html' });
  });

  it('builds an Admin Console link to a shared test case only when the console address is set', () => {
    vi.stubEnv('WXT_ADMIN_URL', '');
    expect(sharedCaseLink('w1', 'tc-1')).toBeNull();
    vi.stubEnv('WXT_ADMIN_URL', 'https://admin.acme.test/');
    expect(sharedCaseLink('w1', 'tc/1')).toBe('https://admin.acme.test/#/case/w1/tc%2F1');
  });
});

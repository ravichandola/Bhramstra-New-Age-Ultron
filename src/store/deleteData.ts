import { notify } from '../shared/confirm';
import { clearAllDatabases, db } from '../storage/db';
import { purgeCompanionData } from '../services/regressionService';
import { clearUserPreferences } from '../services/storageService';
import { useSuiteStore } from './useSuiteStore';
import { useAiStore } from './useAiStore';
import { useCleanupStore } from './useCleanupStore';
import { useRegressionStore } from './useRegressionStore';
import { useReplayStore } from './useReplayStore';
import { useScanStore } from './useScanStore';
import { useSessionStore } from './useSessionStore';
import { useTestCaseStore } from './useTestCaseStore';
import { useBlockStore } from './useBlockStore';

export interface DataInventory {
  steps: number;
  checkpoints: number;
  recordings: number;
  scans: number;
  savedEnvironments: number;
  savedPages: number;
}

/** What "Delete all data" would remove right now, so the dialog can show real numbers. */
export async function inventoryData(): Promise<DataInventory> {
  const session = useSessionStore.getState();
  const [recordings, scans] = await Promise.all([
    db.sessionRuns.count().catch(() => 0),
    db.scanRuns.count().catch(() => 0),
  ]);
  return {
    steps: session.actions.length,
    checkpoints: session.checkpoints.length,
    recordings: Math.max(recordings, session.session ? 1 : 0),
    scans,
    savedEnvironments: session.customTargetIds.length,
    savedPages: session.pages.length,
  };
}

export function describeInventory(inv: DataInventory): string[] {
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  return [
    `${plural(inv.steps, 'recorded step')} and ${plural(inv.checkpoints, 'checkpoint')}`,
    `${plural(inv.recordings, 'recording')} and their performance history`,
    `${plural(inv.scans, 'scan run')} and reports`,
    `${plural(inv.savedEnvironments, 'saved environment')} and ${plural(inv.savedPages, 'page label')}`,
    'AI results, replay results and cleanup choices',
  ];
}

/**
 * Master delete: removes every piece of user data in every tab. Theme and
 * Deep-scan companion pairing are settings, not data, so they are kept.
 */
export async function deleteEverything(): Promise<void> {
  const sessionStore = useSessionStore.getState();
  // Discards an in-progress recording too (also tells the page recorder to stop).
  await sessionStore.resetSession();
  await useScanStore.getState().clearAllScans();
  // Run folders and the saved login live on this computer, outside the extension, so they are removed explicitly.
  await purgeCompanionData(useSuiteStore.getState().suite?.authProfile);
  await clearAllDatabases();
  await clearUserPreferences();
  await sessionStore.resetAfterWipe();

  useAiStore.setState({
    labels: {},
    summary: null,
    variableNames: {},
    bugDrafts: {},
    cleanupReasons: {},
    status: 'idle',
    task: null,
    progress: 0,
    error: null,
  });
  useCleanupStore.getState().reset();
  useTestCaseStore.getState().reset();
  useBlockStore.getState().reset();
  useRegressionStore.getState().reset();
  useReplayStore.getState().setResult('', null);
  useScanStore.getState().clearError();
  notify('All data deleted. Starting fresh.');
}

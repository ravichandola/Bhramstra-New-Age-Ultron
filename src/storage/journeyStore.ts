import {
  ActionRecord,
  CheckpointRecord,
  MetricRecord,
  NetworkEvidence,
  Recording,
  RecordedEvent,
  TestCaseRevision,
} from '../shared/types';

const DB_NAME = 'qa_journey_recorder';
const DB_VERSION = 4;
const RECORDINGS_STORE = 'recordings';
const EVENTS_STORE = 'events';
const ACTIONS_STORE = 'actions';
const CHECKPOINTS_STORE = 'checkpoints';
const METRICS_STORE = 'metrics';
const NETWORK_STORE = 'network';
const REVISIONS_STORE = 'revisions';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(RECORDINGS_STORE)) {
        const recStore = db.createObjectStore(RECORDINGS_STORE, {
          keyPath: 'recordingId',
        });
        recStore.createIndex('startedAt', 'startedAt', { unique: false });
        recStore.createIndex('state', 'state', { unique: false });
      }
      if (!db.objectStoreNames.contains(EVENTS_STORE)) {
        const evtStore = db.createObjectStore(EVENTS_STORE, {
          keyPath: 'eventId',
        });
        evtStore.createIndex('recordingId', 'recordingId', { unique: false });
        evtStore.createIndex('sequence', 'sequence', { unique: false });
      }
      if (!db.objectStoreNames.contains(ACTIONS_STORE)) {
        const actStore = db.createObjectStore(ACTIONS_STORE, {
          keyPath: 'actionId',
        });
        actStore.createIndex('recordingId', 'recordingId', { unique: false });
        actStore.createIndex('sequence', 'sequence', { unique: false });
      }
      if (!db.objectStoreNames.contains(CHECKPOINTS_STORE)) {
        const cpStore = db.createObjectStore(CHECKPOINTS_STORE, {
          keyPath: 'checkpointId',
        });
        cpStore.createIndex('recordingId', 'recordingId', { unique: false });
        cpStore.createIndex('stepId', 'stepId', { unique: false });
      }
      if (!db.objectStoreNames.contains(METRICS_STORE)) {
        const mStore = db.createObjectStore(METRICS_STORE, {
          keyPath: 'metricId',
        });
        mStore.createIndex('recordingId', 'recordingId', { unique: false });
      }
      if (!db.objectStoreNames.contains(NETWORK_STORE)) {
        const nStore = db.createObjectStore(NETWORK_STORE, {
          keyPath: 'requestId',
        });
        nStore.createIndex('recordingId', 'recordingId', { unique: false });
      }
      if (!db.objectStoreNames.contains(REVISIONS_STORE)) {
        db.createObjectStore(REVISIONS_STORE, {
          keyPath: 'recordingId',
        });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveRecording(recording: Recording): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECORDINGS_STORE, 'readwrite');
    tx.objectStore(RECORDINGS_STORE).put(recording);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function getRecording(
  recordingId: string
): Promise<Recording | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECORDINGS_STORE, 'readonly');
    const req = tx.objectStore(RECORDINGS_STORE).get(recordingId);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as Recording | undefined) ?? null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export async function getLatestRecording(): Promise<Recording | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECORDINGS_STORE, 'readonly');
    const index = tx.objectStore(RECORDINGS_STORE).index('startedAt');
    const req = index.openCursor(null, 'prev');
    req.onsuccess = () => {
      const cursor = req.result;
      db.close();
      resolve(cursor ? (cursor.value as Recording) : null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

/**
 * Append an event idempotently using unique eventId key.
 * Returns true if inserted, false if deduplicated (already existed).
 */
export async function appendEventDeduplicated(
  event: RecordedEvent
): Promise<boolean> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(EVENTS_STORE, 'readwrite');
    const store = tx.objectStore(EVENTS_STORE);
    const getReq = store.get(event.eventId);
    getReq.onsuccess = () => {
      if (getReq.result) {
        // Already exists: deduplicate
        resolve(false);
        return;
      }
      store.add(event);
      resolve(true);
    };
    getReq.onerror = () => reject(getReq.error);
    tx.oncomplete = () => db.close();
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function getEventsForRecording(
  recordingId: string
): Promise<RecordedEvent[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(EVENTS_STORE, 'readonly');
    const index = tx.objectStore(EVENTS_STORE).index('recordingId');
    const req = index.getAll(recordingId);
    req.onsuccess = () => {
      db.close();
      const items = (req.result as RecordedEvent[]) ?? [];
      items.sort((a, b) => a.sequence - b.sequence);
      resolve(items);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

/**
 * QA-103: Delete a recording and all its associated events and actions from local IndexedDB.
 */
export async function deleteRecordingAndEvents(
  recordingId: string
): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      [
        RECORDINGS_STORE,
        EVENTS_STORE,
        ACTIONS_STORE,
        CHECKPOINTS_STORE,
        METRICS_STORE,
        NETWORK_STORE,
        REVISIONS_STORE,
      ],
      'readwrite'
    );
    tx.objectStore(RECORDINGS_STORE).delete(recordingId);
    tx.objectStore(REVISIONS_STORE).delete(recordingId);

    for (const storeName of [
      EVENTS_STORE,
      ACTIONS_STORE,
      CHECKPOINTS_STORE,
      METRICS_STORE,
      NETWORK_STORE,
    ]) {
      const store = tx.objectStore(storeName);
      const index = store.index('recordingId');
      const req = index.openKeyCursor(IDBKeyRange.only(recordingId));
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          store.delete(cursor.primaryKey);
          cursor.continue();
        }
      };
    }

    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function appendActionDeduplicated(
  action: ActionRecord
): Promise<boolean> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ACTIONS_STORE, 'readwrite');
    const store = tx.objectStore(ACTIONS_STORE);
    const getReq = store.get(action.actionId);
    getReq.onsuccess = () => {
      if (getReq.result) {
        resolve(false);
        return;
      }
      store.add(action);
      resolve(true);
    };
    getReq.onerror = () => reject(getReq.error);
    tx.oncomplete = () => db.close();
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function updateAction(action: ActionRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ACTIONS_STORE, 'readwrite');
    tx.objectStore(ACTIONS_STORE).put(action);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function getActionsForRecording(
  recordingId: string
): Promise<ActionRecord[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ACTIONS_STORE, 'readonly');
    const index = tx.objectStore(ACTIONS_STORE).index('recordingId');
    const req = index.getAll(recordingId);
    req.onsuccess = () => {
      db.close();
      const items = (req.result as ActionRecord[]) ?? [];
      items.sort((a, b) => a.sequence - b.sequence);
      resolve(items);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export function computeActiveDurationMs(
  recording: Recording | null,
  now: number = Date.now()
): number {
  if (!recording) return 0;
  return recording.segments.reduce((total, seg) => {
    const end = seg.endedAt ?? now;
    return total + Math.max(0, end - seg.startedAt);
  }, 0);
}

export async function saveCheckpoint(
  checkpoint: CheckpointRecord
): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CHECKPOINTS_STORE, 'readwrite');
    tx.objectStore(CHECKPOINTS_STORE).put(checkpoint);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function getCheckpointsForRecording(
  recordingId: string
): Promise<CheckpointRecord[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CHECKPOINTS_STORE, 'readonly');
    const index = tx.objectStore(CHECKPOINTS_STORE).index('recordingId');
    const req = index.getAll(recordingId);
    req.onsuccess = () => {
      db.close();
      const items = (req.result as CheckpointRecord[]) ?? [];
      items.sort((a, b) => a.evaluatedAt - b.evaluatedAt);
      resolve(items);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export async function saveMetric(metric: MetricRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(METRICS_STORE, 'readwrite');
    tx.objectStore(METRICS_STORE).put(metric);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function getMetricsForRecording(
  recordingId: string
): Promise<MetricRecord[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(METRICS_STORE, 'readonly');
    const index = tx.objectStore(METRICS_STORE).index('recordingId');
    const req = index.getAll(recordingId);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as MetricRecord[]) ?? []);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export async function saveNetworkEvidence(
  item: NetworkEvidence
): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(NETWORK_STORE, 'readwrite');
    tx.objectStore(NETWORK_STORE).put(item);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function getNetworkForRecording(
  recordingId: string
): Promise<NetworkEvidence[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(NETWORK_STORE, 'readonly');
    const index = tx.objectStore(NETWORK_STORE).index('recordingId');
    const req = index.getAll(recordingId);
    req.onsuccess = () => {
      db.close();
      const items = (req.result as NetworkEvidence[]) ?? [];
      items.sort((a, b) => a.startTime - b.startTime);
      resolve(items);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export async function saveRevision(revision: TestCaseRevision): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(REVISIONS_STORE, 'readwrite');
    tx.objectStore(REVISIONS_STORE).put(revision);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function getRevision(
  recordingId: string
): Promise<TestCaseRevision | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(REVISIONS_STORE, 'readonly');
    const req = tx.objectStore(REVISIONS_STORE).get(recordingId);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as TestCaseRevision | undefined) ?? null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

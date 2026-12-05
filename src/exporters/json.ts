import {
  ActionRecord,
  CheckpointRecord,
  MetricRecord,
  NetworkEvidence,
  Recording,
  TestCaseRevision,
} from '../shared/types';

export function exportJson(
  recording: Recording,
  revision: TestCaseRevision,
  actions: ActionRecord[],
  checkpoints: CheckpointRecord[],
  metrics: MetricRecord[],
  network: NetworkEvidence[]
): string {
  return JSON.stringify(
    {
      schemaVersion: recording.schemaVersion,
      exportedAt: new Date().toISOString(),
      recording,
      revision,
      actions,
      checkpoints,
      metrics,
      network,
    },
    null,
    2
  );
}

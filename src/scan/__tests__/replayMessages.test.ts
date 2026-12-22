import { describe, expect, it } from 'vitest';
import { validateScanPanelMessage } from '../messages';

const payload = { session: {}, actions: [], checkpoints: [] };

describe('replay panel messages', () => {
  it('keeps the request id a replay carries', () => {
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_REPLAY', payload, requestId: 'a1-b2' })).toEqual({ type: 'BHRAMASTRA_SCAN_REPLAY', payload, requestId: 'a1-b2' });
  });

  it('accepts a replay without a request id, as an older panel sends it', () => {
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_REPLAY', payload })).toEqual({ type: 'BHRAMASTRA_SCAN_REPLAY', payload });
  });

  it('refuses a replay whose request id is not an id', () => {
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_REPLAY', payload, requestId: '../x' })).toBeNull();
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_REPLAY', payload, requestId: 'x'.repeat(65) })).toBeNull();
  });

  it('accepts a cancel by request id, by job id, or by both', () => {
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', requestId: 'r1' })).toEqual({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', requestId: 'r1' });
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', jobId: 'j1' })).toEqual({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', jobId: 'j1' });
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', jobId: 'j1', requestId: 'r1' })).toEqual({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', jobId: 'j1', requestId: 'r1' });
  });

  it('refuses a cancel that names nothing, or names something that is not an id', () => {
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL' })).toBeNull();
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', jobId: 'ok', requestId: 'not ok' })).toBeNull();
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL', jobId: 7 })).toBeNull();
  });

  it('still asks about a job only by a valid job id', () => {
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_REPLAY_GET', jobId: 'j1' })).toEqual({ type: 'BHRAMASTRA_SCAN_REPLAY_GET', jobId: 'j1' });
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_REPLAY_GET', requestId: 'r1' })).toBeNull();
  });
});

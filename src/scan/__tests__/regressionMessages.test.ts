import { describe, expect, it } from 'vitest';
import { validateScanPanelMessage } from '../messages';

describe('regression panel messages', () => {
  it('accepts a suite start with items and passes it on untouched for the companion to validate', () => {
    const payload = { suiteId: 'default-suite', items: [{ testCase: { id: 'a' } }] };
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_SUITE_START', payload })).toEqual({ type: 'BHRAMASTRA_SCAN_SUITE_START', payload });
  });

  it('rejects a suite start without a suite id or items', () => {
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_SUITE_START', payload: { items: [] } })).toBeNull();
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_SUITE_START', payload: { suiteId: 's' } })).toBeNull();
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_SUITE_START' })).toBeNull();
  });

  it('accepts run get and stop only with a well-formed run id', () => {
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_RUN_GET', runId: '0b9f3c1e-aaaa-bbbb-cccc-123456789abc' })).toMatchObject({ type: 'BHRAMASTRA_SCAN_RUN_GET' });
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_RUN_STOP', runId: '0b9f3c1e-aaaa-bbbb-cccc-123456789abc' })).toMatchObject({ type: 'BHRAMASTRA_SCAN_RUN_STOP' });
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_RUN_GET', runId: '../../admin' })).toBeNull();
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_RUN_STOP' })).toBeNull();
  });

  it('accepts report and artifact requests, and refuses a path that climbs out', () => {
    const runId = '0b9f3c1e-aaaa-bbbb-cccc-123456789abc';
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_RUN_FILE', runId, file: 'report.html' })).toMatchObject({ file: 'report.html' });
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_RUN_FILE', runId, file: 'artifact', path: 'artifacts/t1/a.jpeg' })).toMatchObject({ path: 'artifacts/t1/a.jpeg' });
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_RUN_FILE', runId, file: 'artifact' })).toBeNull();
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_RUN_FILE', runId, file: 'artifact', path: '../x' })).toBeNull();
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_RUN_FILE', runId, file: 'secrets.json' })).toBeNull();
  });

  it('accepts list, add and remove of allowed addresses, and needs an address for add and remove', () => {
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_ALLOWED_ORIGINS', action: 'list' })).toEqual({ type: 'BHRAMASTRA_SCAN_ALLOWED_ORIGINS', action: 'list' });
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_ALLOWED_ORIGINS', action: 'add', origin: 'https://a.test' })).toEqual({ type: 'BHRAMASTRA_SCAN_ALLOWED_ORIGINS', action: 'add', origin: 'https://a.test' });
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_ALLOWED_ORIGINS', action: 'remove', origin: 'https://a.test' })).toMatchObject({ action: 'remove' });
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_ALLOWED_ORIGINS', action: 'add' })).toBeNull();
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_ALLOWED_ORIGINS', action: 'add', origin: '' })).toBeNull();
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_ALLOWED_ORIGINS', action: 'add', origin: 'x'.repeat(301) })).toBeNull();
    expect(validateScanPanelMessage({ type: 'BHRAMASTRA_SCAN_ALLOWED_ORIGINS', action: 'wipe' })).toBeNull();
  });
});

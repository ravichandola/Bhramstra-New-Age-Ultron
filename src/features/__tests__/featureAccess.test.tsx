/** What an admin switched off is not drawn anywhere in the panel. */
import 'fake-indexeddb/auto';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../entrypoints/sidepanel/App';
import { FEATURES, type FeatureId } from '../../shared/featureCatalog';
import { useAgentStore } from '../../store/useAgentStore';
import { useFeatureStore } from '../../store/useFeatureStore';
import { useSessionStore } from '../../store/useSessionStore';
import { ScanTab } from '../scan/ScanTab';
import { ReviewTab } from '../review/ReviewTab';
import { useTestCaseStore } from '../../store/useTestCaseStore';

const off = (...ids: FeatureId[]) => act(() => useFeatureStore.setState({ off: ids }));

beforeEach(() => {
  useFeatureStore.getState().clear();
  useSessionStore.setState({ activeTab: 'overview', error: null });
});
afterEach(cleanup);

describe('features switched off', () => {
  it('hide their tab, and a switched-off tab that is open is left', async () => {
    render(<App />);
    expect(screen.getByTestId('tab-scan')).toBeInTheDocument();
    act(() => useSessionStore.setState({ activeTab: 'scan' }));
    off('scan', 'metrics');
    expect(screen.queryByTestId('tab-scan')).not.toBeInTheDocument();
    expect(screen.queryByTestId('tab-metrics')).not.toBeInTheDocument();
    expect(useSessionStore.getState().activeTab).toBe('overview');
    expect(screen.queryByTestId('scan-tab-view')).not.toBeInTheDocument();
    off();
    expect(screen.getByTestId('tab-scan')).toBeInTheDocument();
  });

  it('says so when every tool is off', () => {
    render(<App />);
    off(...FEATURES.map((f) => f.id));
    expect(screen.getByTestId('no-features')).toBeInTheDocument();
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
  });



  it('hide Bulk authorize in Review', () => {
    useTestCaseStore.setState({ testCases: [{ id: 'tc-1', title: 'Pay', status: 'draft', steps: [] } as never] });
    const { unmount } = render(<ReviewTab />);
    expect(screen.getByTestId('bulk-open')).toBeInTheDocument();
    unmount();
    off('bulkAuthorize');
    render(<ReviewTab />);
    expect(screen.queryByTestId('bulk-open')).not.toBeInTheDocument();
    useTestCaseStore.setState({ testCases: [] });
  });

  it('hide the AI tester, also when it was the open view', () => {
    useAgentStore.setState({ view: 'ai' });
    off('aiTester');
    render(<ScanTab />);
    expect(screen.queryByTestId('scan-view-ai')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Scan your app' })).toBeInTheDocument();
    useAgentStore.setState({ view: 'audit' });
  });
});

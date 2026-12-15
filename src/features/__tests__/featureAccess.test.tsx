/** What an admin switched off is not drawn anywhere in the panel. */
import 'fake-indexeddb/auto';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../entrypoints/sidepanel/App';
import { FEATURES, type FeatureId } from '../../shared/featureCatalog';
import { useAgentStore } from '../../store/useAgentStore';
import { useFeatureStore } from '../../store/useFeatureStore';
import { useSessionStore } from '../../store/useSessionStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import { ApiImportPanel } from '../apiImport/ApiImportPanel';
import { TestRepositoryTab } from '../repository/TestRepositoryTab';
import { ReviewTab } from '../review/ReviewTab';
import { ScanTab } from '../scan/ScanTab';

const off = (...ids: FeatureId[]) => act(() => useFeatureStore.setState({ off: ids }));

beforeEach(() => {
  useFeatureStore.getState().clear();
  useTestCaseStore.getState().reset();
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

  it('hide the API import button', () => {
    render(<ReviewTab />);
    expect(screen.getByTestId('api-import-open')).toBeInTheDocument();
    off('apiImport');
    expect(screen.queryByTestId('api-import-open')).not.toBeInTheDocument();
  });

  it('hide API suites in the repository and after an import', async () => {
    const user = userEvent.setup();
    render(<TestRepositoryTab />);
    await user.click(screen.getByTestId('repo-tab-api'));
    off('apiSuites');
    expect(screen.queryByTestId('repo-tab-api')).not.toBeInTheDocument();
    expect(screen.queryByTestId('api-suites-empty')).not.toBeInTheDocument();
    cleanup();

    render(<ApiImportPanel onClose={() => {}} />);
    const spec = 'openapi: 3.0.0\ninfo: { title: P, version: "1" }\npaths: { /p: { get: { responses: { "200": { description: ok } } } } }';
    await user.upload(screen.getByTestId('api-file'), Object.assign(new File([spec], 'p.yaml'), { text: async () => spec }));
    await screen.findByText(/GET/);
    expect(screen.queryByTestId('api-create-suite')).not.toBeInTheDocument();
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

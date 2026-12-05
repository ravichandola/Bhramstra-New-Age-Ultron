import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../entrypoints/sidepanel/App';
import { clearSessionDatabase } from '../../storage/db';
import { useSessionStore } from '../../store/useSessionStore';
import type { ActionItem } from '../../types/session';

describe('Bhramastra Side Panel UI', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    useSessionStore.getState().cleanupSubscription();
    await clearSessionDatabase();
    useSessionStore.setState({
      targets: [],
      selectedTargetId: null,
      session: null,
      actions: [],
      checkpoints: [],
      activeDurationMs: 0,
      activeTab: 'overview',
      hydrated: false,
      isBusy: false,
      error: null,
    });
  });

  it('requires target selection before starting and shows empty states across tabs', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('start-recording-btn')).toBeDisabled();
    });
    expect(screen.getByTestId('detail-duration')).toHaveTextContent('00:00');
    expect(screen.getByTestId('detail-collector')).toHaveTextContent('Idle');

    // Expand capture gaps collapsible to confirm zero state
    await user.click(screen.getByTestId('capture-gaps-collapsible'));
    expect(screen.getByTestId('gaps-zero-state')).toHaveTextContent(
      'No coverage gaps recorded'
    );

    // Metrics empty state
    await user.click(screen.getByTestId('tab-metrics'));
    expect(screen.getByTestId('metrics-empty')).toBeInTheDocument();

    // Export disabled state
    await user.click(screen.getByTestId('tab-export'));
    expect(screen.getByTestId('export-empty-notice')).toBeInTheDocument();
    expect(screen.getByTestId('export-playwright-btn')).toBeDisabled();
    expect(screen.getByTestId('export-json-btn')).toBeDisabled();
    expect(screen.getByTestId('export-csv-btn')).toBeDisabled();
  });

  it('supports filtering, sorting, row expansion, and >200 item virtualization in Actions tab', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(useSessionStore.getState().hydrated).toBe(true);
    });

    const manyActions: ActionItem[] = Array.from({ length: 205 }, (_, i) => ({
      id: `act-${i + 1}`,
      sessionId: 'sess-1',
      step: i + 1,
      kind: i % 2 === 0 ? 'click' : 'input',
      label: `Action step ${i + 1}`,
      timestamp: 1_700_000_000_000 + i * 1000,
      selector: `[data-testid="el-${i + 1}"]`,
      durationMs: 42 + i,
      result: `Completed ${i + 1}`,
    }));

    act(() => {
      useSessionStore.setState({
        actions: manyActions,
        activeTab: 'actions',
      });
    });

    expect(screen.getByTestId('virtualized-actions-list')).toBeInTheDocument();

    // Filter down to inputs (102 items -> non-virtualized list, expandable)
    await user.selectOptions(screen.getByTestId('actions-filter'), 'input');
    expect(screen.getByTestId('actions-list')).toBeInTheDocument();

    await user.click(screen.getByTestId('actions-sort'));
    expect(screen.getByTestId('actions-sort')).toHaveTextContent('Newest first');

    await user.click(screen.getByTestId('action-row-204'));
    expect(screen.getByTestId('action-details-204')).toHaveTextContent(
      '[data-testid="el-204"]'
    );
  });

  it('renders populated Metrics and Export summary after loading demo session', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(useSessionStore.getState().hydrated).toBe(true);
    });

    await act(async () => {
      await useSessionStore.getState().loadDemoSession();
    });

    await user.click(screen.getByTestId('tab-metrics'));
    expect(screen.getByTestId('metric-coverage')).toBeInTheDocument();
    expect(screen.getByTestId('metric-pass-rate')).toHaveTextContent('100%');
    expect(screen.getByText('Activity over time')).toBeInTheDocument();
    expect(screen.getByText('Breakdown')).toBeInTheDocument();

    await user.click(screen.getByTestId('tab-export'));
    expect(screen.getByTestId('export-summary')).toBeInTheDocument();
    expect(screen.getByTestId('export-playwright-btn')).toBeEnabled();
    expect(screen.getByTestId('export-json-btn')).toBeEnabled();
    expect(screen.getByTestId('export-csv-btn')).toBeEnabled();

    await user.click(screen.getByTestId('export-playwright-btn'));
    expect(screen.getByTestId('export-preview')).toHaveTextContent(
      "import { test, expect } from '@playwright/test';"
    );
  });
});

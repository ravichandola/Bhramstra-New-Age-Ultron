import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../entrypoints/sidepanel/App';
import { clearSessionDatabase } from '../../storage/db';
import { useSessionStore } from '../../store/useSessionStore';
import { useAgentStore } from '../../store/useAgentStore';
import type { ActionItem } from '../../types/session';

describe('Bhramastra Side Panel UI', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    useSessionStore.getState().cleanupSubscription();
    await clearSessionDatabase();
    useSessionStore.setState({
      targets: [],
      selectedTargetId: null,
      pages: [],
      currentPageName: null,
      session: null,
      actions: [],
      checkpoints: [],
      activeDurationMs: 0,
      activeTab: 'overview',
      hydrated: false,
      isBusy: false,
      error: null,
    });
    useAgentStore.setState({ approval: null, view: 'audit' });
  });

  it('requires environment selection before starting and shows empty states across tabs', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('start-recording-btn')).toBeDisabled();
    });
    // Nothing recorded yet: just the setup and the one button, no empty sections.
    expect(screen.queryByTestId('record-sections')).not.toBeInTheDocument();

    // Metrics empty + export collapsibles state
    await user.click(screen.getByTestId('tab-metrics'));
    expect(screen.getByTestId('metrics-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('export-download-btn')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('tab-export'));
    await user.click(screen.getByTestId('export-functional-toggle'));
    expect(screen.getByTestId('export-empty-notice')).toBeInTheDocument();
    expect(screen.queryByTestId('export-download-btn')).not.toBeInTheDocument();
  });

  it('navigates between tools with the keyboard and keeps one flat navigation', async () => {
    const user = userEvent.setup();
    render(<App />);
    const record = screen.getByRole('tab', { name: 'Record' });
    expect(record).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Record', 'Review', 'Export', 'Repository', 'Scan', 'Metrics',
    ]);

    await user.click(record);
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Review' })).toHaveFocus();
    expect(screen.getByTestId('tc-empty')).toBeVisible();
    expect(screen.getByRole('heading', { level: 1, name: 'Test cases' })).toBeVisible();

    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Export' })).toHaveFocus();
    expect(screen.getByTestId('export-functional-toggle')).toBeVisible();
    expect(screen.getByTestId('export-scan-toggle')).toBeVisible();

    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Repository' })).toHaveFocus();
    expect(screen.getByTestId('repo-section')).toBeVisible();

    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Scan' })).toHaveFocus();
    expect(await screen.findByTestId('scan-tab-view')).toBeVisible();
    expect(screen.queryByTestId('status-pill')).not.toBeInTheDocument();

    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Metrics' })).toHaveFocus();
    expect(screen.getByTestId('metrics-empty')).toBeVisible();

    await user.keyboard('{Home}');
    expect(record).toHaveFocus();
    expect(record).toHaveAttribute('aria-selected', 'true');
  });

  it('shows the journey bar on Record, Review and Export but not on the side tools, and each step is one tap away', async () => {
    const user = userEvent.setup();
    render(<App />);
    expect(screen.getByTestId('journey-setup').closest('li')).toHaveAttribute('aria-current', 'step');
    await user.click(screen.getByRole('tab', { name: 'Review' }));
    expect(screen.getByTestId('journey-bar')).toBeVisible();
    // A navigation landmark, so the strip is not content outside every landmark.
    expect(screen.getByRole('navigation', { name: 'Where you are in the journey' })).toContainElement(screen.getByTestId('journey-bar'));
    expect(screen.getByTestId('journey-review').closest('li')).toHaveAttribute('aria-current', 'step');
    await user.click(screen.getByTestId('journey-export'));
    expect(screen.getByRole('tab', { name: 'Export' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('tab', { name: 'Scan' }));
    expect(screen.queryByTestId('journey-bar')).not.toBeInTheDocument();
  });

  it('folds the Record tab into one-line sections where opening one closes the others', async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(useSessionStore.getState().hydrated).toBe(true));
    await act(() => useSessionStore.getState().loadDemoSession());
    expect(screen.getByTestId('journey-record').closest('li')).toHaveAttribute('aria-current', 'step');
    expect(screen.getByTestId('tab-overview')).toHaveAttribute('aria-selected', 'true');
    const ids: Record<string, string> = { steps: 'section-steps', checkpoints: 'checkpoints-collapsible', gaps: 'capture-gaps-collapsible' };
    const open = (id: string) => screen.getByTestId(ids[id]!).getAttribute('aria-expanded') === 'true';

    // After Stop everything is folded; the strip says it is saved and has one main button.
    expect(screen.getByTestId('next-review-btn')).toBeVisible();
    expect(['steps', 'checkpoints', 'gaps'].some(open)).toBe(false);

    // A button that shows something also hides it again.
    await user.click(screen.getByTestId('next-steps-btn'));
    expect(open('steps')).toBe(true);
    expect(screen.getByTestId('next-steps-btn')).toHaveTextContent('Hide steps');
    await user.click(screen.getByTestId('next-steps-btn'));
    expect(open('steps')).toBe(false);

    await user.click(screen.getByTestId('checkpoints-collapsible'));
    expect(screen.getByTestId('checkpoints-collapsible')).toHaveAttribute('aria-expanded', 'true');
    expect(open('steps')).toBe(false);

    // And back: opening Steps folds the others.
    await user.click(screen.getByTestId('section-steps'));
    expect(open('steps')).toBe(true);
    expect(screen.getByTestId('checkpoints-collapsible')).toHaveAttribute('aria-expanded', 'false');

    // Opening the open one folds everything.
    await user.click(screen.getByTestId('section-steps'));
    expect(['steps', 'checkpoints', 'gaps'].some(open)).toBe(false);
  });

  it('puts the tab page in one main landmark, as a tabpanel tied to its tab', () => {
    render(<App />);
    const main = screen.getByRole('main');
    const panel = screen.getByRole('tabpanel');
    expect(main).toContainElement(panel);
    expect(main).not.toHaveAttribute('role');
    expect(panel).toHaveAttribute('id', 'panel-overview');
    expect(panel).toHaveAttribute('aria-labelledby', 'tab-overview');
  });

  it('keeps a panel error outside the scrolling page so it is always visible, and lets it be dismissed', async () => {
    const user = userEvent.setup();
    useSessionStore.setState({ error: 'Select an environment before starting.' });
    render(<App />);
    const banner = screen.getByTestId('panel-error');
    expect(banner.closest('main')).toBeNull();
    expect(screen.getByTestId('panel-error-dismiss')).toHaveClass('size-8');
    await user.click(screen.getByTestId('panel-error-dismiss'));
    expect(screen.queryByTestId('panel-error')).not.toBeInTheDocument();
  });

  it('keeps an AI approval visible across tabs and focuses the safe choice', async () => {
    useAgentStore.setState({
      approval: { elementId: 7, name: 'Delete account', reason: 'This removes data', url: 'https://app.test' },
      decideApproval: () => useAgentStore.setState({ approval: null }),
    });
    const user = userEvent.setup();
    render(<App />);
    expect(screen.getByTestId('agent-approval').closest('main')).toBeNull();
    expect(screen.getByTestId('agent-approve-skip')).toHaveFocus();
    await user.click(screen.getByTestId('tab-repository'));
    expect(screen.getByTestId('agent-approval')).toBeVisible();
    await user.click(screen.getByTestId('agent-approve-skip'));
    expect(screen.queryByTestId('agent-approval')).not.toBeInTheDocument();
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

    await act(() => useSessionStore.getState().loadDemoSession());
    act(() => {
      useSessionStore.setState({
        actions: manyActions,
        activeTab: 'overview',
      });
    });

    await user.click(await screen.findByTestId('section-steps'));
    expect(screen.getByTestId('virtualized-actions-list')).toBeInTheDocument();

    // Filter down to inputs (102 items -> non-virtualized list, expandable)
    await user.click(screen.getByTestId('actions-filter'));
    await user.click(screen.getByTestId('actions-filter-option-input'));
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
    await user.click(screen.getByRole('button', { name: 'Activity' }));
    expect(screen.getByTestId('metric-coverage')).toBeInTheDocument();
    expect(screen.getByTestId('metric-pass-rate')).toHaveTextContent('100%');
    expect(screen.getByText('Activity over time')).toBeInTheDocument();
    expect(screen.getByText('Breakdown')).toBeInTheDocument();

    await user.click(screen.getByTestId('tab-export'));
    await user.click(screen.getByTestId('export-functional-toggle'));
    expect(screen.getByTestId('export-summary')).toBeInTheDocument();
    expect(screen.getByTestId('export-download-btn')).toBeEnabled();
    expect(screen.getByRole('radio', { name: 'Playwright (.spec.ts)' })).toBeChecked();

    await user.click(screen.getByTestId('export-download-btn'));
    expect(screen.getByTestId('export-preview')).toHaveTextContent(
      "import { test, expect } from '@playwright/test';"
    );

    await user.click(screen.getByTestId('export-format').querySelector('input[value="md"]')!);
    await user.click(screen.getByTestId('export-download-btn'));
    expect(screen.getByTestId('export-preview')).toHaveTextContent('## Test Steps');
    expect(screen.getByTestId('export-preview')).toHaveTextContent(
      'Click on "Sign in" button'
    );
  });

  it('shows QA, Staging, UAT environment options and supports adding a custom environment via +', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(useSessionStore.getState().hydrated).toBe(true);
    });

    expect(screen.getByText('Environment')).toBeInTheDocument();

    // Open Environment dropdown and verify QA, Staging, UAT options
    await user.click(screen.getByTestId('environment-select'));
    expect(screen.getByTestId('environment-option-qa')).toHaveTextContent('QA');
    expect(screen.getByTestId('environment-option-staging')).toHaveTextContent('Staging');
    expect(screen.getByTestId('environment-option-uat')).toHaveTextContent('UAT');

    // Select QA
    await user.click(screen.getByTestId('environment-option-qa'));
    expect(screen.getByTestId('detail-origin')).toHaveTextContent('qa.example.com');
    expect(screen.getByTestId('start-recording-btn')).toBeEnabled();

    // Click + button to add a custom environment
    await user.click(screen.getByTestId('add-environment-btn'));
    expect(screen.getByTestId('custom-environment-form')).toBeInTheDocument();

    // Empty submit shows inline validation error
    await user.click(screen.getByTestId('save-environment-btn'));
    expect(screen.getByText('Enter an environment name.')).toBeInTheDocument();

    // Enter custom environment name and submit
    await user.type(screen.getByTestId('custom-environment-input'), 'Pre-Prod');
    await user.click(screen.getByTestId('save-environment-btn'));

    expect(screen.queryByTestId('custom-environment-form')).not.toBeInTheDocument();
    expect(screen.getByTestId('environment-select')).toHaveTextContent('Pre-Prod');
    expect(screen.getByTestId('detail-origin')).toHaveTextContent('pre-prod.example.com');
    expect(screen.getByTestId('start-recording-btn')).toBeEnabled();
  });

  it('allows adding and switching pages during recording and displays page tags in Actions and Export', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(useSessionStore.getState().hydrated).toBe(true);
    });

    // Select QA environment
    await user.click(screen.getByTestId('environment-select'));
    await user.click(screen.getByTestId('environment-option-qa'));

    // Add "Order page" before starting
    await user.click(screen.getByTestId('add-page-btn'));
    await user.type(screen.getByTestId('custom-page-input'), 'Order page');
    await user.click(screen.getByTestId('save-page-btn'));
    expect(screen.getByTestId('page-select')).toHaveTextContent('Order page');

    // Start recording and add a checkpoint on Order page
    await user.click(screen.getByTestId('start-recording-btn'));
    await user.click(await screen.findByTestId('toggle-add-checkpoint'));
    await user.click(screen.getByTestId('pick-element-btn'));
    await user.click(screen.getByTestId('submit-checkpoint-btn'));

    // Add & switch to "Checkout page" mid-recording
    await user.click(screen.getByTestId('add-page-btn'));
    await user.type(screen.getByTestId('custom-page-input'), 'Checkout page');
    await user.click(screen.getByTestId('save-page-btn'));
    expect(screen.getByTestId('page-select')).toHaveTextContent('Checkout page');

    await user.click(await screen.findByTestId('toggle-add-checkpoint'));
    await user.click(screen.getByTestId('pick-element-btn'));
    await user.click(screen.getByTestId('submit-checkpoint-btn'));

    // Verify the steps list (inside the Record tab) shows each step's page tag
    expect(await screen.findByTestId('action-page-1')).toHaveTextContent('Order page');
    expect(await screen.findByTestId('action-page-2')).toHaveTextContent('Checkout page');
    await user.click(screen.getByTestId('action-row-1'));
    expect(screen.getByTestId('action-details-1')).toHaveTextContent('Order page');

    // Verify Playwright export includes page tags in the Export tab
    await user.click(screen.getByTestId('tab-export'));
    await user.click(screen.getByTestId('export-functional-toggle'));
    await user.click(screen.getByTestId('export-download-btn'));
    expect(screen.getByTestId('export-preview')).toHaveTextContent('[Order page]');
    expect(screen.getByTestId('export-preview')).toHaveTextContent('[Checkout page]');
  });
});

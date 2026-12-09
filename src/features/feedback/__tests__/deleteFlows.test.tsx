import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../../entrypoints/sidepanel/App';
import { useFeedbackStore } from '../../../shared/confirm';
import { db, clearSessionDatabase } from '../../../storage/db';
import { useSessionStore } from '../../../store/useSessionStore';

describe('delete flows', () => {
  beforeEach(async () => {
    useFeedbackStore.setState({ request: null, toasts: [] });
    window.localStorage.clear();
    useSessionStore.getState().cleanupSubscription();
    await clearSessionDatabase();
    await db.sessionRuns.clear();
    await db.scanRuns.clear();
    useSessionStore.setState({
      targets: [], selectedTargetId: null, pages: [], currentPageName: null, session: null,
      actions: [], checkpoints: [], activeDurationMs: 0, activeTab: 'overview', hydrated: false,
      isBusy: false, error: null, customTargetIds: [], runHistory: [],
    });
  });

  it('deletes one step behind an animated confirmation and renumbers the rest', async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(useSessionStore.getState().hydrated).toBe(true));
    await act(() => useSessionStore.getState().loadDemoSession());
    await user.click(screen.getByTestId('tab-actions'));
    const before = useSessionStore.getState().actions.length;
    await user.click(screen.getByTestId('action-row-2'));
    await user.click(screen.getByTestId('action-delete-2'));

    const dialog = await screen.findByTestId('confirm-dialog');
    expect(dialog).toHaveAttribute('role', 'alertdialog');
    expect(screen.getByTestId('confirm-cancel')).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument());
    expect(useSessionStore.getState().actions).toHaveLength(before);

    await user.click(screen.getByTestId('action-delete-2'));
    await user.click(await screen.findByTestId('confirm-accept'));
    await waitFor(() => expect(useSessionStore.getState().actions).toHaveLength(before - 1));
    expect(useSessionStore.getState().actions.map((a) => a.step)).toEqual(
      Array.from({ length: before - 1 }, (_, i) => i + 1)
    );
    expect(await screen.findByTestId('toast')).toHaveTextContent('Step #2 deleted');
  });

  it('master delete requires typing DELETE and wipes data from every tab', async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(useSessionStore.getState().hydrated).toBe(true));
    await act(() => useSessionStore.getState().loadDemoSession());
    await act(async () => { await useSessionStore.getState().addPage('Checkout'); });
    expect(useSessionStore.getState().actions.length).toBeGreaterThan(0);

    await user.click(screen.getByTestId('tab-export'));
    await user.click(screen.getByTestId('delete-all-btn'));
    const accept = await screen.findByTestId('confirm-accept');
    expect(accept).toBeDisabled();
    expect(screen.getByTestId('confirm-dialog')).toHaveTextContent('recorded step');
    await user.type(screen.getByTestId('confirm-input'), 'delete');
    expect(accept).toBeEnabled();
    await user.click(accept);

    expect(await screen.findByTestId('toast')).toHaveTextContent('All data deleted');
    const state = useSessionStore.getState();
    expect(state.actions).toEqual([]);
    expect(state.pages).toEqual([]);
    expect(state.runHistory).toEqual([]);
    expect(await db.sessions.count()).toBe(0);
    expect(await db.sessionRuns.count()).toBe(0);
    expect(window.localStorage.getItem('bhramastra:savedPages')).toBeNull();
  });

  it('removes only custom environments', async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(useSessionStore.getState().hydrated).toBe(true));
    await user.click(screen.getByTestId('environment-select'));
    await user.click(await screen.findByTestId('environment-option-qa'));
    expect(screen.queryByTestId('remove-environment-btn')).not.toBeInTheDocument();

    await act(async () => { await useSessionStore.getState().addCustomEnvironment('Sandbox'); });
    await user.click(await screen.findByTestId('remove-environment-btn'));
    await user.click(await screen.findByTestId('confirm-accept'));
    await waitFor(() => expect(useSessionStore.getState().targets.some((t) => t.label === 'Sandbox')).toBe(false));
  });
});

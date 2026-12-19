import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFeedbackStore } from '../../../shared/confirm';
import { useSessionStore } from '../../../store/useSessionStore';
import { OverviewTab } from '../OverviewTab';

const start = vi.fn(async () => {});
const target = { id: 't1', label: 'QA', origin: 'https://qa.test' };

function setStore(finished: boolean) {
  useSessionStore.setState({
    targets: [target],
    selectedTargetId: 't1',
    isBusy: false,
    startRecording: start,
    session: finished ? ({ status: 'stopped', gaps: [], origin: 'https://qa.test' } as never) : null,
    actions: finished ? ([{ id: 'a1' }, { id: 'a2' }] as never) : [],
    checkpoints: finished ? ([{ id: 'c1' }] as never) : [],
  } as never);
}

async function openAgain() {
  const again = screen.queryByTestId('start-recording-btn');
  if (again) return again;
  await userEvent.click(screen.getByRole('button', { name: /Record again/ }));
  return screen.getByTestId('start-recording-btn');
}

beforeEach(() => start.mockClear());
afterEach(() => useFeedbackStore.setState({ request: null }));

describe('OverviewTab replacing a saved session', () => {
  it('asks first and keeps the session on cancel', async () => {
    setStore(true);
    render(<OverviewTab />);
    await userEvent.click(await openAgain());
    const req = useFeedbackStore.getState().request;
    expect(req?.description).toContain('2 steps and 1 checkpoint ');
    req?.resolve(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(start).not.toHaveBeenCalled();
  });

  it('starts after confirming', async () => {
    setStore(true);
    render(<OverviewTab />);
    await userEvent.click(await openAgain());
    useFeedbackStore.getState().request?.resolve(true);
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  });

  it('does not ask for the first recording', async () => {
    setStore(false);
    render(<OverviewTab />);
    await userEvent.click(screen.getByTestId('start-recording-btn'));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(useFeedbackStore.getState().request).toBeNull();
  });
});

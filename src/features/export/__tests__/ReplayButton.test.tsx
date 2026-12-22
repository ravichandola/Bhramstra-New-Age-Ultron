import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReplayResult } from '../../../scan/messages';
import { useReplayStore } from '../../../store/useReplayStore';
import type { ActionItem, CheckpointItem, RecordingSession } from '../../../types/session';

const replaySession = vi.fn<() => Promise<ReplayResult>>();
const cancelReplay = vi.fn(async () => {});
vi.mock('../../../services/replayService', async (original) => ({
  ...(await original<typeof import('../../../services/replayService')>()),
  replaySession: () => replaySession(),
  cancelReplay: () => cancelReplay(),
}));
const { ReplayButton } = await import('../ReplayButton');
const { ReplayCancelledError } = await import('../../../services/replayService');

const session = { id: 's1' } as RecordingSession;

beforeEach(() => {
  replaySession.mockReset();
  cancelReplay.mockClear();
  useReplayStore.setState(useReplayStore.getInitialState());
});

describe('ReplayButton', () => {
  it('shows a cancelled replay as cancelled, never as Green', async () => {
    replaySession.mockRejectedValueOnce(new ReplayCancelledError());
    render(<ReplayButton session={session} actions={[]} checkpoints={[]} />);

    await userEvent.click(screen.getByTestId('replay-btn'));

    expect(await screen.findByTestId('replay-cancelled')).toHaveTextContent('Replay cancelled. Steps that already ran may have changed data.');
    expect(screen.queryByTestId('replay-result')).not.toBeInTheDocument();
    expect(screen.queryByTestId('replay-error')).not.toBeInTheDocument();
  });

  it('offers Cancel while the replay runs and passes it on', async () => {
    let finish!: (r: ReplayResult) => void;
    replaySession.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    render(<ReplayButton session={session} actions={[]} checkpoints={[]} />);

    await userEvent.click(screen.getByTestId('replay-btn'));
    await userEvent.click(await screen.findByTestId('replay-cancel-btn'));

    expect(cancelReplay).toHaveBeenCalledTimes(1);
    finish({ passed: true, durationMs: 1, steps: [] });
    expect(await screen.findByTestId('replay-result')).toBeInTheDocument();
  });

  it('shows other failures as an error', async () => {
    replaySession.mockRejectedValueOnce(new Error('Replay needs the local companion.'));
    render(<ReplayButton session={session} actions={[]} checkpoints={[]} />);

    await userEvent.click(screen.getByTestId('replay-btn'));

    expect(await screen.findByTestId('replay-error')).toHaveTextContent('Replay needs the local companion.');
    expect(screen.queryByTestId('replay-cancelled')).not.toBeInTheDocument();
  });

  const green: ReplayResult = { passed: true, durationMs: 900, steps: [{ title: 'Step 1: Click on "Submit order" button', status: 'passed' }] };
  const check = { id: 'cp1', sessionId: 's1', kind: 'text_equals', selector: '#outcome', expectedValue: 'Order saved', actualValue: 'Order saved', status: 'pass', createdAt: 2 } as CheckpointItem;
  const condition = { ...check, id: 'if-1' } as CheckpointItem;
  const conditionStep = { id: 'if-1', sessionId: 's1', step: 1, kind: 'checkpoint', elementType: 'checkpoint', label: 'If', selector: '#x', timestamp: 1, durationMs: 0, result: 'Passed', decides: 'branch1' } as ActionItem;

  it('says when a Green replay checked nothing about the outcome', async () => {
    replaySession.mockResolvedValueOnce(green);
    render(<ReplayButton session={session} actions={[]} checkpoints={[]} />);

    await userEvent.click(screen.getByTestId('replay-btn'));

    expect(await screen.findByTestId('replay-result')).toHaveTextContent('Green');
    expect(screen.getByTestId('replay-no-checks')).toHaveTextContent('nothing checked the outcome');
  });

  it('does not count an If condition as a check of the outcome', async () => {
    replaySession.mockResolvedValueOnce(green);
    render(<ReplayButton session={session} actions={[conditionStep]} checkpoints={[condition]} />);

    await userEvent.click(screen.getByTestId('replay-btn'));

    expect(await screen.findByTestId('replay-no-checks')).toBeInTheDocument();
  });

  it('says nothing extra when a check ran, or when the replay failed', async () => {
    replaySession.mockResolvedValueOnce(green);
    const { unmount } = render(<ReplayButton session={session} actions={[]} checkpoints={[check]} />);
    await userEvent.click(screen.getByTestId('replay-btn'));
    expect(await screen.findByTestId('replay-result')).toHaveTextContent('Green');
    expect(screen.queryByTestId('replay-no-checks')).not.toBeInTheDocument();
    unmount();

    replaySession.mockResolvedValueOnce({ ...green, passed: false, error: 'Timeout' });
    render(<ReplayButton session={session} actions={[]} checkpoints={[]} />);
    await userEvent.click(screen.getByTestId('replay-btn'));
    expect(await screen.findByTestId('replay-result')).toHaveTextContent('Failed');
    expect(screen.queryByTestId('replay-no-checks')).not.toBeInTheDocument();
  });

  it('says that an upload used a stand-in file, whatever the result', async () => {
    const upload = { id: 'up1', sessionId: 's1', step: 1, kind: 'input', elementType: 'file', label: 'Upload "a.pdf"', selector: '#file', inputValue: 'a.pdf', timestamp: 1, durationMs: 0, result: 'Selected file "a.pdf"' } as ActionItem;
    replaySession.mockResolvedValueOnce({ ...green, passed: false, error: 'Timeout' });
    render(<ReplayButton session={session} actions={[upload]} checkpoints={[]} />);

    await userEvent.click(screen.getByTestId('replay-btn'));

    expect(await screen.findByTestId('replay-upload-stand-in')).toHaveTextContent('stand-in file with the recorded name');
  });

  it('says nothing about uploads when the replay has none', async () => {
    replaySession.mockResolvedValueOnce(green);
    render(<ReplayButton session={session} actions={[]} checkpoints={[check]} />);
    await userEvent.click(screen.getByTestId('replay-btn'));
    expect(await screen.findByTestId('replay-result')).toBeInTheDocument();
    expect(screen.queryByTestId('replay-upload-stand-in')).not.toBeInTheDocument();
  });
});

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReplayResult } from '../../../scan/messages';
import { useReplayStore } from '../../../store/useReplayStore';
import type { RecordingSession } from '../../../types/session';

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
});

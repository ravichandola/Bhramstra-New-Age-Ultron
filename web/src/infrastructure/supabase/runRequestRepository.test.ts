import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabaseRunRequestRepository } from './runRequestRepository';

type Status = 'SUBSCRIBED' | 'CHANNEL_ERROR' | 'TIMED_OUT' | 'CLOSED';

/** A Realtime channel the test drives: presence state, presence sync and subscribe status. */
function fakeChannel() {
  const ch = {
    topic: '',
    options: undefined as unknown,
    present: {} as Record<string, unknown[]>,
    sync: null as null | (() => void),
    status: null as null | ((s: Status) => void),
    on: vi.fn((_type: string, _filter: unknown, fn: () => void) => {
      ch.sync = fn;
      return ch;
    }),
    subscribe: vi.fn((fn: (s: Status) => void) => {
      ch.status = fn;
      return ch;
    }),
    presenceState: () => ch.present,
  };
  return ch;
}

let channel: ReturnType<typeof fakeChannel>;
let userId: string | null;
const sb = {
  auth: { getSession: vi.fn(async () => ({ data: { session: userId ? { user: { id: userId } } : null } })) },
  realtime: { setAuth: vi.fn(async () => undefined) },
  channel: vi.fn((topic: string, options: unknown) => {
    channel.topic = topic;
    channel.options = options;
    return channel;
  }),
  removeChannel: vi.fn(async () => 'ok'),
};
const repo = supabaseRunRequestRepository(() => sb as unknown as SupabaseClient);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.clearAllMocks();
  channel = fakeChannel();
  userId = 'user-1';
});

describe('watchRunner', () => {
  it("watches presence on the person's own private run channel", async () => {
    repo.watchRunner!('ws-1', vi.fn());
    await flush();
    expect(sb.realtime.setAuth).toHaveBeenCalled();
    expect(channel.topic).toBe('runs:ws-1:user-1');
    expect(channel.options).toMatchObject({ config: { private: true } });
    expect(channel.on).toHaveBeenCalledWith('presence', { event: 'sync' }, expect.any(Function));
  });

  it('says live while the side panel is present, and not once it leaves', async () => {
    const onChange = vi.fn();
    repo.watchRunner!('ws-1', onChange);
    await flush();
    channel.present = { 'side-panel': [{ since: 'now' }] };
    channel.sync!();
    channel.present = {};
    channel.sync!();
    expect(onChange.mock.calls).toEqual([[true], [false]]);
  });

  it.each<Status>(['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'])('says not live on %s', async (status) => {
    const onChange = vi.fn();
    repo.watchRunner!('ws-1', onChange);
    await flush();
    channel.status!('SUBSCRIBED');
    channel.status!(status);
    expect(onChange.mock.calls).toEqual([[false]]);
  });

  it('joins nothing when nobody is signed in', async () => {
    userId = null;
    const onChange = vi.fn();
    repo.watchRunner!('ws-1', onChange);
    await flush();
    expect(sb.channel).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('says not live when the session cannot be read', async () => {
    sb.auth.getSession.mockRejectedValueOnce(new Error('storage'));
    const onChange = vi.fn();
    repo.watchRunner!('ws-1', onChange);
    await flush();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('leaves the channel and says nothing more once stopped', async () => {
    const onChange = vi.fn();
    const stop = repo.watchRunner!('ws-1', onChange);
    await flush();
    stop();
    expect(sb.removeChannel).toHaveBeenCalledWith(channel);
    channel.present = { 'side-panel': [{}] };
    channel.sync!();
    channel.status!('CLOSED');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('does not join when stopped before the session was read', async () => {
    const stop = repo.watchRunner!('ws-1', vi.fn());
    stop();
    await flush();
    expect(sb.channel).not.toHaveBeenCalled();
  });
});

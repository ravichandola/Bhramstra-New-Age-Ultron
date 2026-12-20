import { beforeEach, describe, expect, it, vi } from 'vitest';

type Status = 'SUBSCRIBED' | 'CHANNEL_ERROR' | 'TIMED_OUT' | 'CLOSED';

/** A Realtime channel that the test drives: it records what was asked and lets the test send events. */
function fakeChannel() {
  const ch = {
    topic: '',
    options: undefined as unknown,
    broadcast: null as null | (() => void),
    status: null as null | ((s: Status) => void),
    on: vi.fn((_type: string, _filter: unknown, fn: () => void) => {
      ch.broadcast = fn;
      return ch;
    }),
    subscribe: vi.fn((fn: (s: Status) => void) => {
      ch.status = fn;
      return ch;
    }),
    track: vi.fn(async () => 'ok'),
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

vi.mock('../supabase', () => ({ supabase: () => sb }));

const { supabaseRunQueue } = await import('../runQueue');

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const listen = () => {
  const onSignal = vi.fn();
  const onStatus = vi.fn();
  const leave = supabaseRunQueue.listen!('ws-1', { onSignal, onStatus });
  return { onSignal, onStatus, leave };
};

beforeEach(() => {
  vi.clearAllMocks();
  channel = fakeChannel();
  userId = 'user-1';
});

describe('supabaseRunQueue.listen', () => {
  it("joins the person's own private run channel with their token", async () => {
    listen();
    await flush();
    expect(sb.realtime.setAuth).toHaveBeenCalled();
    expect(channel.topic).toBe('runs:ws-1:user-1');
    expect(channel.options).toMatchObject({ config: { private: true } });
    expect(channel.on).toHaveBeenCalledWith('broadcast', { event: 'run_request' }, expect.any(Function));
  });

  it('says push works once joined, and is present so the console can see the panel', async () => {
    const { onStatus } = listen();
    await flush();
    channel.status!('SUBSCRIBED');
    expect(onStatus).toHaveBeenCalledExactlyOnceWith(true);
    expect(channel.track).toHaveBeenCalledOnce();
  });

  it('is present again and says push works again after the channel rejoins', async () => {
    const { onStatus } = listen();
    await flush();
    channel.status!('SUBSCRIBED');
    channel.status!('CHANNEL_ERROR');
    channel.status!('SUBSCRIBED');
    expect(onStatus.mock.calls).toEqual([[true], [false], [true]]);
    expect(channel.track).toHaveBeenCalledTimes(2);
  });

  it('passes on a broadcast as a signal', async () => {
    const { onSignal } = listen();
    await flush();
    channel.broadcast!();
    expect(onSignal).toHaveBeenCalledOnce();
  });

  it.each<Status>(['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'])('says push is down on %s', async (status) => {
    const { onStatus } = listen();
    await flush();
    channel.status!(status);
    expect(onStatus).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('says push is down when nobody is signed in, without joining', async () => {
    userId = null;
    const { onStatus } = listen();
    await flush();
    expect(onStatus).toHaveBeenCalledExactlyOnceWith(false);
    expect(sb.channel).not.toHaveBeenCalled();
  });

  it('says push is down when the session cannot be read', async () => {
    sb.auth.getSession.mockRejectedValueOnce(new Error('storage'));
    const { onStatus } = listen();
    await flush();
    expect(onStatus).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('leaves the channel and reports nothing more once left', async () => {
    const { onSignal, onStatus, leave } = listen();
    await flush();
    leave();
    expect(sb.removeChannel).toHaveBeenCalledWith(channel);
    channel.status!('CLOSED');
    channel.broadcast!();
    expect(onStatus).not.toHaveBeenCalled();
    expect(onSignal).not.toHaveBeenCalled();
  });

  it('does not join when left before the session was read', async () => {
    const { leave } = listen();
    leave();
    await flush();
    expect(sb.channel).not.toHaveBeenCalled();
  });
});

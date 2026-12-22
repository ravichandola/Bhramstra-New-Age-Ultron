import { useCallback, useEffect, useRef, useState } from 'react';
import type { WorkbenchRunnerState } from '@bhramastra/api-contracts';
import type { WorkbenchSendInput } from '../../application/ports';
import { useServices } from '../../application/services';
import { CONNECTING, IDLE, isBusy, nextSendState, type SendState } from './sendState';

export interface WorkbenchSend {
  available: boolean;
  state: SendState;
  elapsedMs: number | null;
  busy: boolean;
  send(request: Pick<WorkbenchSendInput, 'definition' | 'variables' | 'attachments' | 'allowedHosts'>): boolean;
  cancel(): void;
  reset(): void;
  /** Which runners the extension reports. Empty when it has no list (an older extension), so only the browser runner shows. */
  runners?: readonly WorkbenchRunnerState[];
  /** The runner the next Send uses. */
  runner?: 'browser' | 'companion';
  chooseRunner?(runner: 'browser' | 'companion'): void;
  /** Asks the extension again, for after the person installs or starts the companion. */
  refreshRunners?(): void;
}

/** One send at a time for the signed-in person and the selected workspace. Leaving the page cancels it. */
export function useWorkbenchSend(userId: string, workspaceId: string): WorkbenchSend {
  const { workbenchConnection } = useServices();
  const [state, setState] = useState<SendState>(IDLE);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const running = useRef<{ cancel(): void } | null>(null);
  const generation = useRef(0);
  const [runners, setRunners] = useState<readonly WorkbenchRunnerState[]>([]);
  const [chosen, setChosen] = useState<'browser' | 'companion'>('browser');
  const refreshRunners = useCallback(() => {
    const ask = workbenchConnection?.runners;
    if (!ask) return;
    void ask.call(workbenchConnection).then((list) => setRunners(list === 'unavailable' ? [] : list)).catch(() => setRunners([]));
  }, [workbenchConnection]);
  useEffect(refreshRunners, [refreshRunners]);
  // The Computer runner is chosen only while the companion answers; otherwise the next Send goes from the browser.
  const companionReady = runners.some((r) => r.runner === 'companion' && r.state === 'ready');
  const runner = chosen === 'companion' && companionReady ? 'companion' : 'browser';

  const stop = useCallback(() => {
    generation.current++;
    running.current?.cancel();
    running.current = null;
  }, []);
  useEffect(() => stop, [stop]);

  const send = useCallback((request: Pick<WorkbenchSendInput, 'definition' | 'variables' | 'attachments' | 'allowedHosts'>): boolean => {
    if (!workbenchConnection || running.current) return false;
    const mine = ++generation.current;
    // The clock restarts when the person approves, so waiting for the approval window is not counted.
    let startedAt = performance.now();
    setElapsedMs(null);
    setState(CONNECTING);
    running.current = workbenchConnection.send({ userId, workspaceId, ...request, ...(runner === 'companion' ? { runner } : {}) }, (update) => {
      if (generation.current !== mine) return;
      if (update.kind === 'approved') startedAt = performance.now();
      setState((current) => nextSendState(current, update));
      if (update.kind !== 'approval_required' && update.kind !== 'approved' && !(update.kind === 'event' && !update.final)) {
        running.current = null;
        setElapsedMs(Math.round(performance.now() - startedAt));
      }
    });
    return true;
  }, [workbenchConnection, userId, workspaceId, runner]);

  return {
    available: workbenchConnection !== undefined,
    state,
    elapsedMs,
    busy: isBusy(state),
    send,
    cancel: () => running.current?.cancel(),
    reset: () => { stop(); setState(IDLE); setElapsedMs(null); },
    runners,
    runner,
    chooseRunner: setChosen,
    refreshRunners,
  };
}

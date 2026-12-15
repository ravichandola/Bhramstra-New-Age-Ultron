import { useEffect, useRef, useState } from 'react';
import { FunctionalRunnerError, type FunctionalRunner } from '../../application/ports';
import { isActive, type FunctionalRun, type TestEvent } from '../../domain/functionalTests';

export const POLL_MS = 1000;
export const MAX_POLL_MS = 5000;

export interface RunView {
  run: FunctionalRun | null;
  /** Every test that has finished, in order. */
  tests: Extract<TestEvent, { type: 'testEnd' }>[];
  error: string | null;
}

/**
 * Follows one run: asks for new events once a second while it is going (backing off to 5 s while the dev server
 * does not answer), then stops. Reading a finished run asks until it has every event, then stops.
 */
export function useFunctionalRun(runner: FunctionalRunner, id: string | null, onEnd?: (run: FunctionalRun) => void): RunView {
  const [view, setView] = useState<RunView>({ run: null, tests: [], error: null });
  // The latest onEnd, so a new function on each render does not restart the polling.
  const endRef = useRef(onEnd);
  endRef.current = onEnd;

  useEffect(() => {
    setView({ run: null, tests: [], error: null });
    if (!id) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let after = 0;
    let delay = POLL_MS;
    let wasActive = false;

    const tick = async () => {
      try {
        const answer = await runner.progress(id, after);
        if (stopped) return;
        if (!answer) {
          setView((v) => ({ ...v, error: 'This run is not here any more.' }));
          return;
        }
        after = answer.next;
        delay = POLL_MS;
        const finished = answer.events.filter((e): e is Extract<TestEvent, { type: 'testEnd' }> => e.type === 'testEnd');
        setView((v) => ({ run: answer.run, tests: finished.length ? [...v.tests, ...finished] : v.tests, error: null }));
        const going = isActive(answer.run);
        if (going) wasActive = true;
        else if (wasActive) endRef.current?.(answer.run);
        // A finished run with more events than one answer holds: read on at once.
        if (!going && answer.events.length < 500) return;
        timer = setTimeout(tick, going ? delay : 0);
      } catch (error) {
        if (stopped) return;
        const message = error instanceof FunctionalRunnerError ? error.message : 'The test runner failed.';
        setView((v) => ({ ...v, error: message }));
        if (error instanceof FunctionalRunnerError && error.kind === 'forbidden') return;
        delay = Math.min(MAX_POLL_MS, delay * 2);
        timer = setTimeout(tick, delay);
      }
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [runner, id]);

  return view;
}

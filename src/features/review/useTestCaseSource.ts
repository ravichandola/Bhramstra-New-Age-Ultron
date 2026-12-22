import { useEffect, useState } from 'react';
import { db } from '../../storage/db';
import { useSessionStore } from '../../store/useSessionStore';
import { withCopied } from '../../testcase/transfer';
import type { TestCase } from '../../testcase/types';
import type { ActionItem, CheckpointItem, RecordingSession } from '../../types/session';

export interface Source { session: RecordingSession; actions: ActionItem[]; checkpoints: CheckpointItem[] }

/** The recording behind a test case: live if it is the current one, else its saved run snapshot. */
export function useSource(sessionId: string, shared?: TestCase['recording']): Source | null {
  const session = useSessionStore((s) => s.session);
  const actions = useSessionStore((s) => s.actions);
  const checkpoints = useSessionStore((s) => s.checkpoints);
  const [saved, setSaved] = useState<Source | null>(null);
  const isCurrent = session?.id === sessionId;
  useEffect(() => {
    if (isCurrent) return;
    let active = true;
    void db.sessionRuns.get(sessionId).then((run) => {
      if (active && run) setSaved({ session: run.session, actions: run.actions, checkpoints: run.checkpoints });
    });
    return () => { active = false; };
  }, [isCurrent, sessionId]);
  const base = isCurrent && session ? { session, actions, checkpoints } : saved;
  // Steps copied from another test case live only in the test case's own recording.
  if (base) return shared ? withCopied(base, shared) : base;
  // A test case from a teammate carries its own (redacted) recording.
  return shared ? { session: shared.session, actions: shared.actions, checkpoints: shared.checkpoints } : null;
}

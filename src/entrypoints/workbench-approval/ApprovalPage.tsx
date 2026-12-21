import { Button, Card } from '@bhramastra/ui';
import { useEffect, useState } from 'react';

/** Allow stays off for this long after the window gets focus, so a click meant for the Console cannot land on it. */
export const ARM_DELAY_MS = 1_000;
import { DECISION_TYPE, PENDING_KEY, type PendingApproval } from '../../apiWorkbench/approvalPrompt';

type View = { state: 'loading' } | { state: 'gone' } | { state: 'ready'; pending: PendingApproval };

/** Pure so a test can feed it storage and a sender. */
export function readPending(stored: unknown, id: string, now: number): PendingApproval | null {
  if (typeof stored !== 'object' || stored === null) return null;
  const p = stored as Partial<PendingApproval>;
  const strings = [p.id, p.userId, p.workspaceName, p.consoleOrigin, p.origin, p.method];
  if (p.id !== id || strings.some((s) => typeof s !== 'string') || typeof p.expiresAt !== 'number') return null;
  return p.expiresAt > now ? (p as PendingApproval) : null;
}

export function ApprovalPage({ id }: { id: string }) {
  const [view, setView] = useState<View>({ state: 'loading' });
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      setArmed(false);
      if (document.hasFocus() && document.visibilityState === 'visible') timer = setTimeout(() => setArmed(true), ARM_DELAY_MS);
    };
    const disarm = () => { clearTimeout(timer); setArmed(false); };
    arm();
    window.addEventListener('focus', arm);
    window.addEventListener('blur', disarm);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', arm);
      window.removeEventListener('blur', disarm);
    };
  }, []);

  useEffect(() => {
    void chrome.storage.session.get(PENDING_KEY).then((items) => {
      const pending = readPending(items[PENDING_KEY], id, Date.now());
      setView(pending ? { state: 'ready', pending } : { state: 'gone' });
    });
  }, [id]);

  function decide(allow: boolean) {
    void chrome.runtime.sendMessage({ type: DECISION_TYPE, id, allow }).catch(() => undefined).finally(() => window.close());
  }

  if (view.state === 'loading') return null;
  if (view.state === 'gone') {
    return (
      <main className="p-4">
        <p className="text-[13px] text-muted">This request has ended. Send it again from the Console.</p>
        <Button className="mt-3" onClick={() => window.close()}>Close</Button>
      </main>
    );
  }
  const { pending } = view;
  return (
    <main className="flex flex-col gap-3 p-4">
      <h1 className="text-[16px] font-semibold text-text">Allow this API destination?</h1>
      <Card as="section" aria-label="Request details">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
          <dt className="text-muted">Console</dt><dd className="break-all">{pending.consoleOrigin}</dd>
          <dt className="text-muted">Workspace</dt><dd className="break-all">{pending.workspaceName}</dd>
          <dt className="text-muted">Method</dt><dd>{pending.method}</dd>
          <dt className="text-muted">Destination</dt><dd className="break-all font-semibold">{pending.origin}</dd>
        </dl>
      </Card>
      <p className="text-[12.5px] text-muted">
        Requests to this address will be sent from this browser without its cookies. You can remove the
        destination later in the extension.
      </p>
      <div className="flex gap-2">
        <Button variant="primary" disabled={!armed} onClick={() => decide(true)}>Allow this destination</Button>
        <Button onClick={() => decide(false)}>Deny</Button>
      </div>
    </main>
  );
}

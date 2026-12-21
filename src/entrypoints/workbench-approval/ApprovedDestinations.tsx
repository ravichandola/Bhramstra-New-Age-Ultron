import { Button, Card, EmptyState } from '@bhramastra/ui';
import { ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  APPROVALS_KEY, REMOVE_TYPE, approvedOriginsFor, parseApprovals,
} from '../../apiWorkbench/destinationApprovals';
import { createSupabaseWorkbenchAccess } from '../../apiWorkbench/workbenchAccess';

type View = { state: 'loading' } | { state: 'signed_out' } | { state: 'ready'; origins: string[] };

/** The destinations this account has approved for API Workbench, with a way to take each one back. */
export function ApprovedDestinations() {
  const [view, setView] = useState<View>({ state: 'loading' });
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const userId = await createSupabaseWorkbenchAccess()?.currentUserId().catch(() => null);
    if (!userId) return setView({ state: 'signed_out' });
    const stored = (await chrome.storage.local.get(APPROVALS_KEY))[APPROVALS_KEY];
    setView({ state: 'ready', origins: approvedOriginsFor(parseApprovals(stored), userId) });
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function remove(origin: string) {
    setFailed(false);
    const reply = await chrome.runtime.sendMessage({ type: REMOVE_TYPE, origin }).catch(() => undefined) as { ok?: boolean } | undefined;
    if (!reply?.ok) setFailed(true);
    await load();
  }

  return (
    <main className="flex flex-col gap-3 p-4">
      <h1 className="text-[16px] font-semibold text-text">Approved API destinations</h1>
      <p className="text-[12.5px] text-muted">
        API Workbench sends requests from the Console to these addresses without asking again. Remove one to be asked next time.
      </p>
      {view.state === 'signed_out' && <EmptyState testId="approved-signed-out" icon={ShieldCheck} title="Sign in to see approved destinations" hint="Approvals belong to the account signed in to this extension." />}
      {view.state === 'ready' && view.origins.length === 0 && <EmptyState testId="approved-none" icon={ShieldCheck} title="No destinations approved yet" hint="A destination appears here after you allow it for API Workbench." />}
      {view.state === 'ready' && view.origins.length > 0 && (
        <Card as="section" aria-label="Approved destinations">
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {view.origins.map((origin) => (
              <li key={origin} className="flex items-center justify-between gap-3">
                <span className="break-all font-mono text-[13px]">{origin}</span>
                <Button size="small" aria-label={`Remove ${origin}`} onClick={() => void remove(origin)}>Remove</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {failed && <p role="alert" className="text-[12.5px] text-danger">Could not remove it. Try again.</p>}
    </main>
  );
}

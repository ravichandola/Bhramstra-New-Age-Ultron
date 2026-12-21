import { Button, Card, EmptyState } from '@bhramastra/ui';
import { ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  APPROVALS_KEY, REMOVE_TYPE, approvedOriginsFor, parseApprovals,
} from '../../apiWorkbench/destinationApprovals';
import { OAUTH_TOKEN_REMOVE_TYPE } from '../../apiWorkbench/oauthBridge';
import { OAUTH_TOKENS_KEY, listTokens, parseTokens, type TokenListing } from '../../apiWorkbench/oauthTokens';
import { SECRET_REMOVE_TYPE } from '../../apiWorkbench/secretBridge';
import { SECRETS_KEY, listSecrets, parseSecrets, type SecretListing } from '../../apiWorkbench/secretStore';
import { createSupabaseWorkbenchAccess } from '../../apiWorkbench/workbenchAccess';
import { SecretsList } from './SecretsList';
import { TokensList } from './TokensList';

type View =
  | { state: 'loading' }
  | { state: 'signed_out' }
  | { state: 'ready'; origins: string[]; secrets: SecretListing[]; tokens: TokenListing[]; workspaceNames: Record<string, string> };

/** The destinations this account has approved for API Workbench, with a way to take each one back. */
export function ApprovedDestinations() {
  const [view, setView] = useState<View>({ state: 'loading' });
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const access = createSupabaseWorkbenchAccess();
    const userId = await access?.currentUserId().catch(() => null);
    if (!userId) return setView({ state: 'signed_out' });
    const stored = await chrome.storage.local.get([APPROVALS_KEY, SECRETS_KEY]);
    // Tokens are kept in memory only (session storage).
    const tokenStore = await chrome.storage.session.get(OAUTH_TOKENS_KEY).catch(() => ({}));
    // Names are a convenience: without them the list says "Another workspace".
    const workspaces = (await access?.workspaces?.().catch(() => [])) ?? [];
    setView({
      state: 'ready',
      origins: approvedOriginsFor(parseApprovals(stored[APPROVALS_KEY]), userId),
      secrets: listSecrets(parseSecrets(stored[SECRETS_KEY]), userId),
      tokens: listTokens(parseTokens((tokenStore as Record<string, unknown>)[OAUTH_TOKENS_KEY]), userId),
      workspaceNames: Object.fromEntries(workspaces.flatMap((w) => (w.name ? [[w.id, w.name]] : []))),
    });
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function remove(origin: string) {
    setFailed(false);
    const reply = await chrome.runtime.sendMessage({ type: REMOVE_TYPE, origin }).catch(() => undefined) as { ok?: boolean } | undefined;
    if (!reply?.ok) setFailed(true);
    await load();
  }

  async function removeSecret(item: SecretListing) {
    setFailed(false);
    const reply = await chrome.runtime.sendMessage({
      type: SECRET_REMOVE_TYPE, workspaceId: item.workspaceId, origin: item.origin, name: item.name,
    }).catch(() => undefined) as { ok?: boolean } | undefined;
    if (!reply?.ok) setFailed(true);
    await load();
  }

  async function removeToken(item: TokenListing) {
    setFailed(false);
    const reply = await chrome.runtime.sendMessage({
      type: OAUTH_TOKEN_REMOVE_TYPE, workspaceId: item.workspaceId, origin: item.origin, settingsKey: item.settingsKey,
    }).catch(() => undefined) as { ok?: boolean } | undefined;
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
      {view.state === 'ready' && <SecretsList items={view.secrets} workspaceNames={view.workspaceNames} onRemove={(item) => void removeSecret(item)} />}
      {view.state === 'ready' && <TokensList items={view.tokens} workspaceNames={view.workspaceNames} onRemove={(item) => void removeToken(item)} />}
      {failed && <p role="alert" className="text-[12.5px] text-danger">Could not remove it. Try again.</p>}
    </main>
  );
}

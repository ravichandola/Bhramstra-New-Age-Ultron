import { Badge, Button, Note } from '@bhramastra/ui';
import { Copy, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import type { OAuthStartResult } from '../../application/ports';
import { CONNECTION_MESSAGE } from './connectionMessages';
import type { ResolvedOAuth } from './draftRequest';
import type { OAuthCheck } from './useOAuthStatus';
import type { WorkbenchSecrets } from './useWorkbenchSecrets';

export const OAUTH_MESSAGE = {
  incompatible: 'Update the Bhramastra extension to use OAuth 2.0.',
  needsSettings: 'Fill in the request URL, token URL and client ID to get a token.',
  opened: 'Sign in in the window the extension opened, then come back here.',
  busy: 'Finish the open extension window first.',
  missing_secret: 'Set the client secret first.',
  oauth_not_approved: 'The token address is not approved in the extension yet. Set the client secret to approve it.',
  oauth_token_unreachable: 'The extension could not reach the token URL.',
  oauth_token_failed: 'The provider refused the token request',
  invalid_settings: 'These OAuth 2.0 settings cannot be used. Check the addresses.',
} as const;

/** What a failed Get token says, with the provider's error name when it gave one. */
export function oauthStartMessage(result: OAuthStartResult): string | null {
  switch (result.status) {
    case 'ready': return null;
    case 'opened': return OAUTH_MESSAGE.opened;
    case 'busy': return OAUTH_MESSAGE.busy;
    case 'incompatible': return OAUTH_MESSAGE.incompatible;
    case 'missing_secret': return result.name ? `Set the secret "${result.name}" for the token address first.` : OAUTH_MESSAGE.missing_secret;
    case 'oauth_token_failed': return `${OAUTH_MESSAGE.oauth_token_failed}${result.name ? ` (${result.name})` : ''}.`;
    case 'oauth_not_approved':
    case 'oauth_token_unreachable':
    case 'invalid_settings': return OAUTH_MESSAGE[result.status];
    default: return CONNECTION_MESSAGE[result.status];
  }
}

const BADGE = {
  none: <Badge tone="warning" size="small">No token</Badge>,
  valid: <Badge tone="success" size="small">Token ready</Badge>,
  expired: <Badge tone="warning" size="small">Token expired</Badge>,
  refreshable: <Badge tone="success" size="small">Renews automatically</Badge>,
} as const;

/** Where the OAuth 2.0 token stands on this computer, with Get token, Clear, and the redirect address to register. */
export function OAuthTokenStatus({ target, check, secrets, refresh }: {
  target: ResolvedOAuth | null;
  check: OAuthCheck | null;
  secrets: WorkbenchSecrets | undefined;
  refresh: () => Promise<void>;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const result = check && check.result !== 'checking' ? check.result : null;
  const hasToken = result?.status === 'ready' && result.token !== 'none';
  const isCode = target?.oauth.grant === 'authorization_code';

  async function getToken() {
    if (!secrets || !target) return;
    setBusy(true);
    setMessage(null);
    try {
      setMessage(oauthStartMessage(await secrets.oauthStart(target)));
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    if (!secrets || !target) return;
    setBusy(true);
    setMessage(null);
    try {
      const outcome = await secrets.oauthClear(target);
      if (outcome !== 'ready') setMessage(outcome === 'invalid_settings' ? OAUTH_MESSAGE.invalid_settings : CONNECTION_MESSAGE[outcome]);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setMessage('Copy failed. Select the address and copy it by hand.');
    }
  }

  return (
    <div className="flex max-w-[46rem] flex-col gap-4 rounded-2xl border border-wb-line bg-wb-panel p-5" aria-live="polite">
      <div className="flex items-center gap-2.5 text-[14px] font-semibold text-wb-text">
        <ShieldCheck size={16} aria-hidden="true" className="text-wb-accent-soft" />
        <span>Access token</span>
      </div>
      {!secrets ? (
        <p className="m-0 text-[12.5px] text-wb-muted">Connect the Bhramastra extension to get a token.</p>
      ) : !target ? (
        <p className="m-0 text-[12.5px] text-wb-muted">{OAUTH_MESSAGE.needsSettings}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="flex items-center gap-2.5 text-[13px] text-wb-muted">
              <span>Status:</span>
              {check?.result === 'checking' && !result ? <Badge size="small">Checking…</Badge> : result?.status === 'ready' ? BADGE[result.token] : null}
              {result?.status === 'ready' && result.scope && <span className="font-mono text-[12px] text-wb-dim">{result.scope}</span>}
            </span>
            <span className="flex items-center gap-2">
              {hasToken && <Button size="small" block={false} variant="ghost" disabled={busy} onClick={() => void clear()}>Clear token</Button>}
              <Button size="small" block={false} variant={hasToken ? 'ghost' : 'primary'} disabled={busy} onClick={() => void getToken()}>
                {hasToken ? 'Get new token' : 'Get token'}
              </Button>
            </span>
          </div>
          {result && result.status !== 'ready' && (
            <Note tone="error" icon>{result.status === 'incompatible' ? OAUTH_MESSAGE.incompatible : result.status === 'invalid_settings' ? OAUTH_MESSAGE.invalid_settings : CONNECTION_MESSAGE[result.status]}</Note>
          )}
          {isCode && result?.status === 'ready' && result.redirectUri && (
            <div className="flex flex-col gap-1.5 rounded-xl border border-wb-line bg-wb-obsidian px-4 py-3">
              <span className="text-[12.5px] text-wb-muted">Add this redirect URI to your OAuth client:</span>
              <span className="flex items-center justify-between gap-3">
                <span className="min-w-0 break-all font-mono text-[12px] text-wb-text">{result.redirectUri}</span>
                <Button size="small" block={false} variant="ghost" onClick={() => void copy(result.redirectUri!)}>
                  {copied ? 'Copied' : 'Copy'}
                  <Copy size={14} aria-hidden="true" />
                </Button>
              </span>
            </div>
          )}
          {message && <Note icon tone={message === OAUTH_MESSAGE.opened || message === OAUTH_MESSAGE.busy ? 'info' : 'error'}>{message}</Note>}
          <p className="m-0 text-[12px] text-wb-dim">The token stays in the extension, in memory only. It is gone when you close the browser.</p>
        </>
      )}
    </div>
  );
}

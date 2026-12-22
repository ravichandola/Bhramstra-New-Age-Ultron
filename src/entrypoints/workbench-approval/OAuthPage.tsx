import { Button, Card, Field, Input, Note } from '@bhramastra/ui';
import { useEffect, useState } from 'react';
import { OAUTH_CALLBACK_TYPE, OAUTH_PASSWORD_TYPE, type OAuthCallbackReply } from '../../apiWorkbench/oauthBridge';
import { OAUTH_PENDING_KEY, readPendingOAuth, type PendingOAuth } from '../../apiWorkbench/oauthPrompt';

type View = { state: 'loading' } | { state: 'gone' } | { state: 'ready'; pending: PendingOAuth };
type Progress = { phase: 'idle' } | { phase: 'working' } | { phase: 'done' } | { phase: 'failed'; message: string; retry: boolean };

const FAILURE: Partial<Record<Extract<OAuthCallbackReply, { ok: false }>['code'], string>> = {
  cancelled: 'Sign-in was cancelled. Press Get token in the Console to try again.',
  expired: 'This request has ended. Press Get token in the Console again.',
  sign_in_required: 'Sign in to the Bhramastra extension, then press Get token in the Console again.',
  account_mismatch: 'Use the same account in the Console and the extension.',
  workspace_unavailable: 'The extension cannot access API Workbench in this workspace.',
  oauth_token_unreachable: 'Could not reach the token address. Check the address and your connection.',
  missing_secret: 'The client secret is not set. Set it in the Console, then press Get token again.',
  state_mismatch: 'The sign-in answer did not match this request, so it was ignored. Press Get token in the Console again.',
  redirect_mismatch: 'The sign-in answer came from an unexpected address, so it was ignored.',
  invalid_settings: 'The OAuth settings are not valid. Check the addresses in the Console.',
};

function failureMessage(reply: Extract<OAuthCallbackReply, { ok: false }>): string {
  if (reply.code === 'oauth_token_failed') {
    return `The provider did not give a token${reply.name ? ` (${reply.name})` : ''}. Check the client and the scopes, then press Get token again.`;
  }
  return FAILURE[reply.code] ?? 'Could not get a token. Press Get token in the Console again.';
}

/**
 * The window for the OAuth 2.0 password grant. It asks for a user name and password, sends them once to the worker and
 * empties the password at once, whatever the answer. They live in this page's memory while the person types, and
 * nowhere else: not in the pending entry, storage or the Console. RFC 9700 discourages the grant, and the window says so.
 */
function PasswordPanel({ pending }: { pending: PendingOAuth }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [progress, setProgress] = useState<Progress>({ phase: 'idle' });
  const { settings } = pending;
  const tokenOrigin = new URL(settings.tokenUrl).origin;
  const working = progress.phase === 'working';

  async function submit() {
    if (working || username === '' || password === '') return;
    const typed = { username, password };
    setPassword('');
    setProgress({ phase: 'working' });
    let reply: OAuthCallbackReply | undefined;
    try {
      reply = (await chrome.runtime.sendMessage({ type: OAUTH_PASSWORD_TYPE, id: pending.id, ...typed })) as OAuthCallbackReply | undefined;
    } catch {
      reply = undefined;
    }
    if (reply?.ok === true) {
      setUsername('');
      setProgress({ phase: 'done' });
      window.close();
      return;
    }
    const message = reply ? failureMessage(reply) : 'Could not get a token. Press Get token in the Console again.';
    // A refused password or an unreachable address can be tried again here. Any other answer means the extension ended it.
    const retry = reply?.ok === false && ['oauth_token_failed', 'oauth_token_unreachable', 'check_failed', 'missing_secret'].includes(reply.code);
    setProgress({ phase: 'failed', message, retry });
  }

  const ended = progress.phase === 'failed' && !progress.retry;
  return (
    <main className="flex flex-col gap-3 p-4">
      <h1 className="text-[16px] font-semibold text-text">Get a token for {new URL(pending.apiOrigin).host}</h1>
      <Card as="section" aria-label="Where it is used">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
          <dt className="text-muted">Workspace</dt><dd className="break-all">{pending.workspaceName}</dd>
          <dt className="text-muted">Token used for</dt><dd className="break-all text-[15px] font-semibold">{pending.apiOrigin}</dd>
          <dt className="text-muted">Password goes to</dt><dd className="break-all text-[15px] font-semibold">{tokenOrigin}</dd>
          <dt className="text-muted">Client</dt><dd className="break-all">{settings.clientId}</dd>
          <dt className="text-muted">Scopes</dt><dd className="break-all">{settings.scopes || 'The provider\'s default'}</dd>
        </dl>
      </Card>
      <Note tone="info" icon role="note">
        RFC 9700 discourages the password grant, because this extension then handles your password. Use it only when the
        provider offers nothing else. The password is sent once to {tokenOrigin}, is not saved and is not shown again.
        Only the token is kept, in this extension on this computer.
      </Note>
      {!ended && (
        <form className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <Field label="User name">
            <Input value={username} autoComplete="off" spellCheck={false} maxLength={256} disabled={working || progress.phase === 'done'} onChange={(event) => setUsername(event.target.value)} />
          </Field>
          <Field label="Password">
            <Input type="password" value={password} autoComplete="off" spellCheck={false} maxLength={1024} disabled={working || progress.phase === 'done'} onChange={(event) => setPassword(event.target.value)} />
          </Field>
        </form>
      )}
      {progress.phase === 'failed' && <Note tone="error" icon live="assertive">{progress.message}</Note>}
      {progress.phase === 'done' && <Note tone="success" icon live="polite">Token received. You can close this window.</Note>}
      <div className="flex gap-2">
        {!ended && (
          <Button variant="primary" disabled={working || progress.phase === 'done' || username === '' || password === ''} onClick={() => void submit()}>
            {working ? 'Getting token…' : 'Get token'}
          </Button>
        )}
        <Button onClick={() => window.close()}>{ended ? 'Close' : 'Cancel'}</Button>
      </div>
    </main>
  );
}

/**
 * The window for OAuth 2.0 authorization code with PKCE. It shows where the token is for and where the person signs
 * in, and Continue opens the provider's sign-in. The provider's answer goes to the extension's worker, which checks it
 * and gets the token. No code, token or secret is shown here or sent to the Console.
 */
export function OAuthPage({ id }: { id: string }) {
  const [view, setView] = useState<View>({ state: 'loading' });
  const [progress, setProgress] = useState<Progress>({ phase: 'idle' });

  useEffect(() => {
    void chrome.storage.session.get(OAUTH_PENDING_KEY).then((items) => {
      const pending = readPendingOAuth(items[OAUTH_PENDING_KEY], Date.now(), id);
      setView(pending ? { state: 'ready', pending } : { state: 'gone' });
    });
  }, [id]);

  async function signIn(pending: PendingOAuth) {
    if (progress.phase === 'working') return;
    setProgress({ phase: 'working' });
    let redirectUrl: string | undefined;
    try {
      redirectUrl = await chrome.identity.launchWebAuthFlow({ url: pending.authorizeUrl, interactive: true });
    } catch {
      redirectUrl = undefined;
    }
    if (!redirectUrl) {
      // The pending sign-in is still there, so the person can try again.
      setProgress({ phase: 'failed', message: FAILURE.cancelled!, retry: true });
      return;
    }
    let reply: OAuthCallbackReply | undefined;
    try {
      reply = (await chrome.runtime.sendMessage({ type: OAUTH_CALLBACK_TYPE, id, redirectUrl })) as OAuthCallbackReply | undefined;
    } catch {
      reply = undefined;
    }
    if (reply?.ok === true) {
      setProgress({ phase: 'done' });
      window.close();
    } else {
      // The extension ended this sign-in when it answered with a failure: a new one starts from Get token in the Console.
      setProgress({ phase: 'failed', message: reply ? failureMessage(reply) : 'Could not get a token. Press Get token in the Console again.', retry: false });
    }
  }

  if (view.state === 'loading') return null;
  if (view.state === 'gone') {
    return (
      <main className="p-4">
        <p className="text-[13px] text-muted">This request has ended. Press Get token in the Console again.</p>
        <Button className="mt-3" onClick={() => window.close()}>Close</Button>
      </main>
    );
  }
  const { pending } = view;
  if (pending.settings.grant === 'password') return <PasswordPanel pending={pending} />;
  const { settings } = pending;
  const signInOrigin = new URL(settings.authUrl).origin;
  const tokenOrigin = new URL(settings.tokenUrl).origin;
  return (
    <main className="flex flex-col gap-3 p-4">
      <h1 className="text-[16px] font-semibold text-text">Get a token for {new URL(pending.apiOrigin).host}</h1>
      <Card as="section" aria-label="Where it is used">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
          <dt className="text-muted">Workspace</dt><dd className="break-all">{pending.workspaceName}</dd>
          <dt className="text-muted">Token used for</dt><dd className="break-all text-[15px] font-semibold">{pending.apiOrigin}</dd>
          <dt className="text-muted">You sign in at</dt><dd className="break-all text-[15px] font-semibold">{signInOrigin}</dd>
          <dt className="text-muted">Token comes from</dt><dd className="break-all">{tokenOrigin}</dd>
          <dt className="text-muted">Client</dt><dd className="break-all">{settings.clientId}</dd>
          <dt className="text-muted">Scopes</dt><dd className="break-all">{settings.scopes || 'The provider\'s default'}</dd>
          <dt className="text-muted">Redirect address</dt><dd className="break-all">{pending.redirectUri}</dd>
        </dl>
      </Card>
      <p className="m-0 text-[12.5px] text-muted">
        Continue opens the sign-in page of {signInOrigin} and allows {tokenOrigin}. The token stays in this extension on this
        computer and is sent only to {pending.apiOrigin}, with requests you send from API Workbench. You can clear it later in the Console.
      </p>
      {progress.phase === 'failed' && <Note tone="error" icon live="assertive">{progress.message}</Note>}
      {progress.phase === 'done' && <Note tone="success" icon live="polite">Token received. You can close this window.</Note>}
      <div className="flex gap-2">
        {!(progress.phase === 'failed' && !progress.retry) && (
          <Button variant="primary" disabled={progress.phase === 'working' || progress.phase === 'done'} onClick={() => void signIn(pending)}>
            {progress.phase === 'working' ? 'Signing in…' : progress.phase === 'failed' ? 'Try again' : 'Continue'}
          </Button>
        )}
        <Button onClick={() => window.close()}>{progress.phase === 'failed' && !progress.retry ? 'Close' : 'Cancel'}</Button>
      </div>
    </main>
  );
}

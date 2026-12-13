import { useCallback, useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { Button } from '@bhramastra/ui';
import { profileForOrigin } from '../../regression/auth';
import { chromeRegressionClient } from '../../services/regressionService';
import { useScanStore } from '../../store/useScanStore';

const field = 'w-full rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2 font-mono text-[12px] text-text placeholder:text-muted/70 focus:border-accent';
const label = 'flex flex-col gap-1.5 text-[12.5px] font-medium text-muted';

/** Deep scan of an app behind a login: the saved login, the API it reads from and pages a link never reaches. */
export function DeepScanAccess({ targetUrl, disabled }: { targetUrl: string; disabled: boolean }) {
  const useSavedLogin = useScanStore((s) => s.deepUseSavedLogin);
  const apiAddresses = useScanStore((s) => s.deepApiAddresses);
  const extraPages = useScanStore((s) => s.deepExtraPages);
  const setAccess = useScanStore((s) => s.setDeepAccess);
  let origin: string | null = null;
  try {
    const url = new URL(targetUrl.trim());
    if (/^https?:$/.test(url.protocol)) origin = url.origin;
  } catch {
    origin = null;
  }
  const profile = origin ? profileForOrigin(origin) : null;
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [loginId, setLoginId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!profile) return setSavedAt(null);
    try {
      const status = await chromeRegressionClient.authStatus(profile);
      setSavedAt(status.exists ? (status.savedAt ?? 0) : null);
    } catch {
      setSavedAt(null);
    }
  }, [profile]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const logIn = () => run(async () => {
    if (!origin || !profile) return;
    setLoginId((await chromeRegressionClient.loginStart({ baseUrl: origin, loginPath: '/', profile })).loginId);
  });
  const done = () => run(async () => {
    if (!loginId) return;
    await chromeRegressionClient.loginFinish(loginId);
    setLoginId(null);
    await refresh();
  });

  return (
    <div className="flex flex-col gap-3 rounded-[var(--radius-btn)] border border-line bg-bg/40 p-3" data-testid="deep-access">
      <label className="flex cursor-pointer items-center gap-2.5 text-[12.5px] text-text">
        <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={useSavedLogin} disabled={disabled} data-testid="deep-use-login" onChange={(e) => setAccess({ deepUseSavedLogin: e.target.checked })} />
        <KeyRound size={13} aria-hidden="true" /> Scan signed in
      </label>
      {useSavedLogin && (
        <>
          <p className="m-0 text-[12px] text-muted" data-testid="deep-login-status">
            {savedAt === null ? 'No saved login for this site. Log in once, then scan.' : `Saved login found${savedAt ? ` (${new Date(savedAt).toLocaleString()})` : ''}.`}
          </p>
          {loginId ? (
            <Button variant="primary" block disabled={busy} data-testid="deep-login-done" onClick={() => void done()}>Done, I'm signed in</Button>
          ) : (
            <Button block disabled={disabled || busy || !profile} data-testid="deep-login-once" onClick={() => void logIn()}>Log in once</Button>
          )}
          {error && <p role="alert" className="m-0 text-[11.5px] text-danger">{error}</p>}
        </>
      )}
      <label className={label}>
        App's API address, if it is on another domain
        <input className={field} value={apiAddresses} disabled={disabled} data-testid="deep-api" placeholder="https://api.example.com" onChange={(e) => setAccess({ deepApiAddresses: e.target.value })} />
        <span className="text-[11.5px] font-normal">Only reads (GET and HEAD) are let through.</span>
      </label>
      <label className={label}>
        Also scan these pages (one per line)
        <textarea className={`${field} min-h-[64px]`} value={extraPages} disabled={disabled} data-testid="deep-pages" placeholder={'/reports\n/settings'} onChange={(e) => setAccess({ deepExtraPages: e.target.value })} />
        <span className="text-[11.5px] font-normal">For pages that open from buttons, which the scan cannot follow.</span>
      </label>
    </div>
  );
}

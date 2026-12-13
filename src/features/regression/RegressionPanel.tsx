import { Badge, Button, type BadgeTone } from '@bhramastra/ui';
import { AlertTriangle, Download, ArrowDown, ArrowUp, KeyRound, Loader2, Play, RotateCcw, ShieldCheck, Square, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { buildCiProject } from '../../regression/ciExport';
import { base64ToBlob, REPORT_DOWNLOADS } from '../../regression/files';
import { zipTextFiles } from '../../regression/zipStore';
import { primaryScreenshot } from '../../regression/report';
import { needsStepPassword } from '../../regression/runModel';
import { enabledItems, isRunnable } from '../../regression/suite';
import { downloadFile } from '../../services/exportService';
import type { ResultStatus } from '../../regression/types';
import { type RowStatus, useRegressionStore } from '../../store/useRegressionStore';
import { useSuiteStore } from '../../store/useSuiteStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import { AllowedOriginsList, BlockedOriginNotice } from './AllowedOrigins';
import { blockedOriginOf } from '../../regression/protocol';

const field =
  'w-full min-w-0 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2 text-[13px] text-text outline-none transition-colors placeholder:text-muted focus:border-accent disabled:opacity-70';

const STATUS_TEXT: Record<RowStatus | 'idle', { text: string; tone: BadgeTone }> = {
  idle: { text: 'Ready', tone: 'accent' },
  queued: { text: 'Queued', tone: 'accent' },
  running: { text: 'Running', tone: 'warning' },
  passed: { text: 'Passed', tone: 'success' },
  failed: { text: 'Failed', tone: 'danger' },
  flaky: { text: 'Flaky', tone: 'warning' },
  skipped: { text: 'Skipped', tone: 'neutral' },
};

/** The failure screenshot, fetched from the companion with the pairing token (it is never a public URL). */
function FailureShot({ testCaseId, path }: { testCaseId: string; path: string }) {
  const fetchRunFile = useRegressionStore((s) => s.fetchRunFile);
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void fetchRunFile('artifact', path).then((file) => {
      if (active && file) setSrc(`data:${file.contentType.split(';')[0]};base64,${file.base64}`);
    });
    return () => { active = false; };
  }, [fetchRunFile, path]);
  if (!src) return null;
  return <img src={src} alt="Screenshot of the failure" data-testid={`reg-shot-${testCaseId}`} className="max-h-40 w-full rounded-[var(--radius-btn)] border border-line object-cover object-top" />;
}

/** A failure caused by the login (expired, ended mid-run, or refused by the provider), not by the app under test. */
export const isLoginProblem = (message: string | undefined): boolean => !!message && /SESSION_EXPIRED|LOGIN_BLOCKED/.test(message);
/** The message without its code word, in the panel's words. */
const loginProblemText = (message: string) => message.replace(/\b(SESSION_EXPIRED|LOGIN_BLOCKED):\s*/g, '');

/** One click to sign in again: opens the login window, then saves it. Re-run afterwards. */
function ReloginButton({ testId }: { testId: string }) {
  const loginPhase = useRegressionStore((s) => s.loginPhase);
  const startLogin = useRegressionStore((s) => s.startLogin);
  const finishLogin = useRegressionStore((s) => s.finishLogin);
  const waiting = loginPhase === 'waiting' || loginPhase === 'saving';
  return waiting ? (
    <Button variant="primary" block className="mt-1.5" data-testid={`${testId}-done`} disabled={loginPhase === 'saving'} onClick={() => void finishLogin()}>
      {loginPhase === 'saving' ? 'Saving...' : "Done, I'm signed in. Now re-run"}
    </Button>
  ) : (
    <Button block className="mt-1.5" data-testid={testId} disabled={loginPhase === 'opening'} onClick={() => void startLogin()}>
      <KeyRound size={14} aria-hidden="true" /> {loginPhase === 'opening' ? 'Opening...' : 'Log in again'}
    </Button>
  );
}

const formatMs = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

function describeError(message: string, code?: string): string {
  if (code === 'origin_not_allowed') {
    return `${message} Local addresses are allowed by default. For a staging or public address, install the companion again with: pnpm run companion:install-host -- <extension-id> --allow-origin <that address>, or restart it with BHRAMASTRA_ALLOWED_ORIGIN set to that address.`;
  }
  if (code === 'companion_unavailable' || code === 'unavailable') {
    return `The local companion is not running, so tests cannot be replayed. ${message}`;
  }
  return message;
}

/**
 * Regression section of the Review tab: the suite (authorized test cases), one Run suite button, live
 * status per test, Stop, Re-run failed, the address to test and whether to show the browser.
 */
export function RegressionPanel() {
  const testCases = useTestCaseStore((s) => s.testCases);
  const suite = useSuiteStore((s) => s.suite);
  const runs = useSuiteStore((s) => s.runs);
  const suiteError = useSuiteStore((s) => s.error);
  const setBaseUrl = useSuiteStore((s) => s.setBaseUrl);
  const patchItem = useSuiteStore((s) => s.patchItem);
  const move = useSuiteStore((s) => s.move);
  const removeCase = useSuiteStore((s) => s.removeCase);
  const sync = useSuiteStore((s) => s.sync);

  const phase = useRegressionStore((s) => s.phase);
  const statuses = useRegressionStore((s) => s.statuses);
  const results = useRegressionStore((s) => s.results);
  const headed = useRegressionStore((s) => s.headed);
  const error = useRegressionStore((s) => s.error);
  const setHeaded = useRegressionStore((s) => s.setHeaded);
  const start = useRegressionStore((s) => s.start);
  const stop = useRegressionStore((s) => s.stop);
  const rerunFailed = useRegressionStore((s) => s.rerunFailed);
  const credentials = useRegressionStore((s) => s.credentials);
  const savedLogin = useRegressionStore((s) => s.savedLogin);
  const loginPhase = useRegressionStore((s) => s.loginPhase);
  const setCredentials = useRegressionStore((s) => s.setCredentials);
  const setNeedsLogin = useRegressionStore((s) => s.setNeedsLogin);
  const refreshLogin = useRegressionStore((s) => s.refreshLogin);
  const startLogin = useRegressionStore((s) => s.startLogin);
  const finishLogin = useRegressionStore((s) => s.finishLogin);
  const forgetLogin = useRegressionStore((s) => s.forgetLogin);
  const fetchRunFile = useRegressionStore((s) => s.fetchRunFile);
  const loadAllowed = useRegressionStore((s) => s.loadAllowed);
  const runId = useRegressionStore((s) => s.runId);
  const setLogin = useSuiteStore((s) => s.setLogin);
  const needsLogin = !!suite?.authProfile;
  const typesPassword = !!suite && enabledItems(suite).some((i) => testCases.some((t) => t.id === i.testCaseId && needsStepPassword(t)));

  const [address, setAddress] = useState('');
  useEffect(() => {
    void sync(testCases);
  }, [testCases, sync]);
  useEffect(() => setAddress(suite?.baseUrl ?? ''), [suite?.baseUrl]);
  useEffect(() => {
    void loadAllowed();
  }, [loadAllowed]);
  useEffect(() => {
    if (suite?.authProfile) void refreshLogin();
  }, [suite?.authProfile, refreshLogin]);

  const byId = useMemo(() => new Map(testCases.map((t) => [t.id, t])), [testCases]);
  const items = useMemo(() => (suite ? [...suite.items].sort((a, b) => a.order - b.order) : []), [suite]);
  const runnable = suite ? enabledItems(suite).length : 0;
  const unrunnable = testCases.filter((t) => t.status === 'approved' && !isRunnable(t)).length;
  const busy = phase === 'starting' || phase === 'running' || phase === 'stopping';
  const exportCi = () => {
    if (!suite) return;
    const { files } = buildCiProject(suite, testCases);
    downloadFile('regression-ci-project.zip', zipTextFiles(files), 'application/zip');
  };
  const lastRun = runs.find((r) => r.suiteId === suite?.id);
  const failedBefore = lastRun?.results.some((r) => r.status === 'failed') ?? false;
  const summary = useMemo(() => {
    const done = Object.values(results);
    if (done.length === 0) return null;
    const count = (s: ResultStatus) => done.filter((r) => r.status === s).length;
    return `${count('passed')} passed, ${count('failed')} failed, ${count('flaky')} flaky${count('skipped') ? `, ${count('skipped')} skipped` : ''}`;
  }, [results]);

  if (!suite) return null;

  return (
    <section aria-label="Regression suite" data-testid="reg-section" className="surface flex flex-col gap-3 p-4">
      <header className="flex items-center justify-between">
        <h2 className="m-0 flex items-center gap-2 text-[14px] font-bold text-text">
          <ShieldCheck size={16} className="text-accent-text" aria-hidden="true" /> {suite.name}
        </h2>
        <Badge mono>{items.length}</Badge>
      </header>

      {error && (
        <div role="alert" data-testid="reg-error" className="rounded-[var(--radius-btn)] border border-danger/40 bg-danger/10 px-3 py-2 text-[12.5px] text-danger">
          {error.code === 'origin_not_allowed' && blockedOriginOf(error.message) ? (
            <BlockedOriginNotice message={error.message} />
          ) : isLoginProblem(error.message) ? (
            <>
              <p className="m-0">{loginProblemText(error.message)}</p>
              <ReloginButton testId="reg-relogin" />
            </>
          ) : (
            describeError(error.message, error.code)
          )}
        </div>
      )}
      <AllowedOriginsList />

      <label className="flex flex-col gap-1 text-[12px] font-medium text-muted">
        Address to test
        <input
          className={field}
          value={address}
          placeholder="Empty: each test uses the address it was recorded on"
          data-testid="reg-base-url"
          disabled={busy}
          onChange={(e) => setAddress(e.target.value)}
          onBlur={() => void setBaseUrl(address).then((ok) => { if (!ok) setAddress(suite.baseUrl); })}
        />
        {suiteError && <span data-testid="reg-base-url-error" className="text-[11.5px] text-danger">{suiteError}</span>}
      </label>

      <label className="flex cursor-pointer items-center gap-2.5 text-[12.5px] text-text">
        <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={headed} disabled={busy} data-testid="reg-headed" onChange={(e) => setHeaded(e.target.checked)} />
        Show browser while the tests run
      </label>

      <div className="flex flex-col gap-2.5 rounded-[var(--radius-btn)] border border-line bg-bg/40 p-3" data-testid="reg-login">
        <label className="flex cursor-pointer items-center gap-2.5 text-[12.5px] text-text">
          <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={needsLogin} disabled={busy} data-testid="reg-login-toggle" onChange={(e) => void setNeedsLogin(e.target.checked)} />
          <KeyRound size={13} aria-hidden="true" /> This app needs a login
        </label>
        {needsLogin && (
          <>
            <p data-testid="reg-login-status" className="m-0 text-[12px] text-muted">
              {savedLogin?.exists ? `Saved login found${savedLogin.savedAt ? ` (${new Date(savedLogin.savedAt).toLocaleString()})` : ''}. It is checked before every run.` : 'No saved login yet. Log in once, or enter a username and password below for the next run.'}
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="flex flex-col gap-1 text-[12px] font-medium text-muted">
                Sign-in page
                <input className={field} value={suite.login?.loginPath ?? ''} placeholder="/login" data-testid="reg-login-path" disabled={busy} onChange={(e) => void setLogin({ ...suite.login, loginPath: e.target.value || undefined })} />
              </label>
              <label className="flex flex-col gap-1 text-[12px] font-medium text-muted">
                Sign-in type
                <select className={field} value={suite.login?.provider ?? 'form'} data-testid="reg-login-provider" disabled={busy} onChange={(e) => void setLogin({ ...suite.login, provider: e.target.value as 'form' })}>
                  <option value="form">Username and password</option>
                  <option value="github">GitHub</option>
                  <option value="microsoft">Microsoft</option>
                  <option value="google">Google</option>
                </select>
              </label>
              <input className={field} placeholder="Username (this run only)" aria-label="Username" autoComplete="off" value={credentials.username} data-testid="reg-login-user" disabled={busy} onChange={(e) => setCredentials({ username: e.target.value })} />
              <input className={field} type="password" placeholder="Password (this run only)" aria-label="Password" autoComplete="new-password" value={credentials.password} data-testid="reg-login-pass" disabled={busy} onChange={(e) => setCredentials({ password: e.target.value })} />
            </div>
            <p className="m-0 text-[11.5px] text-muted">{typesPassword ? 'The password also fills the recorded password steps. ' : ''}The password is kept in memory for this panel only. It is never stored or written to a file. For two-step verification, use Log in once.</p>
            {loginPhase === 'waiting' || loginPhase === 'saving' ? (
              <Button variant="primary" block data-testid="reg-login-done" disabled={loginPhase === 'saving'} onClick={() => void finishLogin()}>
                {loginPhase === 'saving' ? 'Saving...' : "Done, I'm signed in"}
              </Button>
            ) : (
              <Button block data-testid="reg-login-once" disabled={busy || loginPhase === 'opening'} onClick={() => void startLogin()}>
                <KeyRound size={14} aria-hidden="true" /> {loginPhase === 'opening' ? 'Opening...' : 'Log in once'}
              </Button>
            )}
            {savedLogin?.exists && (
              <button type="button" className="self-start text-[12px] text-muted underline hover:text-text" data-testid="reg-login-forget" onClick={() => void forgetLogin()}>Forget the saved login</button>
            )}
          </>
        )}
      </div>

      {typesPassword && !needsLogin && (
        <label className="flex flex-col gap-1 text-[12px] font-medium text-muted">
          Password typed by the recorded steps (this run only)
          <input className={field} type="password" autoComplete="new-password" value={credentials.password} data-testid="reg-step-pass" disabled={busy} onChange={(e) => setCredentials({ password: e.target.value })} />
          <span className="text-[11.5px] font-normal">Recordings never store passwords. It is kept in memory for this panel only.</span>
        </label>
      )}

      {items.length === 0 && (
        <p data-testid="reg-empty" className="m-0 rounded-[var(--radius-btn)] border border-dashed border-line px-3 py-4 text-center text-[12.5px] text-muted">
          This suite has no test cases yet. Add authorized test cases above to run them.
        </p>
      )}

      <ul className="m-0 flex list-none flex-col p-0" data-testid="reg-rows">
        {items.map((item, index) => {
          const tc = byId.get(item.testCaseId);
          const live = statuses[item.testCaseId];
          const result = results[item.testCaseId];
          const status: RowStatus | 'idle' = live ?? 'idle';
          const st = STATUS_TEXT[status];
          return (
            <li key={item.testCaseId} data-testid={`reg-row-${item.testCaseId}`} className={`border-b border-line py-2.5 last:border-b-0 ${item.enabled ? '' : 'opacity-50'}`}>
              <div className="flex items-center gap-2.5">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-[var(--accent)]"
                  checked={item.enabled}
                  disabled={busy}
                  aria-label={`Include ${tc?.title ?? 'test case'}`}
                  data-testid={`reg-include-${item.testCaseId}`}
                  onChange={(e) => void patchItem(item.testCaseId, { enabled: e.target.checked })}
                />
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-text" title={tc?.title}>{tc?.title ?? 'Removed test case'}</span>
                {status === 'running' && <Loader2 size={14} className="animate-spin text-warning" aria-hidden="true" />}
                <Badge data-testid={`reg-status-${item.testCaseId}`} tone={st.tone} size="small" className="shrink-0">{st.text}</Badge>
                <span className="flex shrink-0 flex-col">
                  <button type="button" className="text-muted hover:text-text disabled:opacity-30" disabled={busy || index === 0} aria-label="Move up" onClick={() => void move(item.testCaseId, -1)}><ArrowUp size={12} aria-hidden="true" /></button>
                  <button type="button" className="text-muted hover:text-text disabled:opacity-30" disabled={busy || index === items.length - 1} aria-label="Move down" onClick={() => void move(item.testCaseId, 1)}><ArrowDown size={12} aria-hidden="true" /></button>
                </span>
                <button type="button" className="shrink-0 text-muted hover:text-danger disabled:opacity-30" disabled={busy} aria-label={`Remove ${tc?.title ?? 'test case'} from the suite`} data-testid={`reg-remove-${item.testCaseId}`} onClick={() => void removeCase(item.testCaseId)}>
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
              {result && (result.status === 'failed' || result.status === 'flaky') && (
                <div data-testid={`reg-detail-${item.testCaseId}`} className="mt-1.5 ml-[26px] flex flex-col gap-1 text-[12px] text-muted">
                  {result.failedStep && <span className="font-semibold text-text/80">{result.failedStep}</span>}
                  {result.error && <span className="line-clamp-4 [overflow-wrap:anywhere]" title={result.error}>{loginProblemText(result.error)}</span>}
                  {isLoginProblem(result.error) && <ReloginButton testId={`reg-relogin-${item.testCaseId}`} />}
                  <span>{result.attempts} {result.attempts === 1 ? 'attempt' : 'attempts'} · {formatMs(result.durationMs)}</span>
                  {primaryScreenshot(result) && <FailureShot testCaseId={item.testCaseId} path={primaryScreenshot(result)!.path} />}
                </div>
              )}
              {result && result.status !== 'failed' && result.status !== 'flaky' && result.coverage && (
                <p className="m-0 ml-[26px] mt-0.5 text-[11.5px] text-muted" data-testid={`reg-coverage-${item.testCaseId}`}>
                  {result.coverage.asserted} of {result.coverage.steps} steps have a check
                </p>
              )}
            </li>
          );
        })}
      </ul>

      {unrunnable > 0 && (
        <p data-testid="reg-unrunnable" className="m-0 flex items-start gap-2 text-[12px] leading-snug text-muted">
          <AlertTriangle size={13} className="mt-0.5 shrink-0 text-accent-text" aria-hidden="true" />
          {unrunnable} authorized {unrunnable === 1 ? 'test case has' : 'test cases have'} no stored recording (authorized before suites existed), so {unrunnable === 1 ? 'it' : 'they'} cannot run. Record the journey again and authorize it.
        </p>
      )}

      {summary && <p data-testid="reg-summary" className="m-0 text-[12.5px] font-semibold text-text">{summary}</p>}

      {phase === 'done' && runId && summary && (
        <div className="flex flex-col gap-1.5" data-testid="reg-downloads">
          <span className="text-[12px] font-medium text-muted">Download this run</span>
          <div className="flex flex-wrap gap-2">
            {REPORT_DOWNLOADS.map((d) => (
              <button
                key={d.file}
                type="button"
                data-testid={`reg-download-${d.file}`}
                className="inline-flex items-center gap-1.5 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-1.5 text-[12px] font-semibold text-text hover:border-accent"
                onClick={() => void fetchRunFile(d.file).then((file) => file && downloadFile(d.name, base64ToBlob(file.base64, file.contentType), file.contentType))}
              >
                <Download size={12} aria-hidden="true" /> {d.label}
              </button>
            ))}
          </div>
          <p className="m-0 text-[11.5px] text-muted">The bundle includes traces. A trace can hold network bodies and storage, so share it only with people who may see that data.</p>
        </div>
      )}

      {runnable > 0 && !busy && (
        <button type="button" className="self-start text-[12px] text-muted underline hover:text-text" data-testid="reg-export-ci" onClick={exportCi}>
          Download as a CI project (Playwright + GitHub workflow)
        </button>
      )}

      <div className="grid gap-2.5">
        {phase === 'running' || phase === 'stopping' ? (
          <Button block data-testid="reg-stop" disabled={phase === 'stopping'} onClick={() => void stop()}>
            <Square size={14} aria-hidden="true" /> {phase === 'stopping' ? 'Stopping...' : 'Stop'}
          </Button>
        ) : (
          <Button variant="primary" block data-testid="reg-run" disabled={busy || runnable === 0} onClick={() => void start()}>
            {phase === 'starting' ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
            Run suite ({runnable})
          </Button>
        )}
        {!busy && failedBefore && (
          <Button block data-testid="reg-rerun-failed" onClick={() => void rerunFailed()}>
            <RotateCcw size={14} aria-hidden="true" /> Re-run failed
          </Button>
        )}
      </div>
    </section>
  );
}

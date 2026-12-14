import { Badge, Button, type BadgeTone } from '@bhramastra/ui';
import { AlertTriangle, Download, KeyRound, Loader2, Play, RotateCcw, Square } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { buildCiProject } from '../../regression/ciExport';
import { base64ToBlob, REPORT_DOWNLOADS } from '../../regression/files';
import { zipTextFiles } from '../../regression/zipStore';
import { primaryScreenshot } from '../../regression/report';
import { runScreenshotPath } from '../../regression/screenshotPath';
import { runIssuePayload } from '../../bugreport/issuePayload';
import { IssueAction } from '../issues/IssueAction';
import { groupStatus, needsStepPassword } from '../../regression/runModel';
import { enabledItems, isRunnable, normalizeBaseUrl } from '../../regression/suite';
import { downloadFile } from '../../services/exportService';
import type { RegressionResult, ResultStatus } from '../../regression/types';
import { rowEntries, rowIdOf, rowName } from '../../testcase/dataSets';
import type { TestCase } from '../../testcase/types';
import { type RowStatus, useRegressionStore } from '../../store/useRegressionStore';
import { useSuiteStore } from '../../store/useSuiteStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import { CaseListHeader, RowActions } from '../repository/caseList';
import { actionBar, field, listCard, progressBar } from '../repository/ui';
import { AllowedOriginsList, BlockedOriginNotice } from './AllowedOrigins';
import { LoginSection, type LoginMode } from './LoginSection';
import { acceptHeal as acceptHealDefault } from './healAcceptor';
import { HealReview } from './HealReview';
import type { HealAcceptor } from '../../testcase/heal';
import { blockedOriginOf } from '../../regression/protocol';
import { readyBlocks, useBlockStore } from '../../store/useBlockStore';
import { useElementStore } from '../../store/useElementStore';
import { createPreparer } from './preparer';
import { CompanionSetup } from '../companion/CompanionSetup';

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

/** Why a run failed (or passed only on a retry), or how much of it was checked. `id` is the run's id. */
function ResultDetail({ id, result, indent }: { id: string; result: RegressionResult; indent: string }) {
  const runId = useRegressionStore((s) => s.runId);
  const shot = primaryScreenshot(result);
  if (result.status === 'failed' || result.status === 'flaky') {
    return (
      <div data-testid={`reg-detail-${id}`} className={`flex flex-col gap-1 px-3 pb-3 ${indent} text-[12px] text-muted`}>
        {result.failedStep && <span className="font-semibold text-text/80">{result.failedStep}</span>}
        {result.error && <span className="line-clamp-4 [overflow-wrap:anywhere]" title={result.error}>{loginProblemText(result.error)}</span>}
        {isLoginProblem(result.error) && <ReloginButton testId={`reg-relogin-${id}`} />}
        <span>{result.attempts} {result.attempts === 1 ? 'attempt' : 'attempts'} · {formatMs(result.durationMs)}</span>
        {shot && <FailureShot testCaseId={id} path={shot.path} />}
        {result.status === 'failed' && !isLoginProblem(result.error) && (
          <IssueAction
            source="regression_run"
            failure={{ kind: 'testCase', testCaseId: result.testCaseId, failedStep: result.failedStep ?? '', error: result.error ?? '' }}
            report={runIssuePayload(result)}
            screenshotPath={(workspaceId) => (runId && shot ? runScreenshotPath(workspaceId, runId, shot) : null)}
          />
        )}
      </div>
    );
  }
  if (!result.coverage) return null;
  return (
    <p className={`m-0 pb-2 ${indent} text-[11.5px] text-muted`} data-testid={`reg-coverage-${id}`}>
      {result.coverage.asserted} of {result.coverage.steps} steps have a check
    </p>
  );
}

/** One data row's run, listed under its test case. */
function DataRowResult({ runId, testCase, status, result, onAccept }: { runId: string; testCase: TestCase | undefined; status: RowStatus; result: RegressionResult | undefined; onAccept: HealAcceptor }) {
  const heals = result && (result.status === 'passed' || result.status === 'flaky') ? result.healed ?? [] : [];
  const rowId = rowIdOf(runId);
  const index = testCase?.dataSets?.findIndex((r) => r.id === rowId) ?? -1;
  const name = index >= 0 ? rowName(testCase!.dataSets![index]!, index) : (result?.title ?? 'Removed data row');
  const st = STATUS_TEXT[status];
  return (
    <li data-testid={`reg-datarow-${runId}`} className="border-t border-line/60">
      <div className="flex min-h-[40px] items-center gap-2 pl-[38px] pr-3">
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-text" title={name}>{name}</span>
        {status === 'running' && <Loader2 size={13} className="animate-spin text-warning" aria-hidden="true" />}
        <Badge data-testid={`reg-status-${runId}`} tone={st.tone} size="small">{st.text}</Badge>
      </div>
      {result && <ResultDetail id={runId} result={result} indent="pl-[50px]" />}
      {heals.length > 0 && <HealReview heals={heals} testCase={testCase} onAccept={onAccept} />}
    </li>
  );
}

function describeError(message: string, code?: string): string {
  if (code === 'origin_not_allowed') {
    return `${message} Local addresses are allowed by default. For a staging or public address, allow it from the notice in this panel.`;
  }
  if (code === 'companion_unavailable' || code === 'unavailable') {
    return `The companion is not running, so tests cannot be replayed. ${message}`;
  }
  return message;
}

/**
 * The run of an automation suite: what to test against, how to sign in, the cases, and one Run button
 * that stays at the bottom of the panel with the progress, the problems and what is stopping a run.
 */
export function RegressionPanel({ casePicker, acceptHeal = acceptHealDefault }: { casePicker?: ReactNode; acceptHeal?: HealAcceptor } = {}) {
  const testCases = useTestCaseStore((s) => s.testCases);
  const suite = useSuiteStore((s) => s.suite);
  const runs = useSuiteStore((s) => s.runs);
  const suiteError = useSuiteStore((s) => s.error);
  const setBaseUrl = useSuiteStore((s) => s.setBaseUrl);
  const patchItem = useSuiteStore((s) => s.patchItem);
  const move = useSuiteStore((s) => s.move);
  const removeCase = useSuiteStore((s) => s.removeCase);
  const sync = useSuiteStore((s) => s.sync);
  const setLogin = useSuiteStore((s) => s.setLogin);

  const phase = useRegressionStore((s) => s.phase);
  const statuses = useRegressionStore((s) => s.statuses);
  const results = useRegressionStore((s) => s.results);
  const headed = useRegressionStore((s) => s.headed);
  const error = useRegressionStore((s) => s.error);
  const setHeaded = useRegressionStore((s) => s.setHeaded);
  const workers = useRegressionStore((s) => s.workers);
  const setWorkers = useRegressionStore((s) => s.setWorkers);
  const start = useRegressionStore((s) => s.start);
  const stop = useRegressionStore((s) => s.stop);
  const rerunFailed = useRegressionStore((s) => s.rerunFailed);
  const credentials = useRegressionStore((s) => s.credentials);
  const savedLogin = useRegressionStore((s) => s.savedLogin);
  const setCredentials = useRegressionStore((s) => s.setCredentials);
  const startLogin = useRegressionStore((s) => s.startLogin);
  const refreshLogin = useRegressionStore((s) => s.refreshLogin);
  const fetchRunFile = useRegressionStore((s) => s.fetchRunFile);
  const loadAllowed = useRegressionStore((s) => s.loadAllowed);
  const runId = useRegressionStore((s) => s.runId);
  // Shared elements, blocks and data rows are applied here, for runs and the CI export alike.
  const elements = useElementStore((s) => s.elements);
  const allBlocks = useBlockStore((s) => s.blocks);
  const prepare = useMemo(() => createPreparer({ elements, blocks: readyBlocks(allBlocks) }), [elements, allBlocks]);

  const needsLogin = !!suite?.authProfile;
  // Checked on what is replayed: a password typed inside a block or a data row is asked for too.
  const chosenIds = new Set(suite ? enabledItems(suite).map((i) => i.testCaseId) : []);
  const typesPassword = prepare(testCases.filter((t) => chosenIds.has(t.id))).some(needsStepPassword);

  const [address, setAddress] = useState('');
  const [addressTouched, setAddressTouched] = useState(false);
  const [loginPath, setLoginPath] = useState('');
  const [pickedMode, setPickedMode] = useState<LoginMode | null>(null);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    void sync(testCases);
  }, [testCases, sync]);
  useEffect(() => setAddress(suite?.baseUrl ?? ''), [suite?.id, suite?.baseUrl]);
  useEffect(() => setLoginPath(suite?.login?.loginPath ?? ''), [suite?.id, suite?.login?.loginPath]);
  useEffect(() => {
    setPickedMode(null);
    setEditing(false);
    setAddressTouched(false);
  }, [suite?.id]);
  useEffect(() => {
    void loadAllowed();
  }, [loadAllowed]);
  useEffect(() => {
    if (suite?.authProfile) void refreshLogin();
  }, [suite?.authProfile, refreshLogin]);

  const byId = useMemo(() => new Map(testCases.map((t) => [t.id, t])), [testCases]);
  const items = useMemo(() => (suite ? [...suite.items].sort((a, b) => a.order - b.order) : []), [suite]);
  const summary = useMemo(() => {
    const done = Object.values(results);
    if (done.length === 0) return null;
    const count = (s: ResultStatus) => done.filter((r) => r.status === s).length;
    return `${count('passed')} passed, ${count('failed')} failed, ${count('flaky')} flaky${count('skipped') ? `, ${count('skipped')} skipped` : ''}`;
  }, [results]);

  if (!suite) return null;

  const runnable = enabledItems(suite).length;
  const unrunnable = testCases.filter((t) => t.status === 'approved' && !isRunnable(t)).length;
  const busy = phase === 'starting' || phase === 'running' || phase === 'stopping';
  const completed = Object.values(statuses).filter((s) => s !== 'queued' && s !== 'running').length;
  const mode: LoginMode = pickedMode ?? (savedLogin?.exists ? 'browser' : 'password');
  const addressCheck = normalizeBaseUrl(address);
  const addressError = addressCheck.ok ? null : addressCheck.error;
  const shownAddressError = (addressTouched && addressError) || suiteError;
  const loginPathError = needsLogin && loginPath && !/^\/[^\s\u0000-\u001f]{0,299}$/.test(loginPath) ? 'Start with / and remove spaces or line breaks.' : null;
  const hasUsername = Boolean(credentials.username.trim());
  const hasPassword = Boolean(credentials.password);
  const typingCredentials = needsLogin && mode === 'password';
  const credentialError = typingCredentials && hasUsername !== hasPassword ? 'Enter both username and password.' : null;
  const noLogin = needsLogin && !savedLogin?.exists && !hasUsername && (mode === 'browser' || !hasPassword);
  const runBlockReason = addressError
    ?? loginPathError
    ?? credentialError
    ?? (noLogin ? (mode === 'password' ? 'Enter the username and password to sign in with.' : 'Sign in once in the browser window before running.') : null)
    ?? (typesPassword && !hasPassword ? 'Enter the password used by the recorded steps.' : null);
  const canRun = !busy && runnable > 0 && !runBlockReason;
  const lastRun = runs.find((r) => r.suiteId === suite.id);
  const failedBefore = lastRun?.results.some((r) => r.status === 'failed') ?? false;

  const saveLoginPath = async () => {
    const current = useSuiteStore.getState().suite;
    if (current && !loginPathError && loginPath !== (current.login?.loginPath ?? '')) await setLogin({ ...current.login, loginPath: loginPath || undefined });
  };
  const runSuite = async (failedOnly = false) => {
    if (!canRun) return;
    if (addressCheck.ok && addressCheck.value !== suite.baseUrl && !(await setBaseUrl(address))) return;
    await saveLoginPath();
    if (failedOnly) await rerunFailed({ prepare });
    else await start({ prepare });
  };
  const beginLogin = async () => {
    if (addressError || loginPathError) return;
    await saveLoginPath();
    await startLogin();
  };
  const changeMode = (next: LoginMode) => {
    // The saved browser login is used only when no username and password go with the run.
    if (next === 'browser') setCredentials({ username: '', password: '' });
    setPickedMode(next);
  };
  const exportCi = () => {
    const { files } = buildCiProject(suite, testCases, prepare);
    downloadFile('regression-ci-project.zip', zipTextFiles(files), 'application/zip');
  };

  return (
    <section aria-label="Regression suite" data-testid="reg-section" className="flex flex-col gap-3">
      <CompanionSetup />
      <div className={`${listCard} flex flex-col divide-y divide-line`} data-testid="reg-settings">
        <h3 className="m-0 flex min-h-[44px] items-center px-3 text-[12.5px] font-semibold text-text">Run settings</h3>

        <div className="flex flex-col gap-1 px-3 pt-3">
          <label className="flex flex-col gap-1 text-[12px] font-medium text-muted">
            Address to test
            <input
              type="url"
              className={`${field} min-h-[44px]`}
              value={address}
              title={address}
              placeholder="Each test's recorded address"
              data-testid="reg-base-url"
              disabled={busy}
              onChange={(e) => setAddress(e.target.value)}
              onBlur={() => {
                setAddressTouched(true);
                if (addressCheck.ok) void setBaseUrl(address);
              }}
              aria-invalid={Boolean(shownAddressError)}
              aria-describedby={shownAddressError ? 'reg-base-url-error' : undefined}
            />
          </label>
          {shownAddressError && <span id="reg-base-url-error" data-testid="reg-base-url-error" className="text-[11.5px] text-danger">{shownAddressError}</span>}
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-[12.5px] text-text">
            <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={headed} disabled={busy} data-testid="reg-headed" onChange={(e) => setHeaded(e.target.checked)} />
            Show browser while the tests run
          </label>
          <label className="flex min-h-[44px] items-center gap-2.5 text-[12.5px] text-text">
            Run tests
            <select className="min-h-[36px] rounded-[var(--radius-btn)] border border-line bg-bg px-2" value={workers} disabled={busy} data-testid="reg-workers" onChange={(e) => setWorkers(Number(e.target.value))}>
              <option value={1}>one at a time</option>
              <option value={2}>2 at a time</option>
              <option value={4}>4 at a time</option>
              <option value={8}>8 at a time</option>
            </select>
          </label>
        </div>

        <LoginSection
          key={suite.id}
          busy={busy}
          mode={mode}
          onModeChange={changeMode}
          loginPath={loginPath}
          loginPathError={loginPathError}
          onLoginPathChange={setLoginPath}
          onLoginPathSave={() => void saveLoginPath()}
          onBrowserLogin={() => void beginLogin()}
          browserLoginBlocked={Boolean(addressError || loginPathError)}
          typesPassword={typesPassword}
        />

        {typesPassword && !(needsLogin && mode === 'password') && (
          <div className="px-3 py-3">
            <label className="flex flex-col gap-1 text-[12px] font-medium text-muted">
              Password for recorded steps
              <input className={`${field} min-h-[44px]`} type="password" autoComplete="new-password" placeholder="Not saved, used for this run" value={credentials.password} data-testid="reg-step-pass" disabled={busy} onChange={(e) => setCredentials({ password: e.target.value })} />
            </label>
          </div>
        )}

        <AllowedOriginsList />
      </div>

      <div className={listCard} data-testid="reg-cases-section">
        <CaseListHeader count={items.length} editing={editing} disabled={busy} onToggle={() => setEditing((v) => !v)} testId="reg-edit-list" />
        {casePicker && <div className="p-2 pb-0 [&:last-child]:pb-2">{casePicker}</div>}
        {items.length === 0 && (
          <p data-testid="reg-empty" className="m-0 px-3 py-4 text-center text-[12.5px] text-muted">
            This suite has no test cases yet. Add authorized test cases to run them.
          </p>
        )}
        <ul className="m-0 flex list-none flex-col p-0" data-testid="reg-rows">
          {items.map((item, index) => {
            const title = byId.get(item.testCaseId)?.title ?? 'Removed test case';
            const result = results[item.testCaseId];
            // A test case with data rows runs once per row: its badge sums them up and each row is listed below it.
            const rowRuns = rowEntries(statuses, item.testCaseId);
            const dataRows = byId.get(item.testCaseId)?.dataSets?.filter((r) => r.enabled).length ?? 0;
            const status: RowStatus | 'idle' = statuses[item.testCaseId] ?? groupStatus(rowRuns.map(([, s]) => s)) ?? 'idle';
            const st = STATUS_TEXT[status];
            // Heals mean something only when the test passed with them.
            const heals = result && (result.status === 'passed' || result.status === 'flaky') ? result.healed ?? [] : [];
            return (
              <li key={item.testCaseId} data-testid={`reg-row-${item.testCaseId}`} className="border-b border-line last:border-b-0">
                <div className="flex min-h-[52px] items-center gap-2 pl-3 pr-1">
                  <label className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 self-stretch py-1.5 ${item.enabled ? '' : 'opacity-50'}`}>
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-[var(--accent)]"
                      checked={item.enabled}
                      disabled={busy}
                      aria-label={`Include ${title}`}
                      data-testid={`reg-include-${item.testCaseId}`}
                      onChange={(e) => void patchItem(item.testCaseId, { enabled: e.target.checked })}
                    />
                    <span className="flex min-w-0 flex-col">
                      <span className="line-clamp-2 min-w-0 text-[13px] font-medium text-text [overflow-wrap:anywhere]" title={title}>{title}</span>
                      {dataRows > 0 && <span className="text-[11.5px] text-muted" data-testid={`reg-datarow-count-${item.testCaseId}`}>Runs once per data row ({dataRows})</span>}
                    </span>
                  </label>
                  {editing && !busy ? (
                    <RowActions title={title} first={index === 0} last={index === items.length - 1} onMove={(delta) => void move(item.testCaseId, delta)} onRemove={() => void removeCase(item.testCaseId)} removeTestId={`reg-remove-${item.testCaseId}`} />
                  ) : (
                    // "Ready" on every row says nothing; a badge appears once there is something to report.
                    status !== 'idle' && (
                      <span className="mr-2 flex shrink-0 items-center gap-1.5">
                        {status === 'running' && <Loader2 size={14} className="animate-spin text-warning" aria-hidden="true" />}
                        <Badge data-testid={`reg-status-${item.testCaseId}`} tone={st.tone} size="small">{st.text}</Badge>
                        {heals.length > 0 && <Badge data-testid={`reg-healed-${item.testCaseId}`} tone="warning" size="small">Healed</Badge>}
                      </span>
                    )
                  )}
                </div>
                {result && <ResultDetail id={item.testCaseId} result={result} indent="pl-[38px]" />}
                {heals.length > 0 && <HealReview key={runId ?? ''} heals={heals} testCase={byId.get(item.testCaseId)} onAccept={acceptHeal} />}
                {rowRuns.length > 0 && (
                  <ul className="m-0 list-none p-0" aria-label={`Data rows of ${title}`} data-testid={`reg-datarows-${item.testCaseId}`}>
                    {rowRuns.map(([id, rowStatus]) => (
                      <DataRowResult key={id} runId={id} testCase={byId.get(item.testCaseId)} status={rowStatus} result={results[id]} onAccept={acceptHeal} />
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
        {unrunnable > 0 && (
          <p data-testid="reg-unrunnable" className="m-0 flex items-start gap-2 border-t border-line px-3 py-2 text-[12px] leading-snug text-muted">
            <AlertTriangle size={13} className="mt-0.5 shrink-0 text-accent-text" aria-hidden="true" />
            {unrunnable} authorized {unrunnable === 1 ? 'test case has' : 'test cases have'} no stored recording, so {unrunnable === 1 ? 'it' : 'they'} cannot run. Record the journey again and authorize it.
          </p>
        )}
      </div>

      {phase === 'done' && runId && summary && (
        <div className="flex flex-col gap-1.5" data-testid="reg-downloads">
          <span className="text-[12px] font-medium text-muted">Download this run</span>
          <div className="flex flex-wrap gap-2">
            {REPORT_DOWNLOADS.map((d) => (
              <button
                key={d.file}
                type="button"
                data-testid={`reg-download-${d.file}`}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-btn)] border border-line bg-bg px-3 text-[12px] font-semibold text-text hover:border-accent"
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
        <button type="button" className="min-h-[44px] self-start text-[12px] text-muted underline hover:text-text" data-testid="reg-export-ci" onClick={exportCi}>
          Download as a CI project (Playwright + GitHub workflow)
        </button>
      )}

      <div className={actionBar} data-testid="reg-run-actions">
        {error && (
          <div role="alert" data-testid="reg-error" className="max-h-[35vh] overflow-y-auto rounded-[var(--radius-btn)] border border-danger/40 bg-danger/10 px-3 py-2 text-[12.5px] text-danger [overflow-wrap:anywhere]">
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
        {summary && <p data-testid="reg-summary" role="status" className="m-0 text-[12.5px] font-semibold text-text">{summary}</p>}
        {busy && (
          <div className="flex items-center gap-2">
            <p className="m-0 shrink-0 text-[12px] text-muted" role="status" data-testid="reg-progress">{completed} of {Object.keys(statuses).length || runnable} finished</p>
            <progress className={progressBar} max={Object.keys(statuses).length || runnable} value={completed} aria-label="Run progress" />
          </div>
        )}
        {runBlockReason && runnable > 0 && !busy && (
          <p id="reg-run-blocker" role="status" data-testid="reg-run-blocker" className="m-0 flex items-start gap-1.5 text-[12px] text-warning">
            <AlertTriangle size={14} className="mt-px shrink-0" aria-hidden="true" />
            {runBlockReason}
          </p>
        )}
        <div className="flex gap-2">
          {phase === 'running' || phase === 'stopping' ? (
            <Button variant="danger" block data-testid="reg-stop" disabled={phase === 'stopping'} onClick={() => void stop()}>
              <Square size={14} aria-hidden="true" /> {phase === 'stopping' ? 'Stopping…' : 'Stop run'}
            </Button>
          ) : (
            <Button variant="primary" block data-testid="reg-run" disabled={!canRun} aria-describedby={runBlockReason ? 'reg-run-blocker' : undefined} onClick={() => void runSuite()}>
              {phase === 'starting' ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
              Run suite ({runnable})
            </Button>
          )}
          {!busy && failedBefore && (
            <Button className="shrink-0" data-testid="reg-rerun-failed" disabled={!canRun} onClick={() => void runSuite(true)}>
              <RotateCcw size={14} aria-hidden="true" /> Re-run failed
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

import { AlertTriangle, Bug, Check, KeyRound, Loader2, Play, ShieldAlert, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PROVIDER_LABEL, maskKey } from '../../agent/llm/detectKey';
import type { RunStatus } from '../../agent/runner';
import { SSO_LABEL, SSO_PROVIDERS } from '../../agent/sso';
import { DiagnosticsSection } from './DiagnosticsSection';
import { useAgentStore } from '../../store/useAgentStore';
import { useSessionStore } from '../../store/useSessionStore';

const field =
  'w-full min-w-0 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2 text-[13px] text-text outline-none placeholder:text-muted focus:border-accent disabled:opacity-70';
const primaryBtn =
  'btn-primary inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[var(--radius-btn)] px-4 text-[13px] font-semibold disabled:opacity-50';
const ghostBtn =
  'btn-ghost inline-flex min-h-[40px] items-center justify-center gap-2 rounded-[var(--radius-btn)] border border-line bg-bg px-3 text-[12.5px] font-semibold text-text hover:border-accent disabled:opacity-50';

const STATUS_TEXT: Record<RunStatus, string> = {
  completed: 'Finished',
  stopped: 'Stopped by you',
  budget: 'Stopped at the step or time limit',
  stuck: 'Stopped: the agent was going in circles',
  error: 'Stopped by an error',
};
const SEVERITY_TONE = { low: 'bg-accent/12 text-accent-text', medium: 'bg-warning/15 text-warning', high: 'bg-danger/15 text-danger' } as const;

function KeyBox() {
  const keyConfig = useAgentStore((s) => s.keyConfig);
  const keyBusy = useAgentStore((s) => s.keyBusy);
  const connectKey = useAgentStore((s) => s.connectKey);
  const forgetKey = useAgentStore((s) => s.forgetKey);
  const [raw, setRaw] = useState('');

  if (keyConfig) {
    return (
      <div data-testid="agent-key-connected" className="flex items-center justify-between gap-2 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2 text-[12.5px]">
        <span className="min-w-0 text-text [overflow-wrap:anywhere]">
          <KeyRound size={13} className="mr-1 inline" aria-hidden="true" />
          {PROVIDER_LABEL[keyConfig.provider]} · {keyConfig.model} · <span className="font-mono text-muted">{maskKey(keyConfig.apiKey)}</span>
        </span>
        <button type="button" onClick={() => void forgetKey()} data-testid="agent-key-change" className="shrink-0 underline text-muted hover:text-text">
          Change
        </button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <input
        type="password"
        autoComplete="off"
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
        placeholder="API key (Claude, Gemini or OpenAI)"
        aria-label="API key"
        data-testid="agent-key-input"
        className={field}
      />
      <button
        type="button"
        disabled={keyBusy || !raw.trim()}
        onClick={() => void connectKey(raw).then((ok) => ok && setRaw(''))}
        data-testid="agent-key-connect"
        className={ghostBtn}
      >
        {keyBusy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
        Verify and save key
      </button>
      <p className="m-0 text-[11.5px] text-muted">Stored only in this browser. It never goes into a log, export or test case.</p>
    </div>
  );
}

export function AgentTesterPanel() {
  const s = useAgentStore();
  useEffect(() => void s.hydrate(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const running = s.phase === 'running';
  const needsKey = s.level === 'experienced' && !s.keyConfig;
  const stepsLeftHint = s.level === 'junior' ? 30 : 60;

  return (
    <div className="flex flex-col gap-4" data-testid="agent-panel">
      <fieldset disabled={running} className="m-0 grid grid-cols-2 gap-2 border-0 p-0">
        {(['junior', 'experienced'] as const).map((level) => (
          <button
            key={level}
            type="button"
            data-testid={`agent-level-${level}`}
            aria-pressed={s.level === level}
            onClick={() => s.setLevel(level)}
            className={`theme-surface flex min-h-[56px] flex-col items-start justify-center rounded-[var(--radius-btn)] border px-3 py-2 text-left ${
              s.level === level ? 'border-accent bg-accent/15 text-text' : 'border-line bg-bg text-muted hover:text-text'
            }`}
          >
            <span className="text-[13px] font-semibold">{level === 'junior' ? 'Junior tester' : 'Experienced tester'}</span>
            <span className="text-[11px] opacity-80">{level === 'junior' ? 'On-device, free, one page at a time' : 'Your API key, full journeys'}</span>
          </button>
        ))}
      </fieldset>

      {s.level === 'experienced' && <KeyBox />}

      <fieldset disabled={running} className="m-0 flex flex-col gap-2 border-0 p-0">
        <input
          type="url"
          inputMode="url"
          value={s.targetUrl}
          onChange={(e) => s.setField('targetUrl', e.target.value)}
          placeholder="Web app address, e.g. https://app.example.com"
          aria-label="Web app address"
          autoComplete="off"
          data-testid="agent-url"
          className={field}
        />
        <textarea
          value={s.goal}
          onChange={(e) => s.setField('goal', e.target.value)}
          placeholder="What should it test? (optional, one line)"
          aria-label="What to test"
          rows={2}
          data-testid="agent-goal"
          className={`${field} resize-none`}
        />
        <div className="grid grid-cols-2 gap-2">
          <input value={s.username} onChange={(e) => s.setField('username', e.target.value)} placeholder="Username (optional)" aria-label="Username" autoComplete="off" data-testid="agent-username" className={field} />
          <input type="password" value={s.password} onChange={(e) => s.setField('password', e.target.value)} placeholder="Password (optional)" aria-label="Password" autoComplete="new-password" data-testid="agent-password" className={field} />
        </div>
        <label className="flex cursor-pointer items-start gap-2.5 text-[12.5px] leading-snug text-text">
          <input type="checkbox" checked={s.cleanBrowser} onChange={(e) => s.setCleanBrowser(e.target.checked)} data-testid="agent-clean" className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" />
          <span>
            Fresh browser: Incognito window with no cache, cookies or saved logins.
            {!s.cleanBrowser && <span className="block text-warning">Your normal profile is used, so old logins and cached files can change the result.</span>}
          </span>
        </label>
        <div role="group" aria-label="Sign-in method" className="grid grid-cols-4 gap-1.5">
          {([null, ...SSO_PROVIDERS] as const).map((provider) => (
            <button
              key={provider ?? 'form'}
              type="button"
              aria-pressed={s.sso === provider}
              data-testid={`agent-sso-${provider ?? 'form'}`}
              onClick={() => s.setSso(provider)}
              className={`rounded-[var(--radius-btn)] border px-1.5 py-2 text-[11.5px] font-semibold ${
                s.sso === provider ? 'border-accent bg-accent/15 text-text' : 'border-line bg-bg text-muted hover:text-text'
              }`}
            >
              {provider ? SSO_LABEL[provider] : 'Login form'}
            </button>
          ))}
        </div>
        {s.sso && (
          <p data-testid="agent-sso-note" className="m-0 text-[11.5px] text-muted">
            The username and password above are for the {SSO_LABEL[s.sso]} account. Two-step verification (codes, approvals) must be off for it; the agent will not enter a code.
          </p>
        )}
        <p className="m-0 text-[11.5px] text-muted">The AI only sees {'{{username}}'} and {'{{password}}'}. Real values are filled in by the extension and cleared after the run.</p>
      </fieldset>

      {s.error && (
        <div role="alert" data-testid="agent-error" className="rounded-[var(--radius-btn)] border border-danger/40 bg-danger/10 px-3.5 py-2.5 text-[12.5px] text-danger">{s.error}</div>
      )}

      {running ? (
        <button type="button" onClick={s.stop} data-testid="agent-stop" className={`${primaryBtn} !bg-danger`}>
          <Square size={14} aria-hidden="true" /> Stop
        </button>
      ) : (
        <button type="button" onClick={() => void s.start()} disabled={needsKey || !s.targetUrl.trim()} data-testid="agent-start" className={primaryBtn}>
          <Play size={14} aria-hidden="true" /> Start agentic testing
        </button>
      )}
      {!running && <p className="m-0 -mt-2 text-[11.5px] text-muted">Opens its own fresh Chrome window for the address above, stays on that site (plus the sign-in provider), up to {stepsLeftHint} steps. Keep this panel open while it runs.</p>}

      {s.approval && (
        <div role="alertdialog" aria-label="Risky action" data-testid="agent-approval" className="rounded-[var(--radius-card)] border border-warning/50 bg-warning/10 p-3.5">
          <p className="m-0 flex items-center gap-1.5 text-[13px] font-semibold text-warning"><ShieldAlert size={15} aria-hidden="true" /> Risky action</p>
          <p className="mt-1 text-[12.5px] text-text [overflow-wrap:anywhere]">“{s.approval.name}”: {s.approval.reason}</p>
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => s.decideApproval('allow')} data-testid="agent-approve-allow" className={ghostBtn}>Allow</button>
            <button type="button" onClick={() => s.decideApproval('skip')} data-testid="agent-approve-skip" className={ghostBtn}>Skip</button>
          </div>
        </div>
      )}

      {(running || s.steps.length > 0) && (
        <section aria-label="Live log" data-testid="agent-log" className="rounded-[var(--radius-card)] border border-line bg-surface">
          <h2 className="m-0 border-b border-line px-4 py-2.5 text-[12.5px] font-semibold text-text">
            Live log {running && <Loader2 size={12} className="ml-1 inline animate-spin" aria-hidden="true" />}
          </h2>
          <ol role="log" aria-live="polite" className="m-0 max-h-[260px] list-none overflow-y-auto p-0">
            {s.steps.map((step) => (
              <li key={step.n} className="border-b border-line px-4 py-2 text-[12.5px] last:border-b-0">
                <span className="font-mono text-muted">{step.n}.</span>{' '}
                <span className="text-text [overflow-wrap:anywhere]">{step.label}</span>
                <span className={`block text-[12px] [overflow-wrap:anywhere] ${step.result.ok ? 'text-muted' : 'text-warning'}`}>{step.result.message}</span>
              </li>
            ))}
            {running && s.steps.length === 0 && <li className="px-4 py-3 text-[12.5px] text-muted">Reading the page…</li>}
          </ol>
        </section>
      )}

      {s.bugs.length > 0 && (
        <section aria-label="Bugs found" data-testid="agent-bugs" className="rounded-[var(--radius-card)] border border-line bg-surface">
          <h2 className="m-0 flex items-center gap-1.5 border-b border-line px-4 py-2.5 text-[12.5px] font-semibold text-text"><Bug size={14} aria-hidden="true" /> Bugs found ({s.bugs.length})</h2>
          <ul className="m-0 list-none p-0">
            {s.bugs.map((b) => (
              <li key={b.id} className="border-b border-line px-4 py-3 last:border-b-0">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[13px] font-medium text-text [overflow-wrap:anywhere]">{b.title}</span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${SEVERITY_TONE[b.severity]}`}>{b.severity}</span>
                </div>
                <p className="mt-1 text-[12.5px] text-muted [overflow-wrap:anywhere]">Expected: {b.expected || 'not stated'}</p>
                {b.evidence.length > 0 && <p className="mt-0.5 text-[12px] text-muted [overflow-wrap:anywhere]">Seen: {b.evidence.join(' · ')}</p>}
                <p className="mt-0.5 text-[11.5px] text-muted">Step {b.step} · {b.url}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {s.result && (
        <section data-testid="agent-summary" className="rounded-[var(--radius-card)] border border-line bg-surface p-4 text-[12.5px]">
          <p className="m-0 flex items-center gap-1.5 text-[13px] font-semibold text-text">
            {s.result.status === 'completed' ? <Check size={14} aria-hidden="true" /> : <AlertTriangle size={14} aria-hidden="true" />}
            {STATUS_TEXT[s.result.status]}
          </p>
          <p className="mt-1.5 text-muted [overflow-wrap:anywhere]">{s.result.summary}</p>
          <p className="mt-1.5 text-muted">
            {s.result.steps.length} steps · {s.result.pagesVisited.length} pages · {s.result.bugs.length} bugs · about {s.result.approxTokens.toLocaleString()} tokens sent
          </p>
          {s.result.skipped.length > 0 && (
            <p className="mt-1.5 text-muted [overflow-wrap:anywhere]">Risky, skipped: {s.result.skipped.join(', ')}</p>
          )}
          <p data-testid="agent-handoff" className="mt-1.5 text-text">
            {s.recordedActions > 0 ? `Recorded ${s.recordedActions} actions. A draft test case is waiting in Review.` : 'No actions were recorded, so there is no test case to review.'}
          </p>
          {s.result.steps.length > 2 && s.recordedActions < Math.ceil(s.result.steps.length / 3) && (
            <p role="alert" data-testid="agent-capture-warning" className="mt-1.5 text-warning">
              The agent took {s.result.steps.length} steps but the recorder only caught {s.recordedActions}, so the test case is incomplete. Reload the page and run again.
            </p>
          )}
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            {s.recordedActions > 0 && (
              <button type="button" onClick={() => useSessionStore.getState().setActiveTab('review')} data-testid="agent-open-review" className={ghostBtn}>Open draft test case</button>
            )}
            {s.testWindow && (
              <button type="button" onClick={() => void s.closeWindow()} data-testid="agent-close-window" className={ghostBtn}>Close test window</button>
            )}
            <button type="button" onClick={s.reset} className={ghostBtn}>Clear results</button>
          </div>
        </section>
      )}
      {s.diagnostics && <DiagnosticsSection report={s.diagnostics} />}
    </div>
  );
}

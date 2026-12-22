import { createFakeExchangeSource, draftFromCandidate, matchStep, type Candidate, type EvidenceDraft } from '@bhramastra/api-core';
import type { RedactedExchange } from '@bhramastra/api-contracts';
import { Button, Field, Input, Note, Pill } from '@bhramastra/ui';
import { useMemo, useState } from 'react';
import { useServices } from '../../application/services';
import { toSpecOperation, type KeptOperation } from '../../domain/evidence';
import { useFeedback } from '../../shared/feedback';
import { ROW } from '../../shared/layout';

/** Used while the extension capture (Browser platform C2) is not connected: it has nothing, and says so. */
const NOT_CONNECTED = createFakeExchangeSource();

type Found =
  | { state: 'needs_capture' }
  | { state: 'unavailable' }
  | { state: 'no_spec' }
  | { state: 'ready'; operations: KeptOperation[]; exchanges: RedactedExchange[]; candidates: Candidate[] };

const percent = (c: number) => `${Math.round(c * 100)}%`;
const REGION = 'rounded-xl border border-line bg-surface p-3 text-[13px]';

export function EvidencePanel({ workspaceId }: { workspaceId: string }) {
  const { evidence, evidenceSource } = useServices();
  const feedback = useFeedback();
  const [stepRef, setStepRef] = useState('');
  const [host, setHost] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<EvidenceDraft | null>(null);

  async function find() {
    const step = stepRef.trim();
    if (!step) return;
    setBusy(true);
    setError(null);
    setDraft(null);
    try {
      const result = await (evidenceSource ?? NOT_CONNECTED).exchangesForStep(step);
      if (result.status !== 'ready') {
        setFound({ state: result.status });
        setSelected(null);
        return;
      }
      const operations = await evidence.operations(workspaceId);
      if (operations.length === 0) {
        setFound({ state: 'no_spec' });
        setSelected(null);
        return;
      }
      const hosts = host.split(',').map((h) => h.trim()).filter(Boolean);
      const candidates = matchStep(result.exchanges, operations.map(toSpecOperation), { hosts });
      setFound({ state: 'ready', operations, exchanges: result.exchanges, candidates });
      setSelected(candidates.find((c) => c.preselected)?.operationId ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not look for candidates.');
    } finally {
      setBusy(false);
    }
  }

  const ready = found?.state === 'ready' ? found : null;
  const chosen = ready?.candidates.find((c) => c.operationId === selected) ?? null;
  const chosenExchange = chosen ? ready?.exchanges.find((e) => e.id === chosen.exchangeId) : undefined;
  const operationOf = (id: string) => ready?.operations.find((o) => o.id === id);
  const specOps = useMemo(() => ready?.operations.map(toSpecOperation) ?? [], [ready]);

  async function confirm() {
    if (!chosen) return;
    setBusy(true);
    try {
      await evidence.confirm(workspaceId, {
        operationId: chosen.operationId, stepRef: stepRef.trim(), confidence: chosen.confidence,
        reason: chosen.reasons.join('; ').slice(0, 500),
      });
      feedback.toast('Link confirmed. It counts toward coverage.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not confirm the link.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className={ROW}>
        <Field label="Step reference" id="evidence-step" className="flex-[2_1_240px]">
          <Input size="small" value={stepRef} onChange={(e) => setStepRef(e.target.value)} placeholder="The id of a recorded step" />
        </Field>
        <Field label="Environment host" id="evidence-host" className="flex-[1_1_200px]">
          <Input size="small" value={host} onChange={(e) => setHost(e.target.value)} placeholder="api.example.com (optional)" />
        </Field>
        <Button size="compact" variant="primary" onClick={() => void find()} disabled={busy || !stepRef.trim()}>Find API calls</Button>
      </div>

      {error && <Note tone="error" live="assertive">{error}</Note>}
      {found?.state === 'needs_capture' && (
        <Note tone="info">
          Needs capture. The extension does not share the browser calls of this step yet, so there is nothing to match.
          Candidates appear here once browser capture is turned on.
        </Note>
      )}
      {found?.state === 'unavailable' && <Note tone="info">The browser calls could not be read. Try again in a moment.</Note>}
      {found?.state === 'no_spec' && (
        <Note>No spec is kept for matching. Import an OpenAPI spec in the API Workbench and keep it for matching first.</Note>
      )}

      {ready && ready.candidates.length === 0 && (
        <Note>No kept operation matches the calls this step made. Check the environment host, or keep a newer spec.</Note>
      )}
      {ready && ready.candidates.length > 0 && (
        <>
          <ul aria-label="Candidate operations" className="m-0 flex list-none flex-col gap-2 p-0">
            {ready.candidates.map((c) => {
              const op = operationOf(c.operationId);
              const title = op ? `${op.method} ${op.pathTemplate}` : c.operationId;
              return (
                <li key={c.operationId} className={REGION}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 font-mono font-semibold text-text">
                      <input type="radio" name="candidate" checked={selected === c.operationId} onChange={() => setSelected(c.operationId)} />
                      {title}
                    </label>
                    <span className="flex items-center gap-2">
                      <Pill tone={c.preselected ? 'success' : 'neutral'}>{percent(c.confidence)} sure</Pill>
                      <Button size="compact" onClick={() => setDraft(draftFromCandidate(c, specOps))}>Create draft</Button>
                    </span>
                  </div>
                  <ul className="m-0 mt-2 list-disc pl-5 text-muted">{c.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                  {!c.preselected && <p className="m-0 mt-1 text-muted">Not selected for you: choose it yourself if it is right.</p>}
                </li>
              );
            })}
          </ul>
          <div>
            <Button size="compact" variant="primary" onClick={() => void confirm()} disabled={busy || !chosen}>Confirm link</Button>
          </div>
        </>
      )}

      {draft && (
        <section role="region" aria-label="Draft request" className={REGION}>
          <p className="m-0 font-semibold text-text">Unsaved draft from the spec example</p>
          <p className="m-0 mt-1 font-mono">{draft.method}</p>
          <p className="m-0 font-mono">{draft.url}</p>
          {[...draft.query.map((q) => `?${q.key}=${q.value}`), ...draft.headers.map((h) => `${h.key}: ${h.value}`)].map((line) => (
            <p key={line} className="m-0 font-mono text-muted">{line}</p>
          ))}
          {draft.body.kind === 'raw' && <pre className="m-0 mt-1 overflow-auto font-mono text-muted">{draft.body.text}</pre>}
          <p className="m-0 mt-2 text-muted">
            Values come from the spec only. Nothing recorded from the browser is used. Fill in {Object.keys(draft.variables).join(', ')} before sending.
          </p>
        </section>
      )}

      {chosenExchange && (
        <>
          <p className="m-0 text-[12px] text-muted">
            These are separate measurements. The browser step and the API request are timed in different places and are never added together.
          </p>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(280px,100%),1fr))] gap-3">
            <section role="region" aria-label="Browser step timing" className={REGION}>
              <p className="m-0 font-semibold text-text">Browser step</p>
              <p className="m-0 mt-1 font-mono">{Math.round(chosenExchange.durationMs).toLocaleString()} ms</p>
              <p className="m-0 text-muted">What the browser saw for {chosenExchange.method} during the step, status {chosenExchange.status}.</p>
            </section>
            <section role="region" aria-label="API request timing" className={REGION}>
              <p className="m-0 font-semibold text-text">API request</p>
              <p className="m-0 mt-1 text-muted">Not measured yet. Send the draft from the API Workbench to measure it.</p>
            </section>
          </div>
        </>
      )}
    </>
  );
}

import { ThemedSelect } from '@bhramastra/ui';
import { useState } from 'react';
import { db } from '../../storage/db';
import { useSessionStore } from '../../store/useSessionStore';
import { renderLocator, renderSteps } from '../../locators/playwright';
import type { ActionItem } from '../../types/session';

export function LocatorReview({ action }: { action: ActionItem }) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const plan = action.locator;
  if (!plan) return <p className="m-0 text-[11px] text-muted">Legacy selector · Record again to see validated alternatives.</p>;
  const selected = plan.candidates.find((candidate) => candidate.id === plan.selectedId);
  const review = renderLocator(plan).review;
  const save = async (selectedId: string) => {
    setBusy(true);
    try {
      const locator = { ...plan, selectedId };
      await db.transaction('rw', db.actions, db.sessionRuns, async () => {
        const current = await db.actions.get(action.id);
        if (!current) throw new Error('This action is no longer available.');
        await db.actions.update(action.id, { locator });
        const snapshot = await db.sessionRuns.get(action.sessionId);
        if (snapshot) await db.sessionRuns.update(snapshot.id, { actions: snapshot.actions.map((item) => item.id === action.id ? { ...item, locator } : item) });
      });
      useSessionStore.setState((state) => ({ actions: state.actions.map((item) => item.id === action.id ? { ...item, locator } : item) }));
      setMessage('Locator selection saved for export.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not save locator.'); }
    finally { setBusy(false); }
  };
  const highlight = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      if (typeof chrome === 'undefined' || !chrome.tabs?.sendMessage || action.sourceTabId === undefined) throw new Error('Open the recorded page in the extension to highlight matches.');
      const result = await chrome.tabs.sendMessage(action.sourceTabId, { type: 'BHRAMASTRA_LOCATOR_PREVIEW', documentId: plan.documentId, steps: selected.steps }, { frameId: action.sourceFrameId ?? 0 });
      if (!result?.ok) throw new Error(result?.error || 'The recorded page is unavailable.');
      setMessage(`${result.count} current matches. Highlighted up to 20 elements.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not highlight locator.'); }
    finally { setBusy(false); }
  };
  return <div className="min-w-0 space-y-2 rounded-[var(--radius-btn)] border border-line p-2.5 text-[11px]">
    <p className={`m-0 font-semibold ${review || selected?.fragile ? 'text-warning' : 'text-success'}`}>
      {review ? 'Needs review' : selected?.fragile ? 'Fragile CSS path' : 'Unique at capture'} · {selected?.matchCount ?? 0} matches
    </p>
    {review && <p className="m-0 text-warning">{review}</p>}
    <div className="flex flex-col gap-1 text-muted">Locator alternative
      <ThemedSelect
        id={`locator-${action.id}`}
        ariaLabel="Locator alternative"
        disabled={busy}
        value={plan.selectedId}
        options={plan.candidates.map((candidate) => ({ value: candidate.id, label: `${candidate.reason} · ${candidate.matchCount} matches` }))}
        onChange={(value) => void save(value)}
      />
    </div>
    <code className="block whitespace-pre-wrap break-all text-text">{selected ? renderSteps(selected.steps) : 'No locator available'}</code>
    {plan.closedShadow && <p className="m-0 text-muted">Inside a closed component. The exported test opens closed components before the page loads.</p>}
    {plan.frames.length > 0 && <p className="m-0 break-all text-muted">Frames: {plan.frames.join(' → ')}</p>}
    <button type="button" disabled={busy} onClick={() => void highlight()} className="rounded border border-line px-2 py-1 font-semibold text-accent-text disabled:opacity-50">Highlight matches</button>
    {message && <p role="status" className="m-0 text-muted">{message}</p>}
  </div>;
}

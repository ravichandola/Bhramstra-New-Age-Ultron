import { Check, X } from 'lucide-react';
import { useState } from 'react';
import type { HealedLocator } from '../../regression/types';
import type { HealAcceptor } from '../../testcase/heal';
import type { TestCase } from '../../testcase/types';

/** The reviewed step a heal belongs to, in the words the person knows it by. */
export function healStepLabel(heal: HealedLocator, tc: TestCase | undefined): string {
  const step = tc?.steps.find((s) => s.actionId === heal.actionId);
  if (step) return `Step ${step.step}: ${step.action || 'Untitled step'}`;
  return heal.stepTitle ?? 'A step';
}

/** The locator the step replays with today, so the person can compare it with the one that matched. */
export function currentSelector(heal: HealedLocator, tc: TestCase | undefined): string | undefined {
  return tc?.recording?.actions.find((a) => a.id === heal.actionId)?.locator?.selector;
}

const action =
  'inline-flex min-h-[44px] items-center gap-1 rounded-[var(--radius-btn)] border border-line bg-bg px-3 text-[12px] font-semibold text-text hover:border-accent disabled:opacity-50';

/**
 * Steps of a passed test that found their element only through another recorded locator. Accept makes that
 * locator the one replayed from now on; Dismiss hides the notice and changes nothing.
 */
export function HealReview({ heals, testCase, onAccept }: { heals: readonly HealedLocator[]; testCase: TestCase | undefined; onAccept: HealAcceptor }) {
  const [done, setDone] = useState<Record<string, 'accepted' | 'dismissed'>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const open = heals.filter((h) => !done[h.actionId]);
  const accepted = heals.filter((h) => done[h.actionId] === 'accepted').length;
  if (open.length === 0 && !message && accepted === 0) return null;

  const accept = async (heal: HealedLocator) => {
    if (!testCase) return;
    setBusy(heal.actionId);
    setMessage('');
    try {
      await onAccept(heal, testCase);
      setDone((d) => ({ ...d, [heal.actionId]: 'accepted' }));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save the healed locator.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div data-testid={`reg-heals-${testCase?.id ?? 'unknown'}`} className="flex flex-col gap-2 px-3 pb-3 pl-[38px] text-[12px] text-muted">
      {open.length > 0 && (
        <p className="m-0 leading-snug">
          {open.length === 1 ? 'One step' : `${open.length} steps`} found the element with another recorded locator. Accept to replay with it from now on.
        </p>
      )}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {open.map((heal) => (
          <li key={heal.actionId} data-testid={`reg-heal-${heal.actionId}`} className="flex flex-col gap-1.5 rounded-[var(--radius-btn)] border border-line bg-bg/40 p-2">
            <span className="font-semibold text-text/80 [overflow-wrap:anywhere]">{healStepLabel(heal, testCase)}</span>
            {(() => {
              const was = currentSelector(heal, testCase);
              return (
                <dl className="m-0 flex flex-col gap-1">
                  {was && (
                    <div className="flex flex-col">
                      <dt className="text-[11px] uppercase tracking-wide">Was</dt>
                      <dd data-testid={`reg-heal-was-${heal.actionId}`} className="m-0"><code className="block whitespace-pre-wrap break-all text-[11.5px] text-muted">{was}</code></dd>
                    </div>
                  )}
                  <div className="flex flex-col">
                    <dt className="text-[11px] uppercase tracking-wide">{was ? 'Now' : 'Found'}</dt>
                    <dd data-testid={`reg-heal-now-${heal.actionId}`} className="m-0"><code className="block whitespace-pre-wrap break-all text-[11.5px] text-text">{heal.selector}</code></dd>
                  </div>
                </dl>
              );
            })()}
            <div className="flex flex-wrap gap-2">
              <button type="button" className={action} disabled={!testCase || busy !== null} data-testid={`reg-heal-accept-${heal.actionId}`} onClick={() => void accept(heal)}>
                <Check size={13} aria-hidden="true" /> Accept
              </button>
              <button type="button" className={action} disabled={busy !== null} data-testid={`reg-heal-dismiss-${heal.actionId}`} onClick={() => setDone((d) => ({ ...d, [heal.actionId]: 'dismissed' }))}>
                <X size={13} aria-hidden="true" /> Dismiss
              </button>
            </div>
          </li>
        ))}
      </ul>
      {accepted > 0 && <p role="status" className="m-0 text-success">{accepted === 1 ? 'Locator updated.' : `${accepted} locators updated.`} The next run uses {accepted === 1 ? 'it' : 'them'}.</p>}
      {message && <p role="alert" className="m-0 text-danger">{message}</p>}
    </div>
  );
}

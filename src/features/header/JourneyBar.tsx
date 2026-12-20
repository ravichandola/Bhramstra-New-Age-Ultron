import { Check } from 'lucide-react';
import type { TabId } from '../../types/session';

export type JourneyStage = 'setup' | 'record' | 'review' | 'export';

const STAGES: ReadonlyArray<{ id: JourneyStage; label: string; tab: TabId }> = [
  { id: 'setup', label: 'Set up', tab: 'overview' },
  { id: 'record', label: 'Record', tab: 'overview' },
  { id: 'review', label: 'Review', tab: 'review' },
  { id: 'export', label: 'Export', tab: 'export' },
];

/** The journey stage a tab belongs to, or null for the side tools (Repository, Scan, Metrics) that are not part of it. */
export function stageOfTab(tab: TabId, sessionStatus?: string, actionCount = 0): JourneyStage | null {
  switch (tab) {
    case 'overview':
      return sessionStatus === 'recording' || sessionStatus === 'paused' || (sessionStatus === 'stopped' && actionCount > 0) ? 'record' : 'setup';
    case 'review': return 'review';
    case 'export': return 'export';
    default: return null;
  }
}

/**
 * A slim "you are here" strip under the header on every tab of the journey, so the order Record, Review, Export
 * is visible wherever you are, and each step is one tap away. The Record tab has its own larger stepper.
 */
export function JourneyBar({ stage, recorded, onSelect }: { stage: JourneyStage; /** Something was recorded, so the earlier stages really are done. */ recorded: boolean; onSelect: (tab: TabId) => void }) {
  const current = STAGES.findIndex((s) => s.id === stage);
  return (
    <nav aria-label="Where you are in the journey" className="shrink-0">
    <ol data-testid="journey-bar" className="m-0 flex list-none items-center gap-1 border-b border-line bg-card/60 px-3 py-1.5">
      {STAGES.map((s, i) => {
        const done = recorded && i < current;
        const active = i === current;
        return (
          <li key={s.id} aria-current={active ? 'step' : undefined} className="flex min-w-0 flex-1 items-center">
            <button
              type="button"
              data-testid={`journey-${s.id}`}
              onClick={() => onSelect(s.tab)}
              className={`flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1 rounded-full px-1 text-[11.5px] font-semibold transition-colors ${
                active ? 'bg-accent/15 text-accent-text' : done ? 'text-success hover:bg-card' : 'text-muted hover:bg-card hover:text-text'
              }`}
            >
              <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold ${active ? 'border-accent bg-accent text-accent-ink' : done ? 'border-success bg-success text-bg' : 'border-line'}`}>
                {done ? <Check size={10} strokeWidth={3} aria-hidden="true" /> : i + 1}
              </span>
              <span className="truncate">{s.label}</span>
            </button>
          </li>
        );
      })}
    </ol>
    </nav>
  );
}

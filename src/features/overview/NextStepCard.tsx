import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { useSessionStore } from '../../store/useSessionStore';
import { buttonClass } from '../ui/Button';

/** After Stop: one line that it is saved, the single main action, and a toggle for the steps. */
export function SavedStrip({
  actionCount,
  checkpointCount,
  stepsOpen,
  onToggleSteps,
}: {
  actionCount: number;
  checkpointCount: number;
  stepsOpen: boolean;
  onToggleSteps: () => void;
}) {
  const setActiveTab = useSessionStore((state) => state.setActiveTab);
  return (
    <section data-testid="next-step-card" aria-label="Recording saved" className="flex flex-col gap-2.5 rounded-[var(--radius-card)] border border-success/30 bg-success/[0.06] p-3.5">
      <div className="flex items-center gap-2.5">
        <CheckCircle2 size={18} className="shrink-0 text-success" aria-hidden="true" />
        <p className="m-0 min-w-0 flex-1 text-[13px] font-semibold text-text">
          Recording saved
          <span className="font-normal text-muted"> · {actionCount} {actionCount === 1 ? 'step' : 'steps'}, {checkpointCount} {checkpointCount === 1 ? 'check' : 'checks'}</span>
        </p>
        <button
          type="button"
          data-testid="next-steps-btn"
          aria-expanded={stepsOpen}
          onClick={onToggleSteps}
          className="shrink-0 rounded-md px-1.5 py-1 text-[12.5px] font-semibold text-accent-text hover:underline"
        >
          {stepsOpen ? 'Hide steps' : 'Show steps'}
        </button>
      </div>
      <button type="button" data-testid="next-review-btn" onClick={() => setActiveTab('review')} className={buttonClass('primary', 'default', true)}>
        Review test case <ArrowRight size={14} aria-hidden="true" />
      </button>
    </section>
  );
}

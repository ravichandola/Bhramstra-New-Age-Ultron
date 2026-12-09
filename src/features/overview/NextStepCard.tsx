import { buttonClass } from '../ui/Button';
import { ArrowRight, CheckCircle2, ClipboardCheck, ListChecks } from 'lucide-react';
import { useSessionStore } from '../../store/useSessionStore';

/** Shown after Stop: tells the user exactly what to do next. */
export function NextStepCard({ actionCount, checkpointCount }: { actionCount: number; checkpointCount: number }) {
  const setActiveTab = useSessionStore((state) => state.setActiveTab);
  return (
    <section
      data-testid="next-step-card"
      aria-labelledby="next-step-heading"
      className="surface animate-pop flex flex-col gap-3 border-success/40 p-4"
    >
      <div className="flex items-start gap-3">
        <CheckCircle2 size={22} className="mt-0.5 shrink-0 text-success" aria-hidden="true" />
        <div className="min-w-0">
          <h2 id="next-step-heading" className="m-0 text-[15px] font-bold text-text">
            Recording saved
          </h2>
          <p className="m-0 mt-0.5 text-[12.5px] text-muted">
            {actionCount} {actionCount === 1 ? 'step' : 'steps'} and {checkpointCount}{' '}
            {checkpointCount === 1 ? 'check' : 'checks'} captured. Next: check the test case we wrote from them.
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          data-testid="next-steps-btn"
          onClick={() => document.getElementById('steps-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          className={buttonClass('ghost', 'default', false)}
        >
          <ListChecks size={15} aria-hidden="true" /> See steps
        </button>
        <button
          type="button"
          data-testid="next-review-btn"
          onClick={() => setActiveTab('review')}
          className={buttonClass('primary', 'default', false)}
        >
          <ClipboardCheck size={15} aria-hidden="true" /> Review test case <ArrowRight size={14} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}

import { Check } from 'lucide-react';

export type JourneyStage = 'setup' | 'record' | 'review' | 'export';

const STAGES: ReadonlyArray<{ id: JourneyStage; label: string }> = [
  { id: 'setup', label: 'Set up' },
  { id: 'record', label: 'Record' },
  { id: 'review', label: 'Review' },
  { id: 'export', label: 'Export' },
];

/** Always-visible "you are here" map of the whole workflow. */
export function JourneyStepper({ stage }: { stage: JourneyStage }) {
  const current = STAGES.findIndex((s) => s.id === stage);
  return (
    <ol
      data-testid="journey-stepper"
      aria-label="Progress"
      className="m-0 flex list-none items-center p-0"
    >
      {STAGES.map((s, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <li
            key={s.id}
            aria-current={active ? 'step' : undefined}
            className="flex min-w-0 flex-1 items-center last:flex-none"
          >
            <span className="flex flex-col items-center gap-1">
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-full border text-[11px] font-bold transition-all duration-300 ${
                  done
                    ? 'border-success bg-success text-bg'
                    : active
                      ? 'border-accent bg-accent text-accent-ink shadow-glow'
                      : 'border-line bg-card text-muted'
                }`}
              >
                {done ? <Check size={13} strokeWidth={3} aria-hidden="true" /> : i + 1}
              </span>
              <span className={`text-[10.5px] font-semibold ${active ? 'text-text' : 'text-muted'}`}>
                {s.label}
              </span>
            </span>
            {i < STAGES.length - 1 && (
              <span aria-hidden="true" className="relative mx-1.5 mb-4 h-0.5 flex-1 overflow-hidden rounded-full bg-line">
                <span
                  className="absolute inset-y-0 left-0 bg-success transition-[width] duration-500"
                  style={{ width: done ? '100%' : '0%' }}
                />
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

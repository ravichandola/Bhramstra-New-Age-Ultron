import { useEffect, useState, type ComponentProps } from 'react';
import { buttonClass } from '../ui/Button';
import { Circle, Pause, Play, Square } from 'lucide-react';
import { formatDurationMmSs } from '../../store/timer';
import type { ActionItem, CaptureGap, CheckpointItem } from '../../types/session';
import { useSessionStore } from '../../store/useSessionStore';
import { StepsPanel } from '../actions/ActionsTab';
import { ActionTimeline } from './ActionTimeline';
import { AccordionSection, nextOpen } from '../ui/Accordion';
import { ExternalOriginBanner } from './ExternalOriginBanner';
import { CaptureGapsSection } from './CaptureGapsSection';
import { AddCheckpoint, CheckpointSection } from './CheckpointSection';
import { EnvironmentSelector } from './EnvironmentSelector';
import { PageSelector } from './PageSelector';
import { SessionDetailsCard } from './SessionDetailsCard';
import { JourneyStepper, type JourneyStage } from './JourneyStepper';
import { NextStepCard } from './NextStepCard';

export function OverviewTab() {
  const targets = useSessionStore((state) => state.targets);
  const selectedTargetId = useSessionStore((state) => state.selectedTargetId);
  const pages = useSessionStore((state) => state.pages);
  const currentPageName = useSessionStore((state) => state.currentPageName);
  const session = useSessionStore((state) => state.session);
  const actions = useSessionStore((state) => state.actions);
  const checkpoints = useSessionStore((state) => state.checkpoints);
  const activeDurationMs = useSessionStore((state) => state.activeDurationMs);
  const isBusy = useSessionStore((state) => state.isBusy);

  const selectTarget = useSessionStore((state) => state.selectTarget);
  const addCustomEnvironment = useSessionStore(
    (state) => state.addCustomEnvironment
  );
  const selectPage = useSessionStore((state) => state.selectPage);
  const addPage = useSessionStore((state) => state.addPage);
  const startRecording = useSessionStore((state) => state.startRecording);
  const pauseRecording = useSessionStore((state) => state.pauseRecording);
  const resumeRecording = useSessionStore((state) => state.resumeRecording);
  const stopRecording = useSessionStore((state) => state.stopRecording);

  const selectedTarget =
    targets.find((target) => target.id === selectedTargetId) ?? null;

  const isRecording = session?.status === 'recording';
  const isPaused = session?.status === 'paused';
  const isLive = isRecording || isPaused;
  const hasFinished = session?.status === 'stopped' && (actions.length > 0 || checkpoints.length > 0);
  const stage: JourneyStage = isLive ? 'record' : hasFinished ? 'review' : 'setup';

  if (isLive && session) {
    return (
      <div className="flex flex-col gap-4">
        <JourneyStepper stage={stage} />
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h1 className="m-0 text-[18px] font-bold tracking-tight text-text">
              {isRecording ? 'Recording…' : 'Paused'}
            </h1>
            <p className="mt-0.5 truncate text-[12.5px] text-muted">
              {isRecording
                ? 'Use your app as normal — every click and input is captured.'
                : 'Nothing is captured while paused.'}
            </p>
            <p className="mt-0.5 truncate text-[11.5px] text-muted">
              {session.targetLabel} · {session.origin}
            </p>
          </div>
          <div
            data-testid="live-timer"
            className="surface px-3 py-1.5 font-mono text-[16px] font-semibold tabular-nums text-text"
          >
            {formatDurationMmSs(activeDurationMs)}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          {isRecording ? (
            <button
              type="button"
              disabled={isBusy}
              data-testid="pause-btn"
              onClick={() => void pauseRecording()}
              className={buttonClass('ghost', 'default', false)}
            >
              <Pause size={15} aria-hidden="true" />
              <span>Pause</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isBusy}
              data-testid="resume-btn"
              onClick={() => void resumeRecording()}
              className={buttonClass('primary', 'default', false)}
            >
              <Play size={15} aria-hidden="true" />
              <span>Resume</span>
            </button>
          )}

          <button
            type="button"
            disabled={isBusy}
            data-testid="stop-btn"
            onClick={() => void stopRecording()}
            className={buttonClass('danger', 'default', false)}
          >
            <Square size={14} aria-hidden="true" />
            <span>Stop</span>
          </button>
        </div>

        <PageSelector
          pages={pages}
          selectedPageName={currentPageName}
          disabled={isBusy}
          onSelect={(name) => void selectPage(name)}
          onAddPage={addPage}
        />

        <ExternalOriginBanner gaps={session.gaps} />
        <AddCheckpoint />
        <RecordSections phase="live" actions={actions} checkpoints={checkpoints} gaps={session.gaps} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <JourneyStepper stage={stage} />
      {hasFinished && session ? (
        <NextStepCard actionCount={actions.length} checkpointCount={checkpoints.length} />
      ) : (
        <div>
          <h1 className="m-0 text-[18px] font-bold tracking-tight text-text">
            Ready to test?
          </h1>
          <p className="mt-1 text-[13px] text-muted">
            Pick what you are testing, press Start, then use your app normally. We write down every step for you.
          </p>
        </div>
      )}

      <section aria-label="Setup" className="surface flex flex-col gap-3.5 p-4">
        <EnvironmentSelector
          environments={targets}
          selectedEnvironmentId={selectedTargetId}
          onSelect={(id) => void selectTarget(id)}
          onAddEnvironment={addCustomEnvironment}
        />
        <PageSelector
          pages={pages}
          selectedPageName={currentPageName}
          onSelect={(name) => void selectPage(name)}
          onAddPage={addPage}
        />
      </section>

      <button
        type="button"
        disabled={!selectedTarget || isBusy}
        data-testid="start-recording-btn"
        onClick={() => void startRecording()}
        className={`${buttonClass('primary', 'large')} disabled:cursor-not-allowed disabled:opacity-45`}
      >
        <Circle size={14} strokeWidth={2.5} aria-hidden="true" />
        <span>{hasFinished ? 'Record a new session' : 'Start recording'}</span>
      </button>
      <p className="m-0 -mt-2 text-center text-[11.5px] text-muted">
        {!selectedTarget
          ? 'Choose an environment above to begin.'
          : hasFinished
            ? 'Starting again replaces the saved session — export it first if you need it.'
            : 'The page you are on right now will be recorded.'}
      </p>

      <ExternalOriginBanner gaps={session?.gaps ?? []} />
      <RecordSections
        phase={hasFinished ? 'finished' : 'idle'}
        actions={actions}
        checkpoints={checkpoints}
        gaps={session?.gaps ?? []}
        details={{
          origin: session?.origin ?? selectedTarget?.origin ?? null,
          entryRoute: session?.entryRoute ?? selectedTarget?.entryRoute ?? null,
          activeDurationMs,
          collector: session?.collector ?? 'Idle',
        }}
      />
    </div>
  );
}

type Phase = 'idle' | 'live' | 'finished';

/** The section that opens by itself for each phase: what is happening now, or what was just captured. */
const defaultSection = (phase: Phase, actionCount: number): string | null =>
  phase === 'live' ? 'timeline' : phase === 'finished' && actionCount > 0 ? 'steps' : null;

/** Event the "See steps" button sends to open the Steps section. */
export const OPEN_SECTION_EVENT = 'bhramastra:open-section';

/**
 * Everything under the controls is folded to one line each, with a count. Only one is open at a time, so the page
 * stays about one screen long: open Steps and the rest fold away, open another and Steps folds.
 */
function RecordSections({
  phase,
  actions,
  checkpoints,
  gaps,
  details,
}: {
  phase: Phase;
  actions: ActionItem[];
  checkpoints: CheckpointItem[];
  gaps: CaptureGap[];
  details?: ComponentProps<typeof SessionDetailsCard>;
}) {
  const [open, setOpen] = useState<string | null>(() => defaultSection(phase, actions.length));
  const hasActions = actions.length > 0;
  useEffect(() => {
    setOpen(defaultSection(phase, hasActions ? 1 : 0));
  }, [phase, hasActions]);
  useEffect(() => {
    const onOpen = (event: Event) => setOpen(String((event as CustomEvent).detail));
    document.addEventListener(OPEN_SECTION_EVENT, onOpen);
    return () => document.removeEventListener(OPEN_SECTION_EVENT, onOpen);
  }, []);
  const toggle = (id: string) => setOpen((current) => nextOpen(current, id));

  return (
    <div data-testid="record-sections" className="flex flex-col gap-2">
      {phase === 'live' && (
        <AccordionSection id="timeline" title="Live timeline" count={Math.min(actions.length, 8)} open={open === 'timeline'} onToggle={toggle}>
          <ActionTimeline actions={actions} />
        </AccordionSection>
      )}
      {(phase === 'live' || hasActions) && (
        <AccordionSection id="steps" title="All steps" count={actions.length} open={open === 'steps'} onToggle={toggle}>
          <StepsPanel />
        </AccordionSection>
      )}
      <AccordionSection id="checkpoints" title="Checkpoints" count={checkpoints.length} testId="checkpoints-collapsible" open={open === 'checkpoints'} onToggle={toggle}>
        <CheckpointSection checkpoints={checkpoints} />
      </AccordionSection>
      <AccordionSection id="gaps" title="Capture gaps" count={gaps.length} testId="capture-gaps-collapsible" open={open === 'gaps'} onToggle={toggle}>
        <CaptureGapsSection gaps={gaps} />
      </AccordionSection>
      {details && (
        <AccordionSection id="details" title="Session details" open={open === 'details'} onToggle={toggle}>
          <SessionDetailsCard {...details} />
        </AccordionSection>
      )}
    </div>
  );
}

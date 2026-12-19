import { AccordionSection, Button, nextOpen, PAGE_SUBTITLE, PAGE_TITLE } from '@bhramastra/ui';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { Circle, Pause, Play, Square } from 'lucide-react';
import { formatDurationMmSs } from '../../store/timer';
import type { ActionItem, CaptureGap, CheckpointItem } from '../../types/session';
import { useSessionStore } from '../../store/useSessionStore';
import { StepsPanel } from '../actions/ActionsTab';
import { ActionTimeline } from './ActionTimeline';
import { ExternalOriginBanner } from './ExternalOriginBanner';
import { FollowedSitesStrip } from './FollowedSitesStrip';
import { liveSessionService } from '../../services/liveSessionService';
import { CaptureGapsSection } from './CaptureGapsSection';
import { AddCheckpoint, CheckpointSection } from './CheckpointSection';
import { EnvironmentSelector } from './EnvironmentSelector';
import { PageSelector } from './PageSelector';
import { SessionDetailsCard } from './SessionDetailsCard';
import { SavedStrip } from './NextStepCard';
import { PausedNotice } from './PausedNotice';
import { RecordingLimitBanner } from './RecordingLimitBanner';
import { MAX_RUN_STEPS } from '../../regression/limits';
import { LEGACY_MAX_STEPS, LONG_RECORDINGS_CAPABILITY, stepCapFor } from '../../regression/longRecordings';
import { getDefaultScanService } from '../../services/scanService';
import { RecordSettings } from './RecordSettings';
import { confirmReplaceSession } from './replaceSession';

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
  const pauseReason = useSessionStore((state) => state.pauseReason);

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
  const splitRecording = useSessionStore((state) => state.splitRecording);

  const selectedTarget =
    targets.find((target) => target.id === selectedTargetId) ?? null;

  const isRecording = session?.status === 'recording';
  const isPaused = session?.status === 'paused';
  const isLive = isRecording || isPaused;
  const hasFinished = session?.status === 'stopped' && (actions.length > 0 || checkpoints.length > 0);
  const phase: Phase = isLive ? 'live' : hasFinished ? 'finished' : 'idle';
  const [open, toggle] = usePhaseSections(phase, actions.length);
  const items = actions.length + checkpoints.length;
  const companion = useCompanionStepCap(isLive && items >= LEGACY_MAX_STEPS * 0.8);

  const startAfterConfirm = async () => {
    if (await confirmReplaceSession(hasFinished, actions.length, checkpoints.length)) await startRecording();
  };

  if (isLive && session) {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h1 className="m-0 text-[18px] font-bold tracking-tight text-text">
              {isRecording ? 'Recording…' : 'Paused'}
            </h1>
            <p className="mt-0.5 line-clamp-2 text-[12.5px] text-muted">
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
            <Button
              disabled={isBusy}
              data-testid="pause-btn"
              onClick={() => void pauseRecording()}
            >
              <Pause size={15} aria-hidden="true" />
              <span>Pause</span>
            </Button>
          ) : (
            <Button
              variant="primary"
              disabled={isBusy}
              data-testid="resume-btn"
              onClick={() => void resumeRecording()}
            >
              <Play size={15} aria-hidden="true" />
              <span>Resume</span>
            </Button>
          )}

          <Button
            variant="danger"
            disabled={isBusy}
            data-testid="stop-btn"
            onClick={() => void stopRecording()}
          >
            <Square size={14} aria-hidden="true" />
            <span>Stop</span>
          </Button>
        </div>

        {isPaused && <PausedNotice reason={pauseReason} origin={session.origin} />}

        <PageSelector
          pages={pages}
          selectedPageName={currentPageName}
          disabled={isBusy}
          onSelect={(name) => void selectPage(name)}
          onAddPage={addPage}
        />

        <ExternalOriginBanner gaps={session.gaps} />
        <FollowedSitesStrip gaps={session.gaps} disabled={isBusy} onStop={(origin) => void liveSessionService.unfollowOrigin(origin)} />
        <RecordingLimitBanner items={items} maxSteps={companion.maxSteps} companionOutdated={companion.outdated} disabled={isBusy} onSplit={() => void splitRecording()} />
        <AddCheckpoint />
        <RecordSections phase="live" open={open} onToggle={toggle} actions={actions} checkpoints={checkpoints} gaps={session.gaps} />
      </div>
    );
  }

  const setup = (
    <div className="flex flex-col gap-3">
      <EnvironmentSelector
        environments={targets}
        selectedEnvironmentId={selectedTargetId}
        onSelect={(id) => void selectTarget(id)}
        onAddEnvironment={addCustomEnvironment}
      />
      <PageSelector pages={pages} selectedPageName={currentPageName} onSelect={(name) => void selectPage(name)} onAddPage={addPage} />
      {selectedTarget && !hasFinished && (
        <p data-testid="detail-origin" className="m-0 truncate text-[12px] text-muted">
          Will record on {selectedTarget.origin}
        </p>
      )}
      <Button
        variant={hasFinished ? 'ghost' : 'primary'}
        size={hasFinished ? 'default' : 'large'}
        block
        className="disabled:cursor-not-allowed disabled:opacity-45"
        disabled={!selectedTarget || isBusy}
        data-testid="start-recording-btn"
        onClick={() => void startAfterConfirm()}
      >
        <Circle size={14} strokeWidth={2.5} aria-hidden="true" />
        <span>{hasFinished ? 'Record a new session' : 'Start recording'}</span>
      </Button>
      <p className="m-0 text-center text-[11.5px] text-muted">
        {!selectedTarget
          ? 'Choose an environment above to begin.'
          : hasFinished
            ? 'Starting again replaces the saved session; you will be asked first. Export it if you need it.'
            : 'The page you are on right now will be recorded.'}
      </p>
    </div>
  );

  // After Stop: one line saying it is saved, one main button. Setting up another recording is folded away.
  if (hasFinished && session) {
    return (
      <div className="flex flex-col gap-3">
        <SavedStrip actionCount={actions.length} checkpointCount={checkpoints.length} stepsOpen={open === 'steps'} onToggleSteps={() => toggle('steps')} />
        <ExternalOriginBanner gaps={session.gaps} />
        <RecordSections
          phase="finished"
          open={open}
          onToggle={toggle}
          actions={actions}
          checkpoints={checkpoints}
          gaps={session.gaps}
          again={setup}
          details={{ origin: session.origin, entryRoute: session.entryRoute, activeDurationMs, collector: session.collector }}
        />
      </div>
    );
  }

  // Nothing recorded yet: just the setup and the one button.
  return (
    <div className="flex flex-col gap-3">
      <div>
        <h1 className={PAGE_TITLE}>Ready to test?</h1>
        <p className={PAGE_SUBTITLE}>Pick what you are testing, press Start, then use your app normally. We write down every step for you.</p>
      </div>
      <section aria-label="Setup" className="surface flex flex-col gap-3.5 p-4">
        {setup}
      </section>
    </div>
  );
}

/** What the companion lets a test case hold. Asked when a recording is long enough for it to matter. */
function useCompanionStepCap(enabled: boolean): { maxSteps: number; outdated: boolean } {
  const [cap, setCap] = useState<{ maxSteps: number; outdated: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled || cap) return;
    let live = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    void getDefaultScanService()
      .checkCompanionHealth()
      .then((health) => {
        if (!live) return;
        // A companion that does not answer is not remembered: the limit is unknown, so ask again in a while.
        if (health.ok) setCap({ maxSteps: stepCapFor(health.capabilities), outdated: !health.capabilities?.includes(LONG_RECORDINGS_CAPABILITY) });
        else retry = setTimeout(() => setAttempt((n) => n + 1), 30_000);
      })
      .catch(() => {
        if (live) retry = setTimeout(() => setAttempt((n) => n + 1), 30_000);
      });
    return () => {
      live = false;
      clearTimeout(retry);
    };
  }, [enabled, cap, attempt]);
  return cap ?? { maxSteps: MAX_RUN_STEPS, outdated: false };
}

type Phase = 'idle' | 'live' | 'finished';

/** What opens by itself: the live timeline while recording. After Stop everything starts folded. */
const defaultSection = (phase: Phase): string | null => (phase === 'live' ? 'timeline' : null);

/** Which section is open, as one value for the whole tab so every control that opens one can also close it. */
function usePhaseSections(phase: Phase, _actionCount: number): [string | null, (id: string) => void] {
  const [open, setOpen] = useState<string | null>(() => defaultSection(phase));
  useEffect(() => {
    setOpen(defaultSection(phase));
  }, [phase]);
  return [open, (id) => setOpen((current) => nextOpen(current, id))];
}

/**
 * Everything under the controls is folded to one line each, with a count. Only one is open at a time, so the page
 * stays about one screen long: open Steps and the rest fold away, open another and Steps folds.
 */
function RecordSections({
  phase,
  open,
  onToggle,
  actions,
  checkpoints,
  gaps,
  details,
  again,
}: {
  phase: Phase;
  open: string | null;
  onToggle: (id: string) => void;
  actions: ActionItem[];
  checkpoints: CheckpointItem[];
  gaps: CaptureGap[];
  details?: ComponentProps<typeof SessionDetailsCard>;
  /** Set up another recording; only offered after Stop. */
  again?: ReactNode;
}) {
  return (
    <div data-testid="record-sections" className="flex flex-col gap-2">
      {phase === 'live' && (
        <AccordionSection id="timeline" title="Live timeline" count={Math.min(actions.length, 8)} open={open === 'timeline'} onToggle={onToggle}>
          <ActionTimeline actions={actions} />
        </AccordionSection>
      )}
      <AccordionSection id="steps" title="All steps" count={actions.length} open={open === 'steps'} onToggle={onToggle}>
        <StepsPanel />
      </AccordionSection>
      <AccordionSection id="checkpoints" title="Checkpoints" count={checkpoints.length} testId="checkpoints-collapsible" open={open === 'checkpoints'} onToggle={onToggle}>
        <CheckpointSection checkpoints={checkpoints} />
      </AccordionSection>
      <AccordionSection id="gaps" title="Capture gaps" count={gaps.length} testId="capture-gaps-collapsible" open={open === 'gaps'} onToggle={onToggle}>
        <CaptureGapsSection gaps={gaps} />
      </AccordionSection>
      <AccordionSection id="settings" title="Record settings" open={open === 'settings'} onToggle={onToggle}>
        <RecordSettings />
      </AccordionSection>
      {details && (
        <AccordionSection id="details" title="Session details" open={open === 'details'} onToggle={onToggle}>
          <SessionDetailsCard {...details} />
        </AccordionSection>
      )}
      {again && (
        <AccordionSection id="again" title="Record again" open={open === 'again'} onToggle={onToggle}>
          {again}
        </AccordionSection>
      )}
    </div>
  );
}

import { useFeedback } from '../../shared/feedback';
import { Badge, Button, Note } from '@bhramastra/ui';
import { Library, X } from 'lucide-react';
import { useEffect } from 'react';
import type { Place, TestCaseRecording } from '../../shared-kernel/testCases';
import { ThemePicker } from '../../shared/ThemePicker';
import { FlowCanvas } from './FlowCanvas';
import type { FlowMode } from './flowMode';
import { StepInspector } from './StepInspector';
import type { StepEditing } from './stepEditing';
import type { SharedTestCaseStep } from '../../domain/testCase';
import type { SaveState } from './useTestCaseDraft';

/** The flow on its own full-screen page: the canvas, the selected node's settings, and Save. */
export function FlowEditor({ title, steps, recording, saveState, saveError, dirty, mode, onMode, onLibrary, onSave, onClose, ...editing }: StepEditing & {
  mode: FlowMode;
  onLibrary: (place: Place) => void;
  onMode: (mode: FlowMode) => void;
  title: string;
  steps: SharedTestCaseStep[];
  recording: TestCaseRecording | null;
  saveState: SaveState;
  saveError: string | null;
  dirty: boolean;
  onSave: () => void;
  onClose: () => void;
}) {
  const { confirm } = useFeedback();
  const { selectedStep, onSelect } = editing;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col gap-3 bg-bg p-4" data-testid="flow-editor">
      <header className="flex flex-wrap items-center gap-3">
        <Button size="small" data-testid="flow-close" onClick={onClose}>← Back</Button>
        <div className="mr-auto min-w-0">
          <h1 className="m-0 truncate text-[17px] font-bold">{title || 'Untitled test case'}</h1>
          <p className="m-0 text-[12px] text-muted">
            {mode === 'free'
              ? 'Drag a box anywhere (or use the arrow keys). Drop it on a + to change the order.'
              : 'Press + to add a step, If / Else or a library step. Click a box to edit it, or drag it onto a + to change the order.'}
          </p>
        </div>
        <Button size="small" data-testid="flow-library-btn" title="Add steps or flows at the end. To add in the middle, press a + there." onClick={() => onLibrary({ ref: null })}>
          <Library size={14} aria-hidden="true" /> From library
        </Button>
        <div role="group" aria-label="Arrangement" className="inline-flex gap-1 rounded-[var(--radius-btn)] border border-line bg-card p-1">
          {([['auto', 'Auto layout'], ['free', 'Free drag']] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              data-testid={`flow-mode-${value}`}
              onClick={() => onMode(value)}
              className={`rounded-[calc(var(--radius-btn)-2px)] border-0 px-3 py-1.5 text-[12.5px] font-semibold ${mode === value ? 'bg-accent/15 text-accent-text' : 'bg-transparent text-muted hover:text-text'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {mode === 'free' && (
          <Button
            size="small"
            data-testid="flow-tidy"
            disabled={!steps.some((s) => s.position)}
            onClick={() => void (async () => {
              if (!(await confirm({ title: 'Arrange all boxes again?', text: 'The places you dragged them to are removed.', confirm: 'Tidy up' }))) return;
              editing.onChangeSteps((all) => (all as SharedTestCaseStep[]).map(({ position: _old, ...rest }) => rest as SharedTestCaseStep));
            })()}
          >
            Tidy up
          </Button>
        )}
        <div className="w-32"><ThemePicker compact /></div>
        {saveState === 'saving' && <Badge tone="accent">Saving…</Badge>}
        {(saveState === 'failed' || saveState === 'conflict') && <Badge tone="danger">Not saved</Badge>}
        {saveState !== 'saving' && dirty && <Badge tone="warning">Unsaved changes</Badge>}
        <Button variant="primary" size="small" data-testid="draft-save-btn" disabled={saveState === 'saving'} onClick={onSave}>
          {saveState === 'saving' ? 'Saving…' : 'Save'}
        </Button>
      </header>
      {saveError && (saveState === 'failed' || saveState === 'conflict') && <Note tone="error" live="assertive">{saveError}</Note>}
      <div className="flex min-h-0 flex-1 gap-3 max-[800px]:flex-col">
        <FlowCanvas steps={steps} mode={mode} onLibrary={onLibrary} editing={editing} className="min-w-0 flex-1" />
        {selectedStep && (
          <aside aria-label="Step settings" className="relative flex w-[340px] shrink-0 flex-col gap-2 overflow-y-auto max-[800px]:max-h-[45%] max-[800px]:w-full">
            <Button size="small" className="self-end" aria-label="Close step settings" onClick={() => onSelect('')}>
              <X size={13} aria-hidden="true" /> Close
            </Button>
            <StepInspector {...editing} steps={steps} step={selectedStep} recording={recording} />
          </aside>
        )}
      </div>
    </div>
  );
}

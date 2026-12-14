import { Badge, Button, Note } from '@bhramastra/ui';
import { X } from 'lucide-react';
import { useEffect } from 'react';
import type { TestCaseRecording } from '../../shared-kernel/testCases';
import { FlowCanvas } from './FlowCanvas';
import { StepInspector } from './StepInspector';
import type { StepEditing } from './stepEditing';
import type { SharedTestCaseStep } from '../../domain/testCase';
import type { SaveState } from './useTestCaseDraft';

/** The flow on its own full-screen page: the canvas, the selected node's settings, and Save. */
export function FlowEditor({ title, steps, recording, saveState, saveError, dirty, onSave, onClose, ...editing }: StepEditing & {
  title: string;
  steps: SharedTestCaseStep[];
  recording: TestCaseRecording | null;
  saveState: SaveState;
  saveError: string | null;
  dirty: boolean;
  onSave: () => void;
  onClose: () => void;
}) {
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
          <p className="m-0 text-[12px] text-muted">Press + to add a step or If / Else. Click a box to edit it, or drag it onto a +.</p>
        </div>
        {saveState === 'saving' && <Badge tone="accent">Saving…</Badge>}
        {(saveState === 'failed' || saveState === 'conflict') && <Badge tone="danger">Not saved</Badge>}
        {saveState !== 'saving' && dirty && <Badge tone="warning">Unsaved changes</Badge>}
        <Button variant="primary" size="small" data-testid="draft-save-btn" disabled={saveState === 'saving'} onClick={onSave}>
          {saveState === 'saving' ? 'Saving…' : 'Save'}
        </Button>
      </header>
      {saveError && (saveState === 'failed' || saveState === 'conflict') && <Note tone="error" live="assertive">{saveError}</Note>}
      <div className="flex min-h-0 flex-1 gap-3 max-[800px]:flex-col">
        <FlowCanvas steps={steps} editing={editing} className="min-w-0 flex-1" />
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

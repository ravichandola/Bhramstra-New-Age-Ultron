import { Button, Card, Note } from '@bhramastra/ui';
import { X } from 'lucide-react';
import { useState } from 'react';
import type { SharedTestCaseStep } from '../../domain/testCase';
import { H3 } from '../../shared/layout';
import { ThemePicker } from '../../shared/ThemePicker';
import { branchLabel, type ReusableBlock } from '../../shared-kernel/testCases';
import { FlowCanvas } from './FlowCanvas';
import type { FlowMode } from './flowMode';

/** A test case that cannot be edited (in review, approved or rejected), full screen: the flow and each step's details. */
export function FlowViewer({ title, status, steps, blocks, mode, onClose }: {
  title: string;
  status: string;
  steps: SharedTestCaseStep[];
  blocks: ReusableBlock[];
  mode: FlowMode;
  onClose: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const index = steps.findIndex((s) => s.id === selectedId);
  const step = steps[index];
  const inside = step?.blockId ? blocks.find((b) => b.id === step.blockId)?.steps : undefined;

  return (
    <div className="fixed inset-0 z-50 flex flex-col gap-3 bg-bg p-4" data-testid="flow-viewer">
      <header className="flex flex-wrap items-center gap-3">
        <Button size="small" data-testid="flow-close" onClick={onClose}>← Back</Button>
        <div className="mr-auto min-w-0">
          <h1 className="m-0 truncate text-[17px] font-bold">{title}</h1>
          <p className="m-0 text-[12px] text-muted">{status} · view only. Click a box to see its details.</p>
        </div>
        <div className="w-32"><ThemePicker compact /></div>
      </header>
      <div className="flex min-h-0 flex-1 gap-3 max-[800px]:flex-col">
        <FlowCanvas steps={steps} mode={mode} fill onInspect={setSelectedId} inspectedId={selectedId} className="min-w-0 flex-1" />
        {step && (
          <aside aria-label="Step details" className="flex w-[340px] shrink-0 flex-col gap-2 overflow-y-auto max-[800px]:max-h-[45%] max-[800px]:w-full">
            <Button size="small" className="self-end" aria-label="Close step details" onClick={() => setSelectedId(null)}>
              <X size={13} aria-hidden="true" /> Close
            </Button>
            <Card as="section" className="flex flex-col gap-2 [overflow-wrap:anywhere]">
              <h3 className={H3}>Step {index + 1}</h3>
              <b>{step.action}</b>
              {step.expected && <div className="text-muted">Expected: {step.expected}</div>}
              {step.timeoutSec ? <div className="text-[13px]">Waits up to {step.timeoutSec} seconds</div> : null}
              {step.branch && <div className="text-[12px] text-accent-text">{branchLabel(steps, step)}</div>}
              {step.included === false && <Note>This step is excluded from runs.</Note>}
              {inside && (
                <ol className="m-0 pl-5 text-[13px] text-muted">
                  {inside.map((s) => <li key={s.id}>{s.action}</li>)}
                </ol>
              )}
            </Card>
          </aside>
        )}
      </div>
    </div>
  );
}

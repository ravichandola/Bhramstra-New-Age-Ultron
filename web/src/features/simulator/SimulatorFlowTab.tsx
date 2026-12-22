import { Badge, Button, Card, EmptyState, Note } from '@bhramastra/ui';
import type { MockHistoryEntry, SimulatorEnvironment, SimulatorFlow } from '@bhramastra/api-contracts';
import { runSimulatorFlow, type FlowRunSummary } from '@bhramastra/api-core';
import { Play, RotateCcw, Workflow } from 'lucide-react';
import { useState } from 'react';
import { formatLatency } from '../../domain/mockServer';
import { faultTone, methodToneClass, serviceModeLabel, serviceModeTone, statusTone } from '../mock-servers/mockBadges';

interface SimulatorFlowTabProps {
  env: SimulatorEnvironment;
  onFlowFinished: (summary: FlowRunSummary, entries: MockHistoryEntry[]) => void;
  onResetState: () => void;
}

export function SimulatorFlowTab({ env, onFlowFinished, onResetState }: SimulatorFlowTabProps) {
  const [selectedFlowId, setSelectedFlowId] = useState<string>(env.flows[0]?.id ?? '');
  const [lastRun, setLastRun] = useState<FlowRunSummary | null>(null);

  const flow: SimulatorFlow | undefined = env.flows.find((f) => f.id === selectedFlowId) ?? env.flows[0];

  if (!flow) {
    return (
      <EmptyState
        testId="sim-flow-empty"
        icon={Workflow}
        title="No orchestrated flows defined"
        hint="Add a multi-service flow to simulate chained calls across your dependent services."
      />
    );
  }

  const execute = () => {
    const summary = runSimulatorFlow(env, flow);
    setLastRun(summary);
    onFlowFinished(
      summary,
      summary.steps.map((s) => s.historyEntry),
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="m-0 text-[16px] font-bold text-text">{flow.name}</h3>
            {env.flows.length > 1 && env.flows.map((f) => (
              <Button
                key={f.id}
                variant={f.id === flow.id ? 'primary' : 'ghost'}
                size="small"
                onClick={() => setSelectedFlowId(f.id)}
              >
                {f.name}
              </Button>
            ))}
          </div>
          <p className="m-0 text-[12.5px] text-muted">{flow.description}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" onClick={onResetState}>
            <RotateCcw size={14} /> Reset state
          </Button>
          <Button variant="primary" onClick={execute}>
            <Play size={15} /> Run scenario flow
          </Button>
        </div>
      </Card>

      {lastRun && (
        <Note tone={lastRun.outcome === 'success' ? 'success' : lastRun.outcome === 'partial' ? 'info' : 'error'}>
          Flow finished: <strong>{lastRun.outcome.toUpperCase()}</strong> · {lastRun.steps.length} of {flow.steps.length} step(s) executed · total simulated latency <strong>{formatLatency(lastRun.totalLatencyMs)}</strong>
        </Note>
      )}

      <div className="flex flex-col gap-3">
        {flow.steps.map((step, idx) => {
          const svc = env.services.find((s) => s.id === step.serviceId);
          const result = lastRun?.steps.find((s) => s.stepId === step.id);
          return (
            <Card key={step.id} className="flex flex-col gap-2.5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex size-6 items-center justify-center rounded-full border border-line bg-bg font-mono text-[12px] font-bold text-text">
                    {idx + 1}
                  </span>
                  <span className="text-[14px] font-semibold text-text">{step.name}</span>
                  <span className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-bold ${methodToneClass(step.method)}`}>
                    {step.method}
                  </span>
                  <code className="font-mono text-[12px] text-muted">{svc?.basePath}{step.path}</code>
                  {svc && (
                    <Badge tone={serviceModeTone(svc.mode)} size="small">
                      {svc.name}: {serviceModeLabel(svc.mode)}
                    </Badge>
                  )}
                </div>

                {result && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {result.fault !== 'none' && <Badge tone={faultTone(result.fault)} size="small">{result.fault}</Badge>}
                    <Badge tone={statusTone(result.status)}>{result.status}</Badge>
                    <span className="font-mono text-[12px] text-muted">{formatLatency(result.latencyMs)}</span>
                  </div>
                )}
              </div>

              {result && (
                <div className="flex flex-col gap-2 border-t border-line pt-2.5">
                  {result.stateChanges.length > 0 && (
                    <div className="text-[12px] text-muted">
                      State updates:{' '}
                      <span className="font-mono text-text">{result.stateChanges.join(' · ')}</span>
                    </div>
                  )}
                  <pre className="m-0 max-h-[140px] overflow-auto rounded-[var(--radius-sm)] border border-line bg-bg p-2.5 font-mono text-[11.5px] text-text">
                    {result.bodyPreview || '(empty)'}
                  </pre>
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}

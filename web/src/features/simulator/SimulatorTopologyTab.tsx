import { Badge, Button, Card, Field, Input, Select } from '@bhramastra/ui';
import type {
  SimulatorEnvironment,
  SimulatorService,
  SimulatorServiceMode,
} from '@bhramastra/api-contracts';
import { applySimulatorScenario } from '@bhramastra/api-core';
import { ArrowRight, Check, ChevronDown, ChevronUp, Play, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { formatLatency, simulatorServiceUrl } from '../../domain/mockServer';
import { serviceModeLabel, serviceModeTone } from '../mock-servers/mockBadges';

const MODES: SimulatorServiceMode[] = ['healthy', 'slow', 'degraded', 'down', 'timeout'];

function modeDotClass(mode: SimulatorServiceMode): string {
  if (mode === 'healthy') return 'bg-success';
  if (mode === 'slow' || mode === 'degraded') return 'bg-warning';
  return 'bg-danger';
}

function modeCardBorderClass(mode: SimulatorServiceMode): string {
  if (mode === 'healthy') return 'border-success/35 bg-success/5';
  if (mode === 'slow' || mode === 'degraded') return 'border-warning/45 bg-warning/5';
  return 'border-danger/45 bg-danger/5';
}

interface SimulatorTopologyTabProps {
  env: SimulatorEnvironment;
  requestCounts: Record<string, number>;
  onChange: (next: SimulatorEnvironment) => void;
  onRunFlow?: () => void;
}

export function SimulatorTopologyTab({ env, requestCounts, onChange, onRunFlow }: SimulatorTopologyTabProps) {
  const [showCustomControls, setShowCustomControls] = useState(false);
  const entrypoints = env.services.filter((s) => s.role === 'entrypoint');
  const dependencies = env.services.filter((s) => s.role !== 'entrypoint');

  const updateService = (serviceId: string, patch: Partial<SimulatorService>) => {
    onChange({
      ...env,
      services: env.services.map((s) => (s.id === serviceId ? { ...s, ...patch } : s)),
    });
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Step 1: Scenario Cards */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex size-5 items-center justify-center rounded-full bg-accent/15 text-[11px] font-bold text-accent-text">
              1
            </span>
            <h3 className="m-0 text-[15px] font-bold text-text">Pick a failure or normal scenario</h3>
          </div>
          {onRunFlow && (
            <Button variant="primary" size="small" onClick={onRunFlow}>
              <Play size={14} /> Run Checkout Flow
            </Button>
          )}
        </div>

        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(220px,100%),1fr))] gap-3">
          {env.scenarios.map((scn) => {
            const active = env.activeScenarioId === scn.id;
            return (
              <button
                key={scn.id}
                type="button"
                onClick={() => onChange(applySimulatorScenario(env, scn.id))}
                className={`surface-interactive theme-surface flex cursor-pointer flex-col items-start gap-1.5 rounded-[var(--radius-card)] border p-4 text-left transition-all ${
                  active
                    ? 'border-accent bg-accent/10 shadow-[var(--shadow-soft)]'
                    : 'border-line bg-card hover:border-accent/55'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="text-[13.5px] font-bold text-text">{scn.name}</span>
                  {active && (
                    <span className="flex size-5 flex-none items-center justify-center rounded-full bg-accent text-accent-ink">
                      <Check size={12} />
                    </span>
                  )}
                </div>
                <span className="text-[12px] leading-snug text-muted">{scn.description}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Step 2: Live Dependency Map */}
      <Card className="surface gap-5 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <span className="flex size-5 items-center justify-center rounded-full bg-accent/15 text-[11px] font-bold text-accent-text">
                2
              </span>
              <h3 className="m-0 text-[15px] font-bold text-text">How your services behave right now</h3>
            </div>
            <div className="flex flex-wrap items-center gap-3 pl-7 text-[12px] text-muted">
              <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-success" /> Healthy</span>
              <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-warning" /> Slow / Flaky</span>
              <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-danger" /> Down / Timeout</span>
            </div>
          </div>
          <Button
            variant={showCustomControls ? 'primary' : 'ghost'}
            size="small"
            aria-expanded={showCustomControls}
            onClick={() => setShowCustomControls((v) => !v)}
          >
            <SlidersHorizontal size={13} />
            {showCustomControls ? 'Hide service overrides' : 'Customize individual services'}
            {showCustomControls ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </Button>
        </div>

        <div className="grid grid-cols-[minmax(0,250px)_auto_minmax(0,1fr)] items-center gap-4 rounded-xl border border-line bg-bg/50 p-5 max-[900px]:grid-cols-1">
          <div className="flex flex-col gap-3">
            {(entrypoints.length > 0 ? entrypoints : env.services.slice(0, 1)).map((svc) => (
              <div
                key={svc.id}
                className="surface flex flex-col gap-2 rounded-[var(--radius-card)] border-2 border-accent p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[14.5px] font-bold text-text">{svc.name}</span>
                  <Badge tone={serviceModeTone(svc.mode)} size="small">{serviceModeLabel(svc.mode)}</Badge>
                </div>
                <code className="text-[11.5px] text-accent-text">{svc.basePath}</code>
                <span className="text-[11.5px] text-muted">
                  Entrypoint · {requestCounts[svc.id] ?? 0} call{(requestCounts[svc.id] ?? 0) === 1 ? '' : 's'}
                </span>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-center text-accent-text max-[900px]:rotate-90" aria-hidden="true">
            <ArrowRight size={22} />
          </div>

          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(210px,100%),1fr))] gap-3">
            {(entrypoints.length > 0 ? dependencies : env.services.slice(1)).map((svc) => {
              const edge = env.edges.find((e) => e.toServiceId === svc.id);
              return (
                <div
                  key={svc.id}
                  className={`theme-surface flex flex-col gap-2 rounded-xl border p-3.5 ${modeCardBorderClass(svc.mode)}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-[13.5px] font-semibold text-text">
                      <span className={`size-2 rounded-full ${modeDotClass(svc.mode)}`} aria-hidden="true" />
                      {svc.name}
                    </span>
                    <Badge tone={serviceModeTone(svc.mode)} size="small">
                      {svc.mode === 'slow' ? formatLatency(svc.slowDelayMs) : serviceModeLabel(svc.mode)}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between text-[11.5px] text-muted">
                    <code>{svc.basePath}</code>
                    {edge?.label && <span className="font-medium text-text/80">{edge.label}</span>}
                  </div>
                  <span className="text-[11px] text-muted">
                    {requestCounts[svc.id] ?? 0} call{(requestCounts[svc.id] ?? 0) === 1 ? '' : 's'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </Card>

      {/* Expandable manual fault controls */}
      {showCustomControls && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(300px,100%),1fr))] gap-3">
          {env.services.map((svc) => (
            <Card key={svc.id} className="surface gap-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[14px] font-bold text-text">{svc.name}</div>
                  <code className="block truncate text-[11px] text-muted">{simulatorServiceUrl(env, svc)}</code>
                </div>
                <Badge tone={serviceModeTone(svc.mode)}>{serviceModeLabel(svc.mode)}</Badge>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {MODES.map((m) => (
                  <Button
                    key={m}
                    variant={svc.mode === m ? 'primary' : 'ghost'}
                    size="small"
                    onClick={() => updateService(svc.id, { mode: m })}
                  >
                    {serviceModeLabel(m)}
                  </Button>
                ))}
              </div>

              {(svc.mode === 'slow' || svc.mode === 'timeout') && (
                <Field label={svc.mode === 'slow' ? 'Delay (ms)' : 'Timeout after (ms)'}>
                  <Input
                    size="small"
                    type="number"
                    min={0}
                    max={60000}
                    value={svc.slowDelayMs}
                    onChange={(e) => updateService(svc.id, { slowDelayMs: Math.max(0, Number(e.target.value) || 0) })}
                  />
                </Field>
              )}

              {svc.mode === 'degraded' && (
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Failure rate (%)">
                    <Input
                      size="small"
                      type="number"
                      min={0}
                      max={100}
                      value={svc.errorRatePercent}
                      onChange={(e) =>
                        updateService(svc.id, { errorRatePercent: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })
                      }
                    />
                  </Field>
                  <Field label="Error status">
                    <Select
                      size="small"
                      value={String(svc.errorStatus)}
                      onChange={(e) => updateService(svc.id, { errorStatus: Number(e.target.value) })}
                    >
                      <option value="500">500</option>
                      <option value="502">502</option>
                      <option value="503">503</option>
                      <option value="429">429</option>
                    </Select>
                  </Field>
                </div>
              )}

              {svc.mode === 'down' && (
                <Field label="Error status">
                  <Select
                    size="small"
                    value={String(svc.errorStatus)}
                    onChange={(e) => updateService(svc.id, { errorStatus: Number(e.target.value) })}
                  >
                    <option value="503">503 Service Unavailable</option>
                    <option value="502">502 Bad Gateway</option>
                    <option value="500">500 Internal Error</option>
                    <option value="404">404 Not Found</option>
                  </Select>
                </Field>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

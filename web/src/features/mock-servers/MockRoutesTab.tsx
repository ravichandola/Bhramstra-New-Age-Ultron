import { Badge, Button, Card, EmptyState, Field, Input, Select, Switch, Textarea } from '@bhramastra/ui';
import type {
  MockCondition,
  MockConditionOperator,
  MockConditionSource,
  MockResponseBehavior,
  MockResponsePreset,
  MockRoute,
  MockRule,
  MockStateMutation,
  MockStateMutationOp,
  SpecMethod,
} from '@bhramastra/api-contracts';
import { DYNAMIC_TOKEN_CATALOG } from '@bhramastra/api-core';
import {
  Braces,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Filter,
  Play,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { buildEmptyRoute, formatLatency, makeLocalId } from '../../domain/mockServer';
import { methodToneClass, statusTone } from './mockBadges';

const METHODS: SpecMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const COND_SOURCES: MockConditionSource[] = ['header', 'query', 'path', 'body', 'state'];
const COND_OPS: MockConditionOperator[] = ['equals', 'not_equals', 'contains', 'exists', 'gt', 'lt', 'regex'];
const MUT_OPS: MockStateMutationOp[] = ['set', 'increment', 'decrement', 'delete'];

type AdvancedSection = 'delay' | 'rules' | 'tokens' | 'mutations' | null;

function summarizeRule(rule: MockRule): string {
  if (rule.conditions.length === 0) return `Always → ${rule.response.status}`;
  const parts = rule.conditions.map((c) =>
    c.operator === 'exists'
      ? `${c.source}.${c.key} exists`
      : `${c.source}.${c.key} ${c.operator.replace('_', ' ')} ${c.value}`,
  );
  const joiner = rule.matchMode === 'any' ? ' OR ' : ' AND ';
  return `When ${parts.join(joiner)} → HTTP ${rule.response.status}`;
}

function statusDotClass(status: number, timeout: boolean): string {
  if (timeout || status >= 500) return 'bg-danger';
  if (status >= 400) return 'bg-warning';
  if (status >= 200 && status < 300) return 'bg-success';
  return 'bg-muted';
}

interface MockRoutesTabProps {
  routes: MockRoute[];
  onChange: (routes: MockRoute[]) => void;
  allowStateMutations?: boolean;
  onTestRoute?: (method: SpecMethod, path: string) => void;
}

export function MockRoutesTab({
  routes,
  onChange,
  allowStateMutations = false,
  onTestRoute,
}: MockRoutesTabProps) {
  const [selectedId, setSelectedId] = useState<string | null>(routes[0]?.id ?? null);
  const [openSection, setOpenSection] = useState<AdvancedSection>(null);
  const [routeSearch, setRouteSearch] = useState('');
  const [jsonFormatError, setJsonFormatError] = useState<string | null>(null);

  const filteredRoutes = useMemo(() => {
    const q = routeSearch.trim().toLowerCase();
    if (!q) return routes;
    return routes.filter(
      (r) =>
        r.path.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        r.method.toLowerCase().includes(q),
    );
  }, [routes, routeSearch]);

  const active = routes.find((r) => r.id === selectedId) ?? routes[0] ?? null;
  const toggleSection = (section: Exclude<AdvancedSection, null>) => {
    setOpenSection((prev) => (prev === section ? null : section));
  };

  const updateRoute = (routeId: string, updater: (r: MockRoute) => MockRoute) => {
    onChange(routes.map((r) => (r.id === routeId ? updater(r) : r)));
  };

  const addRoute = () => {
    const next = buildEmptyRoute('GET', '/new-endpoint');
    onChange([...routes, next]);
    setSelectedId(next.id);
    setOpenSection(null);
  };

  const deleteRoute = (routeId: string) => {
    const next = routes.filter((r) => r.id !== routeId);
    onChange(next);
    if (selectedId === routeId) setSelectedId(next[0]?.id ?? null);
  };

  const updateActiveResponse = (route: MockRoute, patch: Partial<MockResponseBehavior>): MockRoute => {
    if (route.activePresetId) {
      const idx = route.presets.findIndex((p) => p.id === route.activePresetId);
      if (idx >= 0) {
        const nextPresets = route.presets.map((p, i) =>
          i === idx ? { ...p, response: { ...p.response, ...patch } } : p,
        );
        return { ...route, presets: nextPresets };
      }
    }
    return { ...route, defaultResponse: { ...route.defaultResponse, ...patch } };
  };

  const addPreset = (route: MockRoute, kind: MockResponsePreset['kind']) => {
    const preset: MockResponsePreset =
      kind === 'failure'
        ? {
            id: makeLocalId('preset'),
            name: 'Failure (400)',
            kind: 'failure',
            response: {
              status: 400,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ error: 'Bad request' }, null, 2),
              delayMs: 0,
              timeout: false,
              timeoutMs: 10_000,
            },
          }
        : kind === 'timeout'
          ? {
              id: makeLocalId('preset'),
              name: 'Timeout (5s)',
              kind: 'timeout',
              response: {
                status: 504,
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ error: 'Simulated timeout' }, null, 2),
                delayMs: 0,
                timeout: true,
                timeoutMs: 5_000,
              },
            }
          : {
              id: makeLocalId('preset'),
              name: 'Success (200)',
              kind: 'success',
              response: {
                status: 200,
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ ok: true, id: '{{uuid}}' }, null, 2),
                delayMs: 0,
                timeout: false,
                timeoutMs: 10_000,
              },
            };
    updateRoute(route.id, (r) => ({ ...r, presets: [...r.presets, preset], activePresetId: preset.id }));
  };

  const addRule = (route: MockRoute) => {
    const rule: MockRule = {
      id: makeLocalId('rule'),
      name: `Rule ${route.rules.length + 1}`,
      enabled: true,
      matchMode: 'all',
      conditions: [
        { id: makeLocalId('cond'), source: 'header', key: 'x-mock-fail', operator: 'equals', value: 'true' },
      ],
      response: {
        status: 500,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ error: 'Conditional failure triggered' }, null, 2),
        delayMs: 0,
        timeout: false,
        timeoutMs: 10_000,
      },
      stateMutations: [],
    };
    updateRoute(route.id, (r) => ({ ...r, rules: [...r.rules, rule] }));
    setOpenSection('rules');
  };

  const addMutation = (route: MockRoute) => {
    const m: MockStateMutation = { key: 'lastEvent', op: 'set', value: 'OK' };
    updateRoute(route.id, (r) => ({ ...r, defaultStateMutations: [...r.defaultStateMutations, m] }));
    setOpenSection('mutations');
  };

  const formatBodyJson = () => {
    if (!active || !activeBehavior) return;
    setJsonFormatError(null);
    try {
      const parsed = JSON.parse(activeBehavior.body);
      updateRoute(active.id, (r) => updateActiveResponse(r, { body: JSON.stringify(parsed, null, 2) }));
    } catch {
      setJsonFormatError('Body contains dynamic tokens or invalid JSON — cannot auto-format.');
    }
  };

  const activeBehavior = active
    ? (active.activePresetId ? active.presets.find((p) => p.id === active.activePresetId)?.response : undefined) ??
      active.defaultResponse
    : null;

  if (routes.length === 0) {
    return (
      <EmptyState
        testId="mock-routes-empty"
        icon={Zap}
        title="No endpoints yet"
        hint="Add an endpoint manually or generate routes automatically from Swagger / OpenAPI."
        action={{ label: 'Add endpoint', onClick: addRoute }}
      />
    );
  }

  return (
    <div className="grid grid-cols-[290px_minmax(0,1fr)] items-start gap-4 max-[960px]:grid-cols-1">
      {/* Left: Crisp endpoint sidebar */}
      <Card className="surface gap-3 p-3.5">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-2">
            <span className="text-[11.5px] font-bold uppercase tracking-[0.06em] text-muted">Endpoints</span>
            <Badge tone="neutral" size="small" mono>{routes.length}</Badge>
          </div>
          <Button variant="ghost" size="small" onClick={addRoute}>
            <Plus size={14} /> Add
          </Button>
        </div>

        {routes.length > 3 && (
          <div className="relative">
            <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
            <Input
              size="small"
              value={routeSearch}
              onChange={(e) => setRouteSearch(e.target.value)}
              placeholder="Search endpoints…"
              aria-label="Search endpoints"
              className="pl-8"
            />
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          {filteredRoutes.map((route) => {
            const isSelected = active?.id === route.id;
            const currentResp =
              (route.activePresetId ? route.presets.find((p) => p.id === route.activePresetId)?.response : undefined) ??
              route.defaultResponse;
            return (
              <button
                key={route.id}
                type="button"
                onClick={() => {
                  setSelectedId(route.id);
                  setJsonFormatError(null);
                }}
                className={`theme-surface group relative flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-all ${
                  isSelected
                    ? 'border-accent/60 bg-accent/10 shadow-sm'
                    : 'border-transparent bg-bg/40 hover:border-line hover:bg-bg'
                }`}
              >
                {isSelected && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-2.5 left-0 w-[3px] rounded-r-full bg-accent"
                  />
                )}
                <div className="min-w-0 flex-1 pl-0.5">
                  <div className="flex items-center gap-2">
                    <span className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wide ${methodToneClass(route.method)}`}>
                      {route.method}
                    </span>
                    <span className="truncate font-mono text-[12.5px] font-semibold text-text">{route.path}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-2 truncate text-[11.5px] text-muted">
                    <span className="truncate">{route.name}</span>
                    {route.rules.length > 0 && (
                      <span className="flex-none text-[10.5px] text-accent-text">
                        · {route.rules.length} rule{route.rules.length === 1 ? '' : 's'}
                      </span>
                    )}
                  </div>
                </div>
                <span className="flex flex-none items-center gap-1.5">
                  <span className={`size-2 rounded-full ${statusDotClass(currentResp.status, currentResp.timeout)}`} aria-hidden="true" />
                  <span className="font-mono text-[11.5px] font-semibold text-text">
                    {currentResp.timeout ? '504' : currentResp.status}
                  </span>
                </span>
              </button>
            );
          })}
          {filteredRoutes.length === 0 && (
            <p className="m-0 py-4 text-center text-[12.5px] text-muted">No matching endpoints.</p>
          )}
        </div>
      </Card>

      {/* Right: Clean IDE-style Endpoint Editor */}
      {active && activeBehavior && (
        <div className="flex flex-col gap-3.5">
          <Card className="surface gap-5 p-6">
            {/* Endpoint header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className={`rounded-lg border px-2.5 py-1 font-mono text-[12px] font-bold ${methodToneClass(active.method)}`}>
                    {active.method}
                  </span>
                  <span className="truncate font-mono text-[16px] font-bold tracking-tight text-text">
                    {active.path}
                  </span>
                  <Badge tone={activeBehavior.timeout ? 'danger' : statusTone(activeBehavior.status)}>
                    {activeBehavior.timeout ? 'Timeout (504)' : `HTTP ${activeBehavior.status}`}
                  </Badge>
                  {activeBehavior.delayMs > 0 && !activeBehavior.timeout && (
                    <Badge tone="warning" size="small">
                      <Clock size={11} /> {formatLatency(activeBehavior.delayMs)}
                    </Badge>
                  )}
                </div>
                <span className="text-[12.5px] text-muted">{active.name}</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onTestRoute && (
                  <Button
                    variant="primary"
                    size="small"
                    onClick={() => onTestRoute(active.method, active.path)}
                  >
                    <Play size={13} /> Test this endpoint
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="small"
                  onClick={() => deleteRoute(active.id)}
                  aria-label="Delete endpoint"
                  title="Delete endpoint"
                >
                  <Trash2 size={14} />
                </Button>
              </div>
            </div>

            {/* Step 1: Selectable Scenario Cards */}
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex size-5 items-center justify-center rounded-full bg-accent/15 text-[11px] font-bold text-accent-text">
                    1
                  </span>
                  <span className="text-[13px] font-semibold text-text">
                    What should this endpoint return right now?
                  </span>
                </div>
                <div className="flex gap-1.5">
                  <Button variant="ghost" size="small" onClick={() => addPreset(active, 'failure')}>
                    + Failure
                  </Button>
                  <Button variant="ghost" size="small" onClick={() => addPreset(active, 'timeout')}>
                    + Timeout
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(170px,100%),1fr))] gap-2.5">
                {/* Default card */}
                <button
                  type="button"
                  onClick={() => updateRoute(active.id, (r) => ({ ...r, activePresetId: undefined }))}
                  className={`theme-surface flex cursor-pointer flex-col gap-1 rounded-xl border p-3 text-left transition-all ${
                    !active.activePresetId
                      ? 'border-accent bg-accent/10 shadow-sm'
                      : 'border-line bg-bg/60 hover:border-accent/50 hover:bg-bg'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-1.5">
                    <span className="flex items-center gap-1.5">
                      <span className={`size-2 rounded-full ${statusDotClass(active.defaultResponse.status, active.defaultResponse.timeout)}`} />
                      <span className="font-mono text-[12px] font-bold text-text">{active.defaultResponse.status}</span>
                    </span>
                    {!active.activePresetId && <Check size={13} className="text-accent-text" />}
                  </div>
                  <span className="text-[12.5px] font-semibold text-text">Default</span>
                  <span className="text-[11px] text-muted">
                    {active.defaultResponse.timeout
                      ? `Timeout ${formatLatency(active.defaultResponse.timeoutMs)}`
                      : active.defaultResponse.delayMs > 0
                        ? `Delay ${formatLatency(active.defaultResponse.delayMs)}`
                        : 'Instant'}
                  </span>
                </button>

                {/* Preset cards */}
                {active.presets.map((preset) => {
                  const selected = active.activePresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => updateRoute(active.id, (r) => ({ ...r, activePresetId: preset.id }))}
                      className={`theme-surface flex cursor-pointer flex-col gap-1 rounded-xl border p-3 text-left transition-all ${
                        selected
                          ? 'border-accent bg-accent/10 shadow-sm'
                          : 'border-line bg-bg/60 hover:border-accent/50 hover:bg-bg'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-1.5">
                        <span className="flex items-center gap-1.5">
                          <span className={`size-2 rounded-full ${statusDotClass(preset.response.status, preset.response.timeout)}`} />
                          <span className="font-mono text-[12px] font-bold text-text">
                            {preset.response.timeout ? '504' : preset.response.status}
                          </span>
                        </span>
                        {selected && <Check size={13} className="text-accent-text" />}
                      </div>
                      <span className="truncate text-[12.5px] font-semibold text-text">{preset.name}</span>
                      <span className="text-[11px] text-muted">
                        {preset.response.timeout
                          ? `Timeout ${formatLatency(preset.response.timeoutMs)}`
                          : preset.response.delayMs > 0
                            ? `Delay ${formatLatency(preset.response.delayMs)}`
                            : 'Instant'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Step 2: IDE-like JSON Editor */}
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex size-5 items-center justify-center rounded-full bg-accent/15 text-[11px] font-bold text-accent-text">
                    2
                  </span>
                  <span className="text-[13px] font-semibold text-text">Response body</span>
                  <span className="text-[11.5px] text-muted">· JSON with dynamic tokens</span>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="ghost" size="small" onClick={formatBodyJson}>
                    <Braces size={13} /> Format
                  </Button>
                  <div className="flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2 py-0.5 text-[12px] text-muted">
                    <span>HTTP</span>
                    <input
                      type="number"
                      min={100}
                      max={599}
                      aria-label="HTTP status"
                      value={activeBehavior.status}
                      onChange={(e) =>
                        updateRoute(active.id, (r) => updateActiveResponse(r, { status: Number(e.target.value) || 200 }))
                      }
                      className="w-[54px] border-0 bg-transparent py-1 text-center font-mono text-[12.5px] font-bold text-text outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-line bg-bg">
                <Textarea
                  rows={8}
                  value={activeBehavior.body}
                  onChange={(e) => {
                    setJsonFormatError(null);
                    updateRoute(active.id, (r) => updateActiveResponse(r, { body: e.target.value }));
                  }}
                  className="rounded-none border-0 bg-transparent font-mono text-[12.5px] leading-relaxed focus-visible:ring-0"
                  spellCheck={false}
                />
              </div>
              {jsonFormatError && (
                <p className="m-0 text-[12px] text-warning">{jsonFormatError}</p>
              )}
            </div>

            {/* Quiet collapsible tool bar */}
            <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
              <Button
                variant={openSection === 'delay' ? 'primary' : 'ghost'}
                size="small"
                aria-expanded={openSection === 'delay'}
                onClick={() => toggleSection('delay')}
              >
                <Clock size={13} />
                Delay &amp; Timeout
                {(activeBehavior.delayMs > 0 || activeBehavior.timeout) && (
                  <Badge tone={activeBehavior.timeout ? 'danger' : 'warning'} size="small">
                    {activeBehavior.timeout ? 'Timeout' : formatLatency(activeBehavior.delayMs)}
                  </Badge>
                )}
              </Button>

              <Button
                variant={openSection === 'rules' ? 'primary' : 'ghost'}
                size="small"
                aria-expanded={openSection === 'rules'}
                onClick={() => toggleSection('rules')}
              >
                <Filter size={13} />
                Conditional Rules
                <Badge tone="neutral" size="small" mono>{active.rules.length}</Badge>
                {openSection === 'rules' ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </Button>

              <Button
                variant={openSection === 'tokens' ? 'primary' : 'ghost'}
                size="small"
                aria-expanded={openSection === 'tokens'}
                onClick={() => toggleSection('tokens')}
              >
                <Sparkles size={13} />
                Dynamic Data
              </Button>

              {allowStateMutations && (
                <Button
                  variant={openSection === 'mutations' ? 'primary' : 'ghost'}
                  size="small"
                  aria-expanded={openSection === 'mutations'}
                  onClick={() => toggleSection('mutations')}
                >
                  State Updates
                  <Badge tone="neutral" size="small" mono>{active.defaultStateMutations.length}</Badge>
                </Button>
              )}
            </div>
          </Card>

          {/* Expandable: Delay & Timeout + Route details */}
          {openSection === 'delay' && (
            <Card className="surface gap-4 p-5">
              <div className="grid grid-cols-[120px_minmax(0,1fr)_minmax(0,1fr)] gap-3 max-[760px]:grid-cols-1">
                <Field label="Method">
                  <Select
                    value={active.method}
                    onChange={(e) => updateRoute(active.id, (r) => ({ ...r, method: e.target.value as SpecMethod }))}
                  >
                    {METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                  </Select>
                </Field>
                <Field label="Path template">
                  <Input
                    value={active.path}
                    onChange={(e) => updateRoute(active.id, (r) => ({ ...r, path: e.target.value }))}
                    className="font-mono"
                  />
                </Field>
                <Field label="Endpoint label">
                  <Input
                    value={active.name}
                    onChange={(e) => updateRoute(active.id, (r) => ({ ...r, name: e.target.value }))}
                  />
                </Field>
              </div>

              <div className="grid grid-cols-[160px_160px_minmax(0,1fr)] items-end gap-3 max-[760px]:grid-cols-1">
                <Field label="Artificial delay (ms)">
                  <Input
                    type="number"
                    min={0}
                    max={60000}
                    value={activeBehavior.delayMs}
                    onChange={(e) =>
                      updateRoute(active.id, (r) => updateActiveResponse(r, { delayMs: Math.max(0, Number(e.target.value) || 0) }))
                    }
                  />
                </Field>
                <Field label="Timeout after (ms)">
                  <Input
                    type="number"
                    min={100}
                    max={60000}
                    value={activeBehavior.timeoutMs}
                    onChange={(e) =>
                      updateRoute(active.id, (r) => updateActiveResponse(r, { timeoutMs: Math.max(100, Number(e.target.value) || 10000) }))
                    }
                  />
                </Field>
                <div className="flex items-center gap-2 pb-1">
                  <Switch
                    checked={activeBehavior.timeout}
                    onCheckedChange={(checked) =>
                      updateRoute(active.id, (r) => updateActiveResponse(r, { timeout: checked }))
                    }
                    aria-label="Simulate timeout"
                  />
                  <span className="text-[13px] text-text">
                    {activeBehavior.timeout ? `Timeout enabled (${formatLatency(activeBehavior.timeoutMs)})` : 'Simulate request timeout'}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 border-t border-line pt-3">
                <Switch
                  checked={active.enabled}
                  onCheckedChange={(checked) => updateRoute(active.id, (r) => ({ ...r, enabled: checked }))}
                  aria-label="Route enabled"
                />
                <span className="text-[13px] text-text">
                  {active.enabled ? 'Endpoint is active' : 'Endpoint is paused (returns 404)'}
                </span>
              </div>
            </Card>
          )}

          {/* Expandable: Dynamic Data tokens */}
          {openSection === 'tokens' && (
            <Card className="surface gap-3 p-5">
              <div className="text-[13px] font-semibold text-text">Click a token to insert it into the response body</div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(220px,100%),1fr))] gap-2">
                {DYNAMIC_TOKEN_CATALOG.map((item) => (
                  <button
                    key={item.token}
                    type="button"
                    onClick={() =>
                      updateRoute(active.id, (r) =>
                        updateActiveResponse(r, { body: `${activeBehavior.body}\n${item.token}` }),
                      )
                    }
                    className="theme-surface flex cursor-pointer flex-col items-start gap-0.5 rounded-xl border border-line bg-bg/70 px-3 py-2 text-left transition-colors hover:border-accent/60 hover:bg-bg"
                  >
                    <code className="font-mono text-[11.5px] font-semibold text-accent-text">{item.token}</code>
                    <span className="text-[11px] text-muted">{item.description}</span>
                  </button>
                ))}
              </div>
            </Card>
          )}

          {/* Expandable: Conditional Rules */}
          {openSection === 'rules' && (
            <Card className="surface gap-3.5 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="m-0 text-[14.5px] font-semibold text-text">Conditional responses</h3>
                  <p className="m-0 text-[12px] text-muted">
                    Evaluated before the active preset. Example: return 422 when <code>body.amount &gt; 10000</code>.
                  </p>
                </div>
                <Button variant="ghost" size="small" onClick={() => addRule(active)}>
                  <Plus size={14} /> Add rule
                </Button>
              </div>

              {active.rules.length === 0 ? (
                <p className="m-0 rounded-xl border border-dashed border-line p-4 text-center text-[12.5px] text-muted">
                  No rules yet. Add one to return different responses based on headers, query params, path, or JSON body.
                </p>
              ) : (
                active.rules.map((rule) => (
                  <div key={rule.id} className="flex flex-col gap-3 rounded-xl border border-line bg-bg/70 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <Switch
                          checked={rule.enabled}
                          onCheckedChange={(checked) =>
                            updateRoute(active.id, (r) => ({
                              ...r,
                              rules: r.rules.map((rl) => (rl.id === rule.id ? { ...rl, enabled: checked } : rl)),
                            }))
                          }
                          aria-label={`Toggle rule ${rule.name}`}
                        />
                        <div>
                          <div className="text-[13.5px] font-semibold text-text">{rule.name}</div>
                          <div className="font-mono text-[11.5px] text-accent-text">{summarizeRule(rule)}</div>
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        size="small"
                        onClick={() =>
                          updateRoute(active.id, (r) => ({ ...r, rules: r.rules.filter((rl) => rl.id !== rule.id) }))
                        }
                      >
                        <Trash2 size={14} />
                      </Button>
                    </div>

                    {rule.conditions.map((cond: MockCondition) => (
                      <div key={cond.id} className="grid grid-cols-[110px_1fr_130px_1fr] gap-2 max-[760px]:grid-cols-2">
                        <Select
                          size="small"
                          value={cond.source}
                          onChange={(e) =>
                            updateRoute(active.id, (r) => ({
                              ...r,
                              rules: r.rules.map((rl) =>
                                rl.id === rule.id
                                  ? {
                                      ...rl,
                                      conditions: rl.conditions.map((c) =>
                                        c.id === cond.id ? { ...c, source: e.target.value as MockConditionSource } : c,
                                      ),
                                    }
                                  : rl,
                              ),
                            }))
                          }
                        >
                          {COND_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
                        </Select>
                        <Input
                          size="small"
                          value={cond.key}
                          placeholder="key (e.g. amount)"
                          className="font-mono"
                          onChange={(e) =>
                            updateRoute(active.id, (r) => ({
                              ...r,
                              rules: r.rules.map((rl) =>
                                rl.id === rule.id
                                  ? {
                                      ...rl,
                                      conditions: rl.conditions.map((c) => (c.id === cond.id ? { ...c, key: e.target.value } : c)),
                                    }
                                  : rl,
                              ),
                            }))
                          }
                        />
                        <Select
                          size="small"
                          value={cond.operator}
                          onChange={(e) =>
                            updateRoute(active.id, (r) => ({
                              ...r,
                              rules: r.rules.map((rl) =>
                                rl.id === rule.id
                                  ? {
                                      ...rl,
                                      conditions: rl.conditions.map((c) =>
                                        c.id === cond.id ? { ...c, operator: e.target.value as MockConditionOperator } : c,
                                      ),
                                    }
                                  : rl,
                              ),
                            }))
                          }
                        >
                          {COND_OPS.map((op) => <option key={op} value={op}>{op}</option>)}
                        </Select>
                        <Input
                          size="small"
                          value={cond.value}
                          placeholder="value"
                          disabled={cond.operator === 'exists'}
                          className="font-mono"
                          onChange={(e) =>
                            updateRoute(active.id, (r) => ({
                              ...r,
                              rules: r.rules.map((rl) =>
                                rl.id === rule.id
                                  ? {
                                      ...rl,
                                      conditions: rl.conditions.map((c) => (c.id === cond.id ? { ...c, value: e.target.value } : c)),
                                    }
                                  : rl,
                              ),
                            }))
                          }
                        />
                      </div>
                    ))}

                    <div className="grid grid-cols-[100px_120px_minmax(0,1fr)] gap-2 max-[760px]:grid-cols-1">
                      <Field label="Status">
                        <Input
                          size="small"
                          type="number"
                          min={100}
                          max={599}
                          value={rule.response.status}
                          onChange={(e) =>
                            updateRoute(active.id, (r) => ({
                              ...r,
                              rules: r.rules.map((rl) =>
                                rl.id === rule.id
                                  ? { ...rl, response: { ...rl.response, status: Number(e.target.value) || 200 } }
                                  : rl,
                              ),
                            }))
                          }
                        />
                      </Field>
                      <Field label="Delay (ms)">
                        <Input
                          size="small"
                          type="number"
                          min={0}
                          max={60000}
                          value={rule.response.delayMs}
                          onChange={(e) =>
                            updateRoute(active.id, (r) => ({
                              ...r,
                              rules: r.rules.map((rl) =>
                                rl.id === rule.id
                                  ? { ...rl, response: { ...rl.response, delayMs: Number(e.target.value) || 0 } }
                                  : rl,
                              ),
                            }))
                          }
                        />
                      </Field>
                      <Field label="Response body">
                        <Input
                          size="small"
                          value={rule.response.body}
                          className="font-mono"
                          onChange={(e) =>
                            updateRoute(active.id, (r) => ({
                              ...r,
                              rules: r.rules.map((rl) =>
                                rl.id === rule.id ? { ...rl, response: { ...rl.response, body: e.target.value } } : rl,
                              ),
                            }))
                          }
                        />
                      </Field>
                    </div>
                  </div>
                ))
              )}
            </Card>
          )}

          {/* Expandable: Simulator State Updates */}
          {allowStateMutations && openSection === 'mutations' && (
            <Card className="surface gap-3 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="m-0 text-[14.5px] font-semibold text-text">State updates</h3>
                  <p className="m-0 text-[12px] text-muted">
                    Update shared Simulator state when this route responds so downstream services can react.
                  </p>
                </div>
                <Button variant="ghost" size="small" onClick={() => addMutation(active)}>
                  <Plus size={14} /> Add update
                </Button>
              </div>
              {active.defaultStateMutations.map((mut, idx) => (
                <div key={idx} className="grid grid-cols-[1fr_130px_1fr_auto] gap-2 max-[760px]:grid-cols-2">
                  <Input
                    size="small"
                    value={mut.key}
                    placeholder="state key"
                    className="font-mono"
                    onChange={(e) =>
                      updateRoute(active.id, (r) => ({
                        ...r,
                        defaultStateMutations: r.defaultStateMutations.map((m, i) =>
                          i === idx ? { ...m, key: e.target.value } : m,
                        ),
                      }))
                    }
                  />
                  <Select
                    size="small"
                    value={mut.op}
                    onChange={(e) =>
                      updateRoute(active.id, (r) => ({
                        ...r,
                        defaultStateMutations: r.defaultStateMutations.map((m, i) =>
                          i === idx ? { ...m, op: e.target.value as MockStateMutationOp } : m,
                        ),
                      }))
                    }
                  >
                    {MUT_OPS.map((op) => <option key={op} value={op}>{op}</option>)}
                  </Select>
                  <Input
                    size="small"
                    value={mut.value}
                    disabled={mut.op === 'delete'}
                    placeholder="value or delta"
                    className="font-mono"
                    onChange={(e) =>
                      updateRoute(active.id, (r) => ({
                        ...r,
                        defaultStateMutations: r.defaultStateMutations.map((m, i) =>
                          i === idx ? { ...m, value: e.target.value } : m,
                        ),
                      }))
                    }
                  />
                  <Button
                    variant="ghost"
                    size="small"
                    onClick={() =>
                      updateRoute(active.id, (r) => ({
                        ...r,
                        defaultStateMutations: r.defaultStateMutations.filter((_, i) => i !== idx),
                      }))
                    }
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              ))}
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

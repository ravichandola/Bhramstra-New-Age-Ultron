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
import { Plus, Trash2, Zap } from 'lucide-react';
import { useState } from 'react';
import { buildEmptyRoute, formatLatency, makeLocalId } from '../../domain/mockServer';
import { methodToneClass, statusTone } from './mockBadges';

const METHODS: SpecMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const COND_SOURCES: MockConditionSource[] = ['header', 'query', 'path', 'body', 'state'];
const COND_OPS: MockConditionOperator[] = ['equals', 'not_equals', 'contains', 'exists', 'gt', 'lt', 'regex'];
const MUT_OPS: MockStateMutationOp[] = ['set', 'increment', 'decrement', 'delete'];

interface MockRoutesTabProps {
  routes: MockRoute[];
  onChange: (routes: MockRoute[]) => void;
  allowStateMutations?: boolean;
}

export function MockRoutesTab({ routes, onChange, allowStateMutations = false }: MockRoutesTabProps) {
  const [selectedId, setSelectedId] = useState<string | null>(routes[0]?.id ?? null);
  const [showTokens, setShowTokens] = useState(false);

  const active = routes.find((r) => r.id === selectedId) ?? routes[0] ?? null;

  const updateRoute = (routeId: string, updater: (r: MockRoute) => MockRoute) => {
    onChange(routes.map((r) => (r.id === routeId ? updater(r) : r)));
  };

  const addRoute = () => {
    const next = buildEmptyRoute('GET', '/new-endpoint');
    onChange([...routes, next]);
    setSelectedId(next.id);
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
            name: '400 Bad Request',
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
              name: '504 Timeout (5s)',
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
              name: '200 Custom Success',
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
  };

  const addMutation = (route: MockRoute) => {
    const m: MockStateMutation = { key: 'lastEvent', op: 'set', value: 'OK' };
    updateRoute(route.id, (r) => ({ ...r, defaultStateMutations: [...r.defaultStateMutations, m] }));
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
        title="No routes yet"
        hint="Add a mock endpoint manually or generate routes automatically from a Swagger / OpenAPI spec."
        action={{ label: 'Add route', onClick: addRoute }}
      />
    );
  }

  return (
    <div className="grid grid-cols-[280px_minmax(0,1fr)] gap-4 max-[960px]:grid-cols-1">
      <Card className="flex flex-col gap-2 p-3">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-semibold uppercase tracking-wide text-muted">
            Routes ({routes.length})
          </span>
          <Button variant="ghost" size="small" onClick={addRoute}>
            <Plus size={14} /> Add
          </Button>
        </div>

        <div className="flex flex-col gap-1">
          {routes.map((route) => {
            const isSelected = active?.id === route.id;
            const currentResp =
              (route.activePresetId ? route.presets.find((p) => p.id === route.activePresetId)?.response : undefined) ??
              route.defaultResponse;
            return (
              <button
                key={route.id}
                type="button"
                onClick={() => setSelectedId(route.id)}
                className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-sm)] border px-2.5 py-2 text-left transition-colors ${
                  isSelected ? 'border-accent bg-accent-soft' : 'border-transparent bg-transparent hover:border-line hover:bg-card-2'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className={`rounded border px-1 py-0.5 font-mono text-[10px] font-bold ${methodToneClass(route.method)}`}>
                      {route.method}
                    </span>
                    <span className="truncate font-mono text-[12px] text-text">{route.path}</span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-muted">
                    {route.name} · {route.rules.length} rule{route.rules.length === 1 ? '' : 's'}
                  </div>
                </div>
                <Badge tone={currentResp.timeout ? 'danger' : statusTone(currentResp.status)} size="small">
                  {currentResp.timeout ? 'TO' : currentResp.status}
                </Badge>
              </button>
            );
          })}
        </div>
      </Card>

      {active && activeBehavior && (
        <div className="flex flex-col gap-4">
          <Card className="flex flex-col gap-4 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
              <div className="flex flex-wrap items-center gap-3">
                <Switch
                  checked={active.enabled}
                  onCheckedChange={(checked) => updateRoute(active.id, (r) => ({ ...r, enabled: checked }))}
                  aria-label={active.enabled ? 'Route enabled' : 'Route disabled'}
                />
                <span className="text-[14px] font-semibold text-text">{active.name}</span>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  size="small"
                  aria-expanded={showTokens}
                  onClick={() => setShowTokens((v) => !v)}
                >
                  {showTokens ? 'Hide dynamic tokens' : 'Show dynamic tokens'}
                </Button>
                <Button variant="danger" size="small" onClick={() => deleteRoute(active.id)}>
                  <Trash2 size={14} /> Delete
                </Button>
              </div>
            </div>

            {showTokens && (
              <div className="rounded-[var(--radius-sm)] border border-line bg-bg p-3">
                <div className="mb-2 text-[12px] font-semibold text-text">Dynamic test data placeholders</div>
                <div className="flex flex-wrap gap-1.5">
                  {DYNAMIC_TOKEN_CATALOG.map((item) => (
                    <button
                      key={item.token}
                      type="button"
                      title={item.description}
                      onClick={() =>
                        updateRoute(active.id, (r) =>
                          updateActiveResponse(r, { body: `${activeBehavior.body}\n${item.token}` }),
                        )
                      }
                      className="cursor-pointer rounded border border-line bg-card px-2 py-0.5 font-mono text-[11px] text-accent-text hover:border-accent"
                    >
                      {item.token}
                    </button>
                  ))}
                </div>
              </div>
            )}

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
              <Field label="Route label">
                <Input
                  value={active.name}
                  onChange={(e) => updateRoute(active.id, (r) => ({ ...r, name: e.target.value }))}
                />
              </Field>
            </div>

            {/* Success / Failure / Timeout Presets */}
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12.5px] font-semibold text-text">Active response preset</span>
                <div className="flex flex-wrap gap-1.5">
                  <Button variant="ghost" size="small" onClick={() => addPreset(active, 'success')}>+ Success</Button>
                  <Button variant="ghost" size="small" onClick={() => addPreset(active, 'failure')}>+ Failure</Button>
                  <Button variant="ghost" size="small" onClick={() => addPreset(active, 'timeout')}>+ Timeout</Button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  variant={!active.activePresetId ? 'primary' : 'ghost'}
                  size="small"
                  onClick={() => updateRoute(active.id, (r) => ({ ...r, activePresetId: undefined }))}
                >
                  Default ({active.defaultResponse.status})
                </Button>
                {active.presets.map((preset) => (
                  <Button
                    key={preset.id}
                    variant={active.activePresetId === preset.id ? 'primary' : 'ghost'}
                    size="small"
                    onClick={() => updateRoute(active.id, (r) => ({ ...r, activePresetId: preset.id }))}
                  >
                    {preset.name}
                  </Button>
                ))}
              </div>
            </div>

            {/* Delay, Timeout & Status Controls */}
            <div className="grid grid-cols-[110px_140px_140px_minmax(0,1fr)] gap-3 max-[760px]:grid-cols-2">
              <Field label="HTTP status">
                <Input
                  type="number"
                  min={100}
                  max={599}
                  value={activeBehavior.status}
                  onChange={(e) =>
                    updateRoute(active.id, (r) => updateActiveResponse(r, { status: Number(e.target.value) || 200 }))
                  }
                />
              </Field>
              <Field label="Delay (ms)">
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
              <div className="flex items-end pb-2">
                <Switch
                  checked={activeBehavior.timeout}
                  onCheckedChange={(checked) =>
                    updateRoute(active.id, (r) => updateActiveResponse(r, { timeout: checked }))
                  }
                  aria-label={activeBehavior.timeout ? `Timeout (${formatLatency(activeBehavior.timeoutMs)})` : 'Simulate timeout'}
                />
                <span className="ml-2 text-[12.5px] text-text">
                  {activeBehavior.timeout ? `Timeout (${formatLatency(activeBehavior.timeoutMs)})` : 'Simulate timeout'}
                </span>
              </div>
            </div>

            <Field label="Custom response body (supports JSON & dynamic tokens)">
              <Textarea
                rows={7}
                value={activeBehavior.body}
                onChange={(e) => updateRoute(active.id, (r) => updateActiveResponse(r, { body: e.target.value }))}
                className="font-mono text-[12.5px]"
                spellCheck={false}
              />
            </Field>
          </Card>

          {/* Conditional Rules */}
          <Card className="flex flex-col gap-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="m-0 text-[15px] font-semibold text-text">Conditional responses ({active.rules.length})</h3>
                <p className="m-0 text-[12px] text-muted">
                  First matching rule wins before the active preset. Match on header, query, path, JSON body, or Simulator state.
                </p>
              </div>
              <Button variant="ghost" size="small" onClick={() => addRule(active)}>
                <Plus size={14} /> Add rule
              </Button>
            </div>

            {active.rules.map((rule) => (
              <div key={rule.id} className="flex flex-col gap-2.5 rounded-[var(--radius-sm)] border border-line bg-bg p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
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
                    <Input
                      value={rule.name}
                      onChange={(e) =>
                        updateRoute(active.id, (r) => ({
                          ...r,
                          rules: r.rules.map((rl) => (rl.id === rule.id ? { ...rl, name: e.target.value } : rl)),
                        }))
                      }
                      className="w-[220px]"
                    />
                    <Select
                      value={rule.matchMode}
                      onChange={(e) =>
                        updateRoute(active.id, (r) => ({
                          ...r,
                          rules: r.rules.map((rl) =>
                            rl.id === rule.id ? { ...rl, matchMode: e.target.value as 'all' | 'any' } : rl,
                          ),
                        }))
                      }
                      className="w-[110px]"
                    >
                      <option value="all">Match ALL</option>
                      <option value="any">Match ANY</option>
                    </Select>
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
                  <div key={cond.id} className="grid grid-cols-[110px_1fr_120px_1fr] gap-2 max-[760px]:grid-cols-2">
                    <Select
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
                      value={cond.key}
                      placeholder="key (e.g. amount)"
                      className="font-mono text-[12px]"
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
                      value={cond.value}
                      placeholder="value"
                      disabled={cond.operator === 'exists'}
                      className="font-mono text-[12px]"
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

                <div className="grid grid-cols-[100px_110px_minmax(0,1fr)] gap-2 max-[760px]:grid-cols-1">
                  <Field label="Status">
                    <Input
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
                      value={rule.response.body}
                      className="font-mono text-[12px]"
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
            ))}
          </Card>

          {allowStateMutations && (
            <Card className="flex flex-col gap-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="m-0 text-[15px] font-semibold text-text">
                    State mutations ({active.defaultStateMutations.length})
                  </h3>
                  <p className="m-0 text-[12px] text-muted">
                    Update shared Simulator state when this route responds so downstream services can react.
                  </p>
                </div>
                <Button variant="ghost" size="small" onClick={() => addMutation(active)}>
                  <Plus size={14} /> Add mutation
                </Button>
              </div>
              {active.defaultStateMutations.map((mut, idx) => (
                <div key={idx} className="grid grid-cols-[1fr_130px_1fr_auto] gap-2 max-[760px]:grid-cols-2">
                  <Input
                    value={mut.key}
                    placeholder="state key"
                    className="font-mono text-[12px]"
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
                    value={mut.value}
                    disabled={mut.op === 'delete'}
                    placeholder="value or delta"
                    className="font-mono text-[12px]"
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

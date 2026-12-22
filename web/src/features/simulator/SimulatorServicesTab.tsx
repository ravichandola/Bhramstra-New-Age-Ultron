import { Badge, Button, Card, Field, Input } from '@bhramastra/ui';
import type { SimulatorEnvironment, SimulatorService } from '@bhramastra/api-contracts';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { buildEmptyRoute, makeLocalId } from '../../domain/mockServer';
import { toMockSlug } from '@bhramastra/api-core';
import { MockRoutesTab } from '../mock-servers/MockRoutesTab';
import { serviceModeLabel, serviceModeTone } from '../mock-servers/mockBadges';

interface SimulatorServicesTabProps {
  env: SimulatorEnvironment;
  onChange: (next: SimulatorEnvironment) => void;
}

export function SimulatorServicesTab({ env, onChange }: SimulatorServicesTabProps) {
  const [selectedId, setSelectedId] = useState<string>(env.services[0]?.id ?? '');
  const active = env.services.find((s) => s.id === selectedId) ?? env.services[0] ?? null;

  const updateService = (serviceId: string, patch: Partial<SimulatorService>) => {
    onChange({
      ...env,
      services: env.services.map((s) => (s.id === serviceId ? { ...s, ...patch } : s)),
    });
  };

  const addService = () => {
    const n = env.services.length + 1;
    const svc: SimulatorService = {
      id: makeLocalId('svc'),
      name: `Service ${n}`,
      slug: `service-${n}`,
      description: '',
      basePath: `/service-${n}`,
      role: 'dependency',
      mode: 'healthy',
      slowDelayMs: 5_000,
      errorRatePercent: 50,
      errorStatus: 503,
      errorBody: '{"error":"Service unavailable"}',
      routes: [buildEmptyRoute('GET', '/status')],
    };
    onChange({ ...env, services: [...env.services, svc] });
    setSelectedId(svc.id);
  };

  const removeService = (id: string) => {
    const remaining = env.services.filter((s) => s.id !== id);
    onChange({
      ...env,
      services: remaining,
      edges: env.edges.filter((e) => e.fromServiceId !== id && e.toServiceId !== id),
    });
    if (selectedId === id) setSelectedId(remaining[0]?.id ?? '');
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {env.services.map((svc) => (
          <Button
            key={svc.id}
            variant={active?.id === svc.id ? 'primary' : 'ghost'}
            size="small"
            onClick={() => setSelectedId(svc.id)}
          >
            {svc.name}
            <Badge tone={serviceModeTone(svc.mode)} size="small">{serviceModeLabel(svc.mode)}</Badge>
          </Button>
        ))}
        <Button variant="ghost" size="small" onClick={addService}>
          <Plus size={14} /> Add service
        </Button>
      </div>

      {active && (
        <>
          <Card className="grid grid-cols-[minmax(0,1fr)_220px_auto] items-end gap-3 p-4 max-[760px]:grid-cols-1">
            <Field label="Service name">
              <Input
                value={active.name}
                onChange={(e) =>
                  updateService(active.id, { name: e.target.value, slug: toMockSlug(e.target.value) })
                }
              />
            </Field>
            <Field label="Gateway base path">
              <Input
                value={active.basePath}
                className="font-mono"
                onChange={(e) =>
                  updateService(active.id, {
                    basePath: e.target.value.startsWith('/') ? e.target.value : `/${e.target.value}`,
                  })
                }
              />
            </Field>
            <Button variant="danger" size="small" onClick={() => removeService(active.id)}>
              <Trash2 size={14} /> Remove service
            </Button>
          </Card>

          <MockRoutesTab
            routes={active.routes}
            allowStateMutations
            onChange={(routes) => updateService(active.id, { routes })}
          />
        </>
      )}
    </div>
  );
}

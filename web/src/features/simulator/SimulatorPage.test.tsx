import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MockHistoryEntry, SimulatorEnvironment } from '@bhramastra/api-contracts';
import { describe, expect, it } from 'vitest';
import type { Services, SimulatorRepository } from '../../application/ports';
import { ServicesProvider } from '../../application/services';
import { FeedbackProvider } from '../../shared/feedback';
import { SimulatorPage } from './SimulatorPage';

function makeFakeRepo(): SimulatorRepository {
  let envs: SimulatorEnvironment[] = [];
  const histories = new Map<string, MockHistoryEntry[]>();
  return {
    async list() { return [...envs]; },
    async save(_ws, env) {
      const idx = envs.findIndex((e) => e.id === env.id);
      envs = idx >= 0 ? envs.map((e) => (e.id === env.id ? env : e)) : [env, ...envs];
      return env;
    },
    async remove(_ws, id) {
      envs = envs.filter((e) => e.id !== id);
      histories.delete(id);
    },
    async history(_ws, id) { return [...(histories.get(id) ?? [])]; },
    async saveHistory(_ws, id, entries) { histories.set(id, [...entries]); },
  };
}

function makeServices(): Services {
  return {
    config: { configured: true, region: null, extensionUrl: null, ciSuitesUrl: null },
    simulator: makeFakeRepo(),
  } as unknown as Services;
}

describe('SimulatorPage', () => {
  it('loads Order Service Ecosystem, applies Payment OK -> Inventory unavailable scenario, and runs flow', async () => {
    const user = userEvent.setup();
    render(
      <ServicesProvider services={makeServices()}>
        <FeedbackProvider>
          <SimulatorPage
            workspace={{ id: 'ws-1', name: 'QA', role: 'owner', createdAt: '' } as never}
            me={{ id: 'u-1', name: 'Ravi', email: 'ravi@example.com' } as never}
            reloadWorkspaces={async () => {}}
            go={() => {}}
            workbench={{ access: { state: 'ready', enabled: true }, reload: () => {}, save: async () => {} }}
          />
        </FeedbackProvider>
      </ServicesProvider>,
    );

    await waitFor(() => expect(screen.getByText('Load Order Service Ecosystem')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Load Order Service Ecosystem' }));

    await waitFor(() => expect(screen.getByText('1. Pick a failure or normal scenario')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: /Payment OK → Inventory unavailable/i }));
    await user.click(screen.getByRole('button', { name: /Run Checkout Flow/i }));
    await user.click(screen.getByRole('button', { name: /Run scenario flow/i }));

    await waitFor(() => expect(screen.getByText(/INVENTORY_UNAVAILABLE/)).toBeInTheDocument());
    expect(screen.getByText(/PARTIAL/)).toBeInTheDocument();
  });
});

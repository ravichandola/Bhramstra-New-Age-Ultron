import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MockHistoryEntry, MockServerConfig } from '@bhramastra/api-contracts';
import { describe, expect, it } from 'vitest';
import type { MockServerRepository, Services } from '../../application/ports';
import { ServicesProvider } from '../../application/services';
import { FeedbackProvider } from '../../shared/feedback';
import { MockServersPage } from './MockServersPage';

function makeFakeRepo(): MockServerRepository {
  let servers: MockServerConfig[] = [];
  const histories = new Map<string, MockHistoryEntry[]>();
  return {
    async list() { return [...servers]; },
    async save(_ws, server) {
      const idx = servers.findIndex((s) => s.id === server.id);
      servers = idx >= 0 ? servers.map((s) => (s.id === server.id ? server : s)) : [server, ...servers];
      return server;
    },
    async remove(_ws, id) {
      servers = servers.filter((s) => s.id !== id);
      histories.delete(id);
    },
    async history(_ws, id) { return [...(histories.get(id) ?? [])]; },
    async saveHistory(_ws, id, entries) { histories.set(id, [...entries]); },
  };
}

function makeServices(): Services {
  return {
    config: { configured: true, region: null, extensionUrl: null, ciSuitesUrl: null },
    mockServers: makeFakeRepo(),
  } as unknown as Services;
}

describe('MockServersPage', () => {
  it('loads starter Payment API mock and lets user execute a request in Try It Live', async () => {
    const user = userEvent.setup();
    render(
      <ServicesProvider services={makeServices()}>
        <FeedbackProvider>
          <MockServersPage
            workspace={{ id: 'ws-1', name: 'QA', role: 'owner', createdAt: '' } as never}
            me={{ id: 'u-1', name: 'Ravi', email: 'ravi@example.com' } as never}
            reloadWorkspaces={async () => {}}
            go={() => {}}
            workbench={{ access: { state: 'ready', enabled: true }, reload: () => {}, save: async () => {} }}
          />
        </FeedbackProvider>
      </ServicesProvider>,
    );

    await waitFor(() => expect(screen.getByText('Load Payment API mock')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Load Payment API mock' }));

    await waitFor(() => expect(screen.getByText('1. What should this endpoint return right now?')).toBeInTheDocument());

    await user.click(screen.getByRole('tab', { name: 'Test Request' }));
    await user.click(screen.getByRole('button', { name: /Send POST request/i }));

    await waitFor(() => expect(screen.getByText(/"paymentId": "PAY1"/)).toBeInTheDocument());
    expect(screen.getByRole('tab', { name: 'History (1)' })).toBeInTheDocument();
  });

  it('generates a mock server from pasted Swagger/OpenAPI YAML and renders it immediately', async () => {
    const user = userEvent.setup();
    render(
      <ServicesProvider services={makeServices()}>
        <FeedbackProvider>
          <MockServersPage
            workspace={{ id: 'ws-1', name: 'QA', role: 'owner', createdAt: '' } as never}
            me={{ id: 'u-1', name: 'Ravi', email: 'ravi@example.com' } as never}
            reloadWorkspaces={async () => {}}
            go={() => {}}
            workbench={{ access: { state: 'ready', enabled: true }, reload: () => {}, save: async () => {} }}
          />
        </FeedbackProvider>
      </ServicesProvider>,
    );

    await waitFor(() => expect(screen.getByRole('button', { name: /From Swagger \/ OpenAPI/i })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /From Swagger \/ OpenAPI/i }));
    await user.click(screen.getByRole('button', { name: 'Generate Mock Server' }));

    await waitFor(() => expect(screen.getByText('1. What should this endpoint return right now?')).toBeInTheDocument());
    expect(screen.getAllByText('/payments').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: /Use in your app \(URL\)/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Use in your app \(URL\)/i }));
    expect(screen.getByText('http://127.0.0.1:4010/mock/payment-api-mock')).toBeInTheDocument();
  });
});

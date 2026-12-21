import type { RedactedExchange } from '@bhramastra/api-contracts';
import { createFakeExchangeSource } from '@bhramastra/api-core';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { EvidenceRepository, Services } from '../../application/ports';
import type { ScreenProps } from '../../application/screen';
import { ServicesProvider } from '../../application/services';
import type { CoverageRow, KeptOperation } from '../../domain/evidence';
import { FeedbackProvider } from '../../shared/feedback';
import { EvidencePage } from './EvidencePage';

const op = (o: Partial<KeptOperation> & Pick<KeptOperation, 'id' | 'method' | 'pathTemplate'>): KeptOperation => ({
  specRevisionId: 'r', specKey: 'shop', specTitle: 'Shop', operationId: null, summary: null, tags: [], details: {}, ...o,
});
const OPS = [
  op({ id: 'create', method: 'POST', pathTemplate: '/orders', details: { bodyKeys: ['sku'], statuses: ['201'], example: { body: '{"sku":"A"}' } } }),
  op({ id: 'get', method: 'GET', pathTemplate: '/orders/{id}', details: { statuses: ['200'] } }),
];
const ex = (o: Partial<RedactedExchange> = {}): RedactedExchange => ({
  id: 'e1', stepRef: 'step-1', method: 'POST', url: 'https://shop.test/orders', status: 201, startedAt: 1_000, durationMs: 120,
  requestBodyKeys: ['sku'], ...o,
});
const COVERAGE: CoverageRow[] = [
  { operationId: 'create', specKey: 'shop', method: 'POST', pathTemplate: '/orders', linkCount: 1, stepRefs: ['step-1'] },
  { operationId: 'get', specKey: 'shop', method: 'GET', pathTemplate: '/orders/{id}', linkCount: 0, stepRefs: [] },
];

function repo(over: Partial<EvidenceRepository> = {}) {
  return {
    operations: vi.fn(async () => OPS), links: vi.fn(async () => []), coverage: vi.fn(async () => COVERAGE),
    confirm: vi.fn(async () => ({ id: 'l1' })), remove: vi.fn(async () => undefined), ...over,
  } satisfies EvidenceRepository;
}
function show(evidence: EvidenceRepository, source?: Services['evidenceSource']) {
  const services = { evidence, ...(source ? { evidenceSource: source } : {}) } as unknown as Services;
  const props = { workspace: { id: 'w1', name: 'Acme', role: 'tester' }, me: { id: 'u1' } } as unknown as ScreenProps;
  return render(<ServicesProvider services={services}><FeedbackProvider><EvidencePage {...props} /></FeedbackProvider></ServicesProvider>);
}
const search = async (user: ReturnType<typeof userEvent.setup>, step = 'step-1') => {
  await user.click(await screen.findByLabelText('Step reference'));
  await user.paste(step);
  await user.click(screen.getByLabelText('Environment host'));
  await user.paste('shop.test');
  await user.click(screen.getByRole('button', { name: 'Find API calls' }));
};

describe('Evidence panel', () => {
  it('says capture is needed when no source is connected, and does not invent candidates', async () => {
    const user = userEvent.setup();
    show(repo());
    await search(user);
    expect(await screen.findByText(/needs capture/i)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Candidate operations' })).not.toBeInTheDocument();
  });

  it('lists the matching operation first with its reasons, pre-selected', async () => {
    const user = userEvent.setup();
    show(repo(), createFakeExchangeSource({ connected: true, exchanges: [ex(), ex({ id: 'e2', method: 'GET', url: 'https://shop.test/orders/42', status: 200 })] }));
    await search(user);
    const list = await screen.findByRole('list', { name: 'Candidate operations' });
    const items = within(list).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('POST /orders');
    expect(within(items[0]!).getByText(/method POST matches/)).toBeInTheDocument();
    expect(within(items[0]!).getByRole('radio')).toBeChecked();
  });

  it('lists a low-confidence candidate without selecting it', async () => {
    const user = userEvent.setup();
    show(repo(), createFakeExchangeSource({ connected: true, exchanges: [ex({ id: 'e2', method: 'GET', url: 'https://shop.test/orders/42', status: 500 })] }));
    await search(user);
    const radio = await screen.findByRole('radio', { name: /GET \/orders\/\{id\}/ });
    expect(radio).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Confirm link' })).toBeDisabled();
  });

  it('shows a draft built from the spec example, with no recorded value in it', async () => {
    const user = userEvent.setup();
    const recorded = ex({ url: 'https://shop.test/orders?token=***' });
    show(repo(), createFakeExchangeSource({ connected: true, exchanges: [recorded] }));
    await search(user);
    await user.click(await screen.findByRole('button', { name: 'Create draft' }));
    const draft = await screen.findByRole('region', { name: 'Draft request' });
    expect(within(draft).getByText('{{baseUrl}}/orders')).toBeInTheDocument();
    expect(within(draft).getByText(/Unsaved/)).toBeInTheDocument();
    expect(draft.textContent).toContain('"sku":"A"');
    expect(draft.textContent).not.toContain('token');
    expect(draft.textContent).not.toContain('shop.test');
  });

  it('shows browser and API timing as two separate measurements, never added together', async () => {
    const user = userEvent.setup();
    show(repo(), createFakeExchangeSource({ connected: true, exchanges: [ex()] }));
    await search(user);
    const browser = await screen.findByRole('region', { name: 'Browser step timing' });
    expect(within(browser).getByText(/120 ms/)).toBeInTheDocument();
    const api = screen.getByRole('region', { name: 'API request timing' });
    expect(within(api).getByText(/Not measured yet/)).toBeInTheDocument();
    expect(screen.getByText(/separate measurements/i)).toBeInTheDocument();
    expect(screen.queryByText(/total/i)).not.toBeInTheDocument();
  });

  it('records the link only when a person confirms it', async () => {
    const user = userEvent.setup();
    const evidence = repo();
    show(evidence, createFakeExchangeSource({ connected: true, exchanges: [ex()] }));
    await search(user);
    await screen.findByRole('list', { name: 'Candidate operations' });
    expect(evidence.confirm).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Confirm link' }));
    await waitFor(() => expect(evidence.confirm).toHaveBeenCalledWith('w1', expect.objectContaining({
      operationId: 'create', stepRef: 'step-1', confidence: expect.any(Number), reason: expect.stringContaining('method POST matches'),
    })));
  });

  it('asks for a spec when none is kept', async () => {
    const user = userEvent.setup();
    show(repo({ operations: vi.fn(async () => []) }), createFakeExchangeSource({ connected: true }));
    await search(user);
    expect(await screen.findByText(/No spec is kept for matching/)).toBeInTheDocument();
  });
});

describe('Coverage view', () => {
  it('shows coverage, puts uncovered operations first, and filters', async () => {
    const user = userEvent.setup();
    show(repo());
    await user.click(await screen.findByRole('tab', { name: 'Coverage' }));
    expect(await screen.findByText('1 of 2 operations have a reviewed link (50%)')).toBeInTheDocument();
    const rows = screen.getAllByTestId('coverage-row');
    expect(rows[0]).toHaveTextContent('GET /orders/{id}');
    await user.click(screen.getByLabelText('Only without a link'));
    expect(screen.getAllByTestId('coverage-row')).toHaveLength(1);
    await user.click(screen.getByLabelText('Only without a link'));
    await user.click(screen.getByLabelText('Search'));
    await user.paste('post');
    expect(screen.getAllByTestId('coverage-row')).toHaveLength(1);
  });

  it('says what to do when no spec is kept', async () => {
    const user = userEvent.setup();
    show(repo({ coverage: vi.fn(async () => []) }));
    await user.click(await screen.findByRole('tab', { name: 'Coverage' }));
    expect(await screen.findByText(/No spec is kept for matching/)).toBeInTheDocument();
  });

  it('shows a load error with a retry', async () => {
    const user = userEvent.setup();
    show(repo({ coverage: vi.fn(async () => { throw new Error('boom'); }) }));
    await user.click(await screen.findByRole('tab', { name: 'Coverage' }));
    expect(await screen.findByText(/boom/)).toBeInTheDocument();
  });
});

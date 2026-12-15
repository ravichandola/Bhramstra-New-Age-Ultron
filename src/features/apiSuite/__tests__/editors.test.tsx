import 'fake-indexeddb/auto';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiProvider } from '../../../ai/types';
import { learn } from '../../../apiRun/baseline';
import type { ApiSuite, ApiSuiteItem, FieldRule } from '../../../apiRun/types';
import { useApiSuiteStore } from '../../../store/useApiSuiteStore';
import { useSyncStore } from '../../../store/useSyncStore';
import { db } from '../../../storage/db';
import { ApiSuitePanel } from '../ApiSuitePanel';
import { BaselineEditor } from '../BaselineEditor';
import { RulesEditor } from '../RulesEditor';
import { ShareActions } from '../ShareActions';
import { TestDataEditor } from '../TestDataEditor';

const sync = vi.hoisted(() => ({ shareSuite: vi.fn(), teamSuites: vi.fn(), publishRun: vi.fn() }));
vi.mock('../../../backend/apiSuiteSync', () => sync);

const item = (over: Partial<ApiSuiteItem> = {}): ApiSuiteItem => ({
  id: 'i1', title: 'POST /orders: valid', operationKey: 'POST /orders', kind: 'happy', method: 'POST', path: '/orders',
  pathValues: {}, query: {}, headers: {}, body: { qty: 1 }, expect: {}, ...over,
});
const suite = (over: Partial<ApiSuite> = {}): ApiSuite => ({
  id: 's1', name: 'Shop', sourceKey: 'k', baseUrl: 'https://shop.test', auth: { type: 'none', values: {} }, variables: {}, authSchemes: [], items: [item()], createdAt: 1, ...over,
});

let latest: ApiSuite;
function Holder({ start, children }: { start: ApiSuite; children(s: ApiSuite, set: (n: ApiSuite) => void): React.ReactNode }) {
  const [value, set] = useState(start);
  latest = value;
  return <>{children(value, set)}</>;
}

beforeEach(async () => {
  vi.clearAllMocks();
  await db.apiSuites.clear();
  useApiSuiteStore.setState({ suites: [], lastRuns: {} });
  useSyncStore.setState({ target: null });
});
afterEach(cleanup);

describe('test data', () => {
  it('saves a corrected body and refuses broken JSON', async () => {
    const user = userEvent.setup();
    render(<Holder start={suite()}>{(s, set) => <TestDataEditor suite={s} onSuite={set} />}</Holder>);
    await user.click(screen.getByText(/Test data/));
    await user.click(screen.getByText('POST /orders'));
    const box = screen.getByLabelText('Body for POST /orders');
    await user.clear(box);
    await user.type(box, '{{ broken');
    await user.click(screen.getByTestId('api-body-save'));
    expect(screen.getByRole('status')).toHaveTextContent('not valid JSON');
    await user.clear(box);
    await user.type(box, '{{"qty":7}');
    await user.click(screen.getByTestId('api-body-save'));
    expect(latest.items[0]!.body).toEqual({ qty: 7 });
  });
});

describe('business rules', () => {
  const rules = learn([{ total: 2 }, { total: 2 }], undefined);
  const ai = (answer: string[]): AiProvider => ({ availability: async () => 'available', generateJson: async () => ({ rules: answer }) }) as unknown as AiProvider;

  it('adds a readable rule, refuses code, and removes', async () => {
    const user = userEvent.setup();
    render(<Holder start={suite()}>{(s, set) => <RulesEditor suite={s} onSuite={set} ai={ai([])} />}</Holder>);
    await user.click(screen.getByText(/Business rules/));
    await user.type(screen.getByLabelText('Rule'), 'alert(1)');
    await user.click(screen.getByTestId('api-rule-add'));
    expect(latest.rules).toBeUndefined();
    await user.clear(screen.getByLabelText('Rule'));
    await user.type(screen.getByLabelText('Rule'), 'total > 0');
    await user.click(screen.getByTestId('api-rule-add'));
    expect(latest.rules).toMatchObject([{ operationKey: 'POST /orders', expression: 'total > 0' }]);
    await user.click(screen.getByRole('button', { name: 'Remove rule total > 0' }));
    expect(latest.rules).toEqual([]);
  });

  it('offers only suggestions the extension can read', async () => {
    const user = userEvent.setup();
    render(<Holder start={suite({ items: [item({ expect: { rules } })] })}>{(s, set) => <RulesEditor suite={s} onSuite={set} ai={ai(['total >= 0', 'fetch("x")'])} />}</Holder>);
    await user.click(screen.getByText(/Business rules/));
    await user.click(await screen.findByRole('button', { name: 'Suggest' }));
    expect(await screen.findByRole('button', { name: /total >= 0/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /fetch/ })).not.toBeInTheDocument();
  });
});

describe('baseline', () => {
  it('changes a field rule and can forget the baseline', async () => {
    const user = userEvent.setup();
    const changed = vi.fn<(next: FieldRule[] | undefined) => void>();
    render(<BaselineEditor rules={learn([{ currency: 'INR' }, { currency: 'INR' }], undefined)} onChange={changed} />);
    await user.selectOptions(screen.getByLabelText('Check for currency'), 'exact');
    expect(changed).toHaveBeenCalledWith([expect.objectContaining({ path: 'currency', mode: 'exact', values: ['INR'] })]);
    await user.click(screen.getByRole('button', { name: 'Learn again on the next run' }));
    expect(changed).toHaveBeenLastCalledWith(undefined);
  });
});

describe('team', () => {
  const target = { workspaceId: 'w1', workspaceName: 'Acme', role: 'tester' } as never;

  it('shares the open suite and shows the answer', async () => {
    const user = userEvent.setup();
    useSyncStore.setState({ target });
    sync.shareSuite.mockResolvedValue('Shared with Acme.');
    render(<ShareActions suite={suite()} />);
    await user.click(screen.getByText('Share and schedule'));
    await user.click(screen.getByTestId('api-share-team'));
    expect(await screen.findByText('Shared with Acme.')).toBeInTheDocument();
  });

  it('adds team suites without replacing the copy already here', async () => {
    const user = userEvent.setup();
    useSyncStore.setState({ target });
    await db.apiSuites.put(suite({ baseUrl: 'https://mine.test' }));
    sync.teamSuites.mockResolvedValue([suite({ baseUrl: 'https://elsewhere.test' }), suite({ id: 's2', name: 'Payments' })]);
    render(<ApiSuitePanel />);
    await screen.findByText('Shop');
    await user.click(screen.getByTestId('api-team-fetch'));
    expect(await screen.findByText('1 added from Acme.')).toBeInTheDocument();
    expect((await db.apiSuites.get('s1'))!.baseUrl).toBe('https://mine.test');
  });
});

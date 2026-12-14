import 'fake-indexeddb/auto';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HttpClient, HttpRequest } from '../../../apiRun/http';
import { db } from '../../../storage/db';
import { useApiSuiteStore } from '../../../store/useApiSuiteStore';
import { useTestCaseStore } from '../../../store/useTestCaseStore';
import { ReviewTab } from '../../review/ReviewTab';
import { ApiSuitePanel } from '../ApiSuitePanel';

const SPEC = `
openapi: 3.0.0
info: { title: Pets, version: "1" }
servers: [{ url: "https://pets.test" }]
security: [{ key: [] }]
components: { securitySchemes: { key: { type: apiKey, in: header, name: x-api-key } } }
paths:
  /pets:
    get: { responses: { "200": { description: ok } } }
    post: { responses: { "201": { description: ok } } }
`;

const sent: HttpRequest[] = [];
const http: HttpClient = {
  send: async (r) => {
    sent.push(r);
    const signed = r.headers['x-api-key'] === 'S3CRET';
    return { status: signed ? 404 : 401, headers: {}, body: '{"token":"abc","name":"x"}', ms: 4 };
  },
};
const network = vi.fn(() => Promise.reject(new Error('no network during import')));

beforeEach(async () => {
  vi.stubGlobal('fetch', network);
  await Promise.all([db.testCases.clear(), db.apiSuites.clear(), db.apiRuns.clear()]);
  useTestCaseStore.getState().reset();
  sent.length = 0;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('import to a running suite', () => {
  it('creates the suite in one step, asks for the key, runs reads only and learns the expected status', async () => {
    const user = userEvent.setup();
    render(<ReviewTab />);
    await user.click(screen.getByTestId('api-import-open'));
    await user.upload(screen.getByTestId('api-file'), Object.assign(new File([SPEC], 'pets.yaml'), { text: async () => SPEC }));
    await user.click(await screen.findByTestId('api-create-suite'));
    await screen.findByTestId('api-open-suite');
    const [suite] = await db.apiSuites.toArray();
    expect(suite).toMatchObject({ name: 'Pets', baseUrl: 'https://pets.test', auth: { type: 'apiKey' } });
    expect(await db.testCases.count()).toBe(suite!.items.length);
    expect(network).not.toHaveBeenCalled();
    cleanup();

    render(<ApiSuitePanel initialId={suite!.id} http={http} />);
    await user.type(await screen.findByLabelText('API key'), 'S3CRET');
    await user.click(screen.getByTestId('api-run'));
    expect((await screen.findByTestId('api-count-failed')).textContent).toContain('1');
    expect(screen.getByTestId('api-count-passed').textContent).toContain('2');
    // The read, then the two cases that sign in wrongly on purpose.
    expect(sent.map((r) => [r.method, r.headers['x-api-key']])).toEqual([['GET', 'S3CRET'], ['GET', undefined], ['GET', 'invalid']]);

    await user.click(screen.getByRole('button', { name: /GET \/pets: valid request/ }));
    await user.click(screen.getByTestId('api-accept'));
    await user.click(screen.getByTestId('api-run'));
    await vi.waitFor(() => expect(screen.getByTestId('api-count-passed').textContent).toContain('3'));

    // Neither the key nor a token in a response is written down.
    const stored = JSON.stringify([await db.apiSuites.toArray(), await db.apiRuns.toArray(), await db.testCases.toArray()]);
    expect(stored).not.toContain('S3CRET');
    expect(stored).not.toContain('"abc"');
    expect(useApiSuiteStore.getState().suites).toHaveLength(1);
  }, 30_000);
});

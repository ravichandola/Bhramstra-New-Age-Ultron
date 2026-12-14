// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { ApiSuite } from '../../src/apiRun/types';
import { workflowYaml } from '../../src/features/apiSuite/ciExport';
import { runFile } from './runFile';

const suite: ApiSuite = {
  id: 's', name: 'Shop', sourceKey: 'k', baseUrl: 'https://api.test', auth: { type: 'bearer', values: {} }, variables: {}, authSchemes: [], createdAt: 0,
  items: [{ id: 'a', title: 'list', operationKey: 'GET /a', kind: 'happy', method: 'GET', path: '/a', pathValues: {}, query: {}, headers: {}, expect: { status: '200' } }],
};

describe('CI run', () => {
  it('takes secrets from the environment and fails the job on a failure', async () => {
    const lines: string[] = [];
    const http = { send: async (r: { headers: Record<string, string> }) => ({ status: r.headers.Authorization === 'Bearer T' ? 200 : 401, headers: {}, body: '{}', ms: 1 }) };
    expect(await runFile(suite, { BHRAMASTRA_SECRET_TOKEN: 'T' }, http, (l) => lines.push(l))).toBe(0);
    expect(await runFile(suite, {}, http, (l) => lines.push(l))).toBe(1);
    expect(lines.join('\n')).toContain('got 401');
  });

  it('writes a workflow that names the secrets and holds none', () => {
    expect(workflowYaml(suite, 's.json')).toContain('BHRAMASTRA_SECRET_TOKEN: ${{ secrets.BHRAMASTRA_SECRET_TOKEN }}');
  });
});

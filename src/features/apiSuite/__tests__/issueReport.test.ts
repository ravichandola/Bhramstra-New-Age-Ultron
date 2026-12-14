import { describe, expect, it } from 'vitest';
import type { ApiItemResult, ApiSuite } from '../../../apiRun/types';
import { apiIssue } from '../issueReport';

describe('a Jira issue for a failed API result', () => {
  it('carries the failed checks and leaves out query values and the response', () => {
    const result: ApiItemResult = {
      itemId: 'a', title: 'List orders', verdict: 'failed', status: 500, request: 'GET https://api.shop.test/orders?api_key=abc123',
      response: '{"card":"4111"}', checks: [{ label: 'Status is 200', verdict: 'failed', detail: 'got 500' }, { label: 'JSON', verdict: 'passed' }],
    };
    const issue = apiIssue({ name: 'Shop' } as ApiSuite, result);
    expect(issue.failure).toMatchObject({ origin: 'https://api.shop.test', path: '/orders', error: 'Status is 200 (got 500)' });
    expect(JSON.stringify(issue)).not.toMatch(/abc123|4111/);
  });
});

import { describe, expect, it } from 'vitest';
import { checkResponse, createAssertionRegistry, type AssertionResponse } from './index.ts';

const TOKEN = 'tok-SECRET-123456';
const response = (over: Partial<AssertionResponse> = {}): AssertionResponse => ({
  status: 200,
  headers: [['content-type', 'application/json'], ['set-cookie', 'sid=cookie-SECRET-9999; Path=/']],
  body: JSON.stringify({ access_token: TOKEN, id: 7, echo: `Bearer ${TOKEN}`, name: 'Ada' }),
  truncated: false,
  elapsedMs: 80,
  ...over,
});

describe('checkResponse', () => {
  it('canary: an extracted token appears nowhere in the report except variables and secretValues', () => {
    const report = checkResponse({
      extractions: [{ name: 'token', from: 'jsonPath', expr: '$.access_token' }, { name: 'x', from: 'jsonPath', expr: '$.id' }],
      assertions: [
        { type: 'jsonPath', path: '$.access_token', op: 'eq', value: 'nope' },
        { type: 'jsonPath', path: '$.access_token', op: 'exists' },
        { type: 'jsonPath', path: '$.echo', op: 'eq', value: 'different' },
        { type: 'header', name: 'set-cookie', op: 'exists' },
      ],
      response: response(),
    });
    expect(report.variables).toEqual({ token: TOKEN, x: '7' });
    expect(report.secretValues).toEqual([TOKEN]);
    const { variables: _v, secretValues: _s, ...rest } = report;
    const text = JSON.stringify(rest);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('cookie-SECRET-9999');
    expect(report.results[0]!.actual).toBe('[redacted]');
    expect(report.results[2]!.actual).not.toContain(TOKEN);
    // A non-secret extraction keeps its value for display.
    expect(report.extractions.find((e) => e.name === 'x')?.value).toBe('7');
    expect(report.extractions.find((e) => e.name === 'token')).not.toHaveProperty('value');
  });

  it('fills {{name}} in what a check compares with, and a missing variable is not checked', () => {
    const report = checkResponse({
      assertions: [
        { type: 'jsonPath', path: '$.name', op: 'eq', value: '{{who}}' },
        { type: 'bodyContains', text: '{{missing}}', caseSensitive: true },
      ],
      response: response(),
      resolve: (name) => (name === 'who' ? 'Ada' : undefined),
    });
    expect(report.results.map((r) => r.verdict)).toEqual(['passed', 'not_checked']);
    expect(report.results[1]!.reason).toBe('The variable missing is not set.');
    expect(report.summary.verdict).toBe('needs_attention');
  });

  it('keeps the original check in each result, not the filled-in one', () => {
    const report = checkResponse({ assertions: [{ type: 'jsonPath', path: '$.name', op: 'eq', value: '{{who}}' }], response: response(), resolve: () => 'Ada' });
    expect(report.results[0]!.spec).toMatchObject({ value: '{{who}}' });
  });

  it('with no checks the summary says total 0 and a registered type still works', () => {
    expect(checkResponse({ response: response() }).summary).toMatchObject({ total: 0, verdict: 'passed' });
    const registry = createAssertionRegistry();
    registry.register({ type: 'always', parse: (s) => ({ ok: true, spec: s }), evaluate: () => ({ verdict: 'passed' }) });
    expect(checkResponse({ assertions: [{ type: 'always' }], response: response(), registry }).summary.passed).toBe(1);
  });

  it('a truncated body does not pass: checks and extractions say not checked', () => {
    const report = checkResponse({
      assertions: [{ type: 'jsonPath', path: '$.id', op: 'exists' }],
      extractions: [{ name: 'id', from: 'jsonPath', expr: '$.id' }],
      response: response({ truncated: true }),
    });
    expect(report.summary.verdict).toBe('needs_attention');
    expect(report.extractions[0]!.status).toBe('not_checked');
    expect(report.variables).toEqual({});
  });
});

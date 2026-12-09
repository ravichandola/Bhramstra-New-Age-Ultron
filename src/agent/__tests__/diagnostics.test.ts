import { describe, expect, it } from 'vitest';
import { startDiagnostics } from '../diagnostics';
import { stepPrompt } from '../playbook';
import type { CdpTransport } from '../../scan/cdp/transport';

function fakeTransport() {
  const handlers = new Map<string, Set<(p: unknown) => void>>();
  const sent: string[] = [];
  const transport: CdpTransport = {
    runtime: 'chrome-debugger',
    send: (async (method: string) => { sent.push(method); return {}; }) as CdpTransport['send'],
    on: (e, h) => { (handlers.get(e) ?? handlers.set(e, new Set()).get(e)!).add(h); },
    off: (e, h) => { handlers.get(e)?.delete(h); },
  };
  const emit = (event: string, params: unknown) => handlers.get(event)?.forEach((h) => h(params));
  return { transport, emit, sent, handlers };
}
const PAGE = 'https://app.test/login?token=abc';

describe('browser diagnostics', () => {
  it('turns on the CDP domains it reads', async () => {
    const { transport, sent } = fakeTransport();
    await startDiagnostics(transport, { pageUrl: PAGE });
    expect(sent).toEqual(expect.arrayContaining(['Network.enable', 'Audits.enable', 'Runtime.enable', 'Log.enable']));
  });

  it('collects console errors, exceptions and failed requests, grouping repeats', async () => {
    const { transport, emit } = fakeTransport();
    const d = await startDiagnostics(transport, { pageUrl: PAGE });
    emit('Runtime.consoleAPICalled', { type: 'error', args: [{ type: 'string', value: 'Cannot load profile' }] });
    emit('Runtime.consoleAPICalled', { type: 'error', args: [{ type: 'string', value: 'Cannot load profile' }] });
    emit('Runtime.consoleAPICalled', { type: 'log', args: [{ type: 'string', value: 'hello' }] });
    emit('Runtime.exceptionThrown', { exceptionDetails: { exception: { className: 'TypeError' }, url: 'https://app.test/app.js', lineNumber: 4, columnNumber: 2 } });
    emit('Network.requestWillBeSent', { requestId: '1', request: { url: 'https://app.test/api/user?id=9', method: 'GET' } });
    emit('Network.responseReceived', { requestId: '1', type: 'XHR', response: { url: 'https://app.test/api/user?id=9', status: 500, mimeType: 'application/json', headers: {} } });
    emit('Network.requestWillBeSent', { requestId: '2', request: { url: 'https://cdn.test/x.js', method: 'GET' } });
    emit('Network.loadingFailed', { requestId: '2', errorText: 'net::ERR_CONNECTION_REFUSED' });
    emit('Network.requestWillBeSent', { requestId: '3', request: { url: 'https://app.test/old', method: 'GET' } });
    emit('Network.loadingFailed', { requestId: '3', errorText: 'net::ERR_ABORTED', canceled: true });

    const r = d.report();
    expect(r.available).toBe(true);
    expect(r.console).toEqual([{ level: 'error', text: 'Cannot load profile', count: 2 }]);
    expect(r.exceptions[0]).toMatchObject({ errorClass: 'TypeError', count: 1 });
    expect(r.requestProblems.map((p) => p.reason).sort()).toEqual(['HTTP 500', 'net::ERR_CONNECTION_REFUSED']);
    expect(r.requestProblems.find((p) => p.reason === 'HTTP 500')?.url).not.toContain('id=9'); // query stripped
    expect(r.totals).toMatchObject({ requests: 3, failedRequests: 2 });
  });

  it('never keeps a typed secret, even inside a console message', async () => {
    const { transport, emit } = fakeTransport();
    const d = await startDiagnostics(transport, { pageUrl: PAGE, secrets: ['hunter22', 'me@x.com', undefined] });
    emit('Runtime.consoleAPICalled', { type: 'error', args: [{ type: 'string', value: 'login failed for me@x.com with hunter22' }] });
    const text = JSON.stringify(d.report());
    expect(text).not.toContain('hunter22');
    expect(text).not.toContain('me@x.com');
    expect(text).toContain('[secret]');
  });

  it('hands out each new problem once, as short lines for the model', async () => {
    const { transport, emit } = fakeTransport();
    const d = await startDiagnostics(transport, { pageUrl: PAGE });
    emit('Runtime.consoleAPICalled', { type: 'warning', args: [{ type: 'string', value: 'Deprecated thing' }] });
    expect(d.signals()).toEqual(['console warning: "Deprecated thing"']);
    expect(d.signals()).toEqual([]);
    emit('Runtime.consoleAPICalled', { type: 'warning', args: [{ type: 'string', value: 'Deprecated thing' }] });
    expect(d.signals()).toEqual([]); // a repeat is not news
  });

  it('flags Chrome issues from the Audits domain', async () => {
    const { transport, emit } = fakeTransport();
    const d = await startDiagnostics(transport, { pageUrl: PAGE });
    emit('Audits.issueAdded', { issue: { code: 'MixedContentIssue', details: { mixedContentIssueDetails: { resourceType: 'Script', insecureURL: 'http://x.test/a.js' } } } });
    expect(d.report().findings.some((f) => f.ruleId === 'browser-audit-issue')).toBe(true);
  });

  it('stops listening when told to', async () => {
    const { transport, handlers } = fakeTransport();
    const d = await startDiagnostics(transport, { pageUrl: PAGE });
    d.stop();
    expect([...handlers.values()].every((set) => set.size === 0)).toBe(true);
  });
});

describe('browser signals in the step prompt', () => {
  const obs = { url: 'https://app.test/', title: 'T', elements: [], headings: [], messages: [], textExcerpt: '', content: [], truncated: false };
  it('appear only when there is something new', () => {
    const base = { observation: obs, recent: [], bugTitles: [], skipped: [], stepsLeft: 3 };
    expect(stepPrompt({ ...base, browserSignals: ['request problem: GET /api -> HTTP 500'] })).toContain('BROWSER REPORTED');
    expect(stepPrompt({ ...base, browserSignals: [] })).not.toContain('BROWSER REPORTED');
  });
});

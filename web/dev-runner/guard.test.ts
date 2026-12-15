// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { checkApiRequest, checkReportRequest, fetchSiteAllowed, hostOptionIsLocal, isLocalHost, originAllowed, tokenMatches, TOKEN_HEADER } from './guard';

const PORT = 5174;
const TOKEN = 'a'.repeat(43);
const ok = { host: '127.0.0.1:5174', [TOKEN_HEADER]: TOKEN, 'sec-fetch-site': 'same-origin', origin: 'http://127.0.0.1:5174' };

describe('isLocalHost', () => {
  it.each(['localhost:5174', '127.0.0.1:5174', '[::1]:5174'])('accepts %s', (h) => expect(isLocalHost(h, PORT)).toBe(true));
  it.each([undefined, '', 'localhost', 'localhost:5175', 'evil.test:5174', '127.0.0.1.evil.test:5174', '0.0.0.0:5174', 'LOCALHOST:5174x'])(
    'refuses %s', (h) => expect(isLocalHost(h, PORT)).toBe(false),
  );
});

it('hostOptionIsLocal is false when the dev server listens on the network', () => {
  expect([undefined, false, 'localhost', '127.0.0.1', '::1'].every(hostOptionIsLocal)).toBe(true);
  expect([true, '0.0.0.0', '192.168.1.5', '::'].some(hostOptionIsLocal)).toBe(false);
});

it('originAllowed accepts no Origin or the dev server itself', () => {
  expect(originAllowed(undefined, 'localhost:5174')).toBe(true);
  expect(originAllowed('http://localhost:5174', 'localhost:5174')).toBe(true);
  expect(originAllowed('http://localhost:3000', 'localhost:5174')).toBe(false);
  expect(originAllowed('null', 'localhost:5174')).toBe(false);
});

it('fetchSiteAllowed refuses cross-site and same-site', () => {
  expect([undefined, 'same-origin', 'none'].every(fetchSiteAllowed)).toBe(true);
  expect(['cross-site', 'same-site'].some(fetchSiteAllowed)).toBe(false);
});

it('tokenMatches needs the exact token', () => {
  expect(tokenMatches(TOKEN, TOKEN)).toBe(true);
  expect(tokenMatches(undefined, TOKEN)).toBe(false);
  expect(tokenMatches('', TOKEN)).toBe(false);
  expect(tokenMatches(`${TOKEN}b`, TOKEN)).toBe(false);
  expect(tokenMatches('b'.repeat(43), TOKEN)).toBe(false);
  expect(tokenMatches('', '')).toBe(false);
});

describe('checkApiRequest', () => {
  it('lets a same-origin request with the token through', () => {
    expect(checkApiRequest('GET', ok, PORT, TOKEN)).toBeNull();
    expect(checkApiRequest('POST', { ...ok, 'content-type': 'application/json; charset=utf-8' }, PORT, TOKEN)).toBeNull();
  });

  it.each([
    ['a rebinding host', { ...ok, host: 'evil.test:5174' }, 403],
    ['another origin', { ...ok, origin: 'http://localhost:3000' }, 403],
    ['a cross-site fetch', { ...ok, 'sec-fetch-site': 'cross-site' }, 403],
    ['another localhost port', { ...ok, 'sec-fetch-site': 'same-site' }, 403],
    ['no token', { ...ok, [TOKEN_HEADER]: undefined }, 403],
    ['an old token', { ...ok, [TOKEN_HEADER]: 'b'.repeat(43) }, 403],
  ])('refuses %s', (_name, headers, status) => {
    expect(checkApiRequest('GET', headers, PORT, TOKEN)?.status).toBe(status);
  });

  it('tells a page with an old token to reload', () => {
    expect(checkApiRequest('GET', { ...ok, [TOKEN_HEADER]: 'x' }, PORT, TOKEN)?.error).toBe('The dev server restarted. Reload this page.');
  });

  it('refuses a POST that is not JSON (a form another site could send)', () => {
    expect(checkApiRequest('POST', ok, PORT, TOKEN)?.status).toBe(415);
    expect(checkApiRequest('POST', { ...ok, 'content-type': 'text/plain' }, PORT, TOKEN)?.status).toBe(415);
  });

  it('reads the first value of a repeated header', () => {
    expect(checkApiRequest('GET', { ...ok, host: ['127.0.0.1:5174', 'evil.test'] }, PORT, TOKEN)).toBeNull();
  });
});

describe('checkReportRequest', () => {
  it('needs no token, but a local host and no other site', () => {
    expect(checkReportRequest('GET', { host: 'localhost:5174', 'sec-fetch-site': 'none' }, PORT)).toBeNull();
    expect(checkReportRequest('HEAD', { host: 'localhost:5174' }, PORT)).toBeNull();
    expect(checkReportRequest('GET', { host: 'evil.test:5174' }, PORT)?.status).toBe(403);
    expect(checkReportRequest('GET', { host: 'localhost:5174', 'sec-fetch-site': 'cross-site' }, PORT)?.status).toBe(403);
  });

  it('is read only', () => {
    expect(checkReportRequest('POST', { host: 'localhost:5174' }, PORT)?.status).toBe(405);
  });
});

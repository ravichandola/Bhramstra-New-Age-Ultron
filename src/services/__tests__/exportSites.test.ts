import { describe, expect, it } from 'vitest';
import { buildPlaywrightSpec, commentText, isProviderPage, safeOrigin, siteOriginOf, typesOwnPassword, typesSitePassword } from '../exportService';

const session: any = { id: 's', origin: 'https://app.test', targetLabel: 'T', entryRoute: '/' };
const SITE = 'https://en.wikipedia.org';

let n = 0;
const act = (over: Record<string, unknown> = {}): any => {
  n += 1;
  return { id: `a${n}`, sessionId: 's', step: n, kind: 'click', label: `Click ${n}`, timestamp: n * 10_000, selector: '#x', durationMs: 0, result: 'Clicked', ...over };
};
const nav = (route: string, over: Record<string, unknown> = {}) => act({ kind: 'navigation', label: `Navigate to ${route}`, result: `Route changed → ${route}`, ...over });
const onSite = (over: Record<string, unknown> = {}) => ({ pageOrigin: SITE, pageFlow: 'site', ...over });

describe('steps recorded on another site', () => {
  it('opens an uncaused navigation on the site, not on the app', () => {
    const spec = buildPlaywrightSpec(session, [nav('/wiki/Talk:Main_Page', onSite())], []);
    expect(spec).toContain('await page.goto("https://en.wikipedia.org" + `/wiki/Talk:Main_Page`);');
    expect(spec).not.toContain('${BASE_URL}/wiki/Talk:Main_Page');
  });

  it('waits for the site origin when a click on the app led there', () => {
    const spec = buildPlaywrightSpec(session, [act({ timestamp: 1000 }), nav('/wiki/Talk', onSite({ timestamp: 2000 }))], []);
    expect(spec).toContain('page.waitForURL((url) => url.origin === "https://en.wikipedia.org" && url.pathname + url.search === "/wiki/Talk")');
  });

  it('checks the path only while the steps stay on one site', () => {
    const spec = buildPlaywrightSpec(session, [act(onSite({ timestamp: 1000 })), nav('/wiki/Talk', onSite({ timestamp: 2000 }))], []);
    expect(spec).toContain('page.waitForURL((url) => url.pathname + url.search === "/wiki/Talk")');
  });

  it('checks the app origin when a click on the site led back to the app', () => {
    const spec = buildPlaywrightSpec(session, [act(onSite({ timestamp: 1000 })), nav('/home', { timestamp: 2000 })], []);
    expect(spec).toContain('page.waitForURL((url) => url.origin === new URL(BASE_URL).origin && url.pathname + url.search === "/home")');
  });

  it('opens the app by its own address when it is not caused by a step on the site', () => {
    const spec = buildPlaywrightSpec(session, [act(onSite({ timestamp: 1000 })), nav('/home', { timestamp: 900_000 })], []);
    expect(spec).toContain('await page.goto(`${BASE_URL}/home`);');
  });

  it('does not wait the 60 s a provider takes when the step before was on a site', () => {
    const spec = buildPlaywrightSpec(session, [act(onSite({ timestamp: 1000 })), nav('/home', { timestamp: 2000 })], []);
    expect(spec).not.toContain('timeout: 60000');
  });

  it('still waits 60 s after a sign-in provider page', () => {
    const provider = { pageOrigin: 'https://accounts.google.com', pageFlow: 'sign-in' };
    const spec = buildPlaywrightSpec(session, [act({ ...provider, timestamp: 1000 }), nav('/home', { timestamp: 2000 })], []);
    expect(spec).toContain('timeout: 60000');
  });

  it('writes a warning and no goto for an address that is not a web origin', () => {
    const spec = buildPlaywrightSpec(session, [nav('/x', { pageOrigin: 'javascript:alert(1)', pageFlow: 'site' })], []);
    expect(spec).toContain('// WARNING: This step ran on another site');
    expect(spec).not.toContain('goto("javascript');
  });

  it('keeps a recording on one origin as it was', () => {
    const spec = buildPlaywrightSpec(session, [act({ timestamp: 1000 }), nav('/a', { timestamp: 2000 }), nav('/b', { timestamp: 900_000 })], []);
    expect(spec).toContain('page.waitForURL((url) => url.pathname + url.search === "/a")');
    expect(spec).toContain('await page.goto(`${BASE_URL}/b`);');
    expect(spec).not.toContain('url.origin');
  });
});

describe('redirect hops', () => {
  it('turns a site navigation followed within 3 s by another into a comment', () => {
    const spec = buildPlaywrightSpec(session, [act({ timestamp: 1000 }), nav('/hop', onSite({ timestamp: 2000 })), nav('/wiki/Talk', onSite({ timestamp: 3000 }))], []);
    expect(spec).toContain('// Redirect: /hop');
    expect(spec).not.toContain('"/hop"');
    expect(spec).toContain('/wiki/Talk');
  });

  it('collapses a hop that crosses origins', () => {
    const spec = buildPlaywrightSpec(session, [nav('/out', { timestamp: 1000 }), nav('/wiki/Talk', onSite({ timestamp: 2000 }))], []);
    expect(spec).toContain('// Redirect: /out');
    expect(spec).not.toContain('${BASE_URL}/out');
  });

  it('keeps both navigations when the second is 3 s or more later, or a user step sits between', () => {
    const late = buildPlaywrightSpec(session, [nav('/hop', onSite({ timestamp: 1000 })), nav('/wiki/Talk', onSite({ timestamp: 4000 }))], []);
    expect(late).not.toContain('// Redirect');
    const between = buildPlaywrightSpec(session, [nav('/hop', onSite({ timestamp: 1000 })), act(onSite({ timestamp: 1500 })), nav('/wiki/Talk', onSite({ timestamp: 2000 }))], []);
    expect(between).not.toContain('// Redirect');
  });

  it('leaves two close navigations on one origin as they were', () => {
    const spec = buildPlaywrightSpec(session, [nav('/a', { timestamp: 1000 }), nav('/b', { timestamp: 2000 })], []);
    expect(spec).not.toContain('// Redirect');
    expect(spec).toContain('await page.goto(`${BASE_URL}/a`);');
    expect(spec).toContain('await page.goto(`${BASE_URL}/b`);');
  });
});

describe('passwords typed on another site', () => {
  const password = (over: Record<string, unknown> = {}) => act({ kind: 'input', elementType: 'password', label: 'Enter password', ...over });

  it('are not the app password and read their own input', () => {
    const spec = buildPlaywrightSpec(session, [password(onSite())], [], { regression: true });
    expect(spec).toContain('process.env.PARAM_1 ?? \'\'');
    expect(spec).not.toContain('BH_STEP_PASS');
  });

  it('switch the trace off but keep the saved login', () => {
    const spec = buildPlaywrightSpec(session, [password(onSite())], [], { regression: true });
    expect(spec).toContain("test.use({ trace: 'off' });");
    expect(spec).not.toContain('storageState: { cookies: []');
  });

  it('are told apart from the app password', () => {
    expect(typesSitePassword([password(onSite())])).toBe(true);
    expect(typesOwnPassword([password(onSite())])).toBe(false);
    expect(typesSitePassword([password()])).toBe(false);
  });
});

describe('a value from a shared recording cannot leave its comment', () => {
  // U+2028 and U+2029 end a line in JavaScript, so a `//` comment stops there and what follows runs as code.
  const evil = (tail: string) => `https://x\u2028globalThis.pwned = 1;${tail}`;

  it('for an address that is not a web origin', () => {
    const spec = buildPlaywrightSpec(session, [nav('/x', { pageOrigin: evil('//'), pageFlow: 'site' })], []);
    expect(spec).toContain('// WARNING: This step ran on another site');
    expect(spec).not.toMatch(/[\u2028\u2029]/);
    expect(spec).not.toMatch(/^\s*globalThis\.pwned/m);
  });

  it('for the label of a redirect hop that has no route', () => {
    const hop = act({ kind: 'navigation', label: 'Go\u2029globalThis.pwned = 1;', result: 'Moved', timestamp: 1000, ...onSite() });
    const spec = buildPlaywrightSpec(session, [hop, nav('/b', { timestamp: 1500 })], []);
    expect(spec).toContain('// Redirect:');
    // The step's title is a string literal, where these characters are harmless; a comment must not hold one.
    const comments = spec.split('\n').filter((line) => /^\s*\/\//.test(line));
    expect(comments.some((line) => line.includes('Redirect:'))).toBe(true);
    expect(comments.every((line) => !/[\u2028\u2029]/.test(line))).toBe(true);
  });

  it('commentText joins lines and removes a comment end', () => {
    expect(commentText('a\u2028b\nc */ d')).toBe('a b c d');
  });
});

describe('the page after a collapsed redirect is caused by the click before it', () => {
  it('waits for the live redirect instead of replaying a one-time address', () => {
    const click = act({ timestamp: 1000 });
    const hop = nav('/go', { timestamp: 1400 });
    const landing = nav('/landing?ticket=abc', { timestamp: 1900, ...onSite() });
    const spec = buildPlaywrightSpec(session, [click, hop, landing], []);
    expect(spec).toContain('// Redirect: /go');
    expect(spec).toContain('page.waitForURL((url) => url.origin === "https://en.wikipedia.org"');
    expect(spec).not.toContain('goto("https://en.wikipedia.org" + `/landing?ticket=abc`)');
  });
});

describe('helpers', () => {
  it('isProviderPage is true for providers and for old recordings without a flow, false for sites and the app', () => {
    expect(isProviderPage({ pageOrigin: 'https://id.test', pageFlow: 'sign-in' })).toBe(true);
    expect(isProviderPage({ pageOrigin: 'https://id.test' })).toBe(true);
    expect(isProviderPage({ pageOrigin: SITE, pageFlow: 'site' })).toBe(false);
    expect(isProviderPage({})).toBe(false);
    expect(isProviderPage(undefined)).toBe(false);
  });

  it('siteOriginOf returns the origin only for sites', () => {
    expect(siteOriginOf({ pageOrigin: SITE, pageFlow: 'site' })).toBe(SITE);
    expect(siteOriginOf({ pageOrigin: SITE, pageFlow: 'payment' })).toBeUndefined();
    expect(siteOriginOf(undefined)).toBeUndefined();
  });

  it('safeOrigin accepts exactly an http(s) origin', () => {
    expect(safeOrigin('https://a.test')).toBe('https://a.test');
    expect(safeOrigin('http://localhost:3000')).toBe('http://localhost:3000');
    for (const bad of ['https://a.test/path', 'javascript:alert(1)', 'a.test', '', undefined, 'https://a.test`${x}']) expect(safeOrigin(bad)).toBeNull();
  });
});

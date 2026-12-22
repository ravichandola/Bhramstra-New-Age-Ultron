import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { buildPlaywrightSpec, isConsentStep } from '../exportService';

const session: any = { id: 's', origin: 'x.test', targetLabel: 'T', entryRoute: '/' };
const plan = (value: string): any => ({
  version: 1, selector: '', selectedId: 'c0', frames: [], documentId: 'd',
  candidates: [{ id: 'c0', steps: [{ kind: 'testId', value }], matchCount: 1, fragile: false, reason: '' }],
});
const act = (step: number, t: number, over: any): any => ({
  id: `a${step}`, sessionId: 's', step, kind: 'click', label: `Click on "b${step}" button`, timestamp: t,
  selector: `#b${step}`, durationMs: 0, result: 'Clicked', locator: plan(`b${step}`), ...over,
});
const nav = (step: number, t: number, route: string): any => ({
  id: `n${step}`, sessionId: 's', step, kind: 'navigation', label: `Navigate to ${route}`, timestamp: t,
  selector: 'window.location.pathname', durationMs: 0, result: `Route changed → ${route}`,
});

describe('interaction export', () => {
  it('waits for navigation caused by a click, but reloads for a typed URL', () => {
    const out = buildPlaywrightSpec(session, [act(1, 1000, {}), nav(2, 1500, '/cart?id=1'), nav(3, 60000, '/admin')], []);
    expect(out).toContain('await page.waitForURL((url) => url.pathname + url.search === "/cart?id=1");');
    expect(out).toContain('await page.goto(`${BASE_URL}/admin`);');
    expect(out).not.toContain('goto(`${BASE_URL}/cart');
  });

  it('exports Back, Forward and Reload as the browser actions, even a few seconds after a click', () => {
    const named = (step: number, t: number, label: string, route: string): any => ({ ...nav(step, t, route), label });
    const out = buildPlaywrightSpec(session, [
      act(1, 1000, {}), nav(2, 1500, '/b'), act(3, 2000, {}),
      named(4, 4000, 'Back → /b', '/b'), named(5, 60000, 'Forward → /c', '/c'), named(6, 120000, 'Reload', '/c'),
    ], []);
    expect(out).toContain('await page.goBack();');
    expect(out).toContain('await page.waitForURL((url) => url.pathname + url.search === "/b");');
    expect(out).toContain('await page.goForward();');
    expect(out).toContain('await page.reload();');
    expect(out).not.toContain('goto(`${BASE_URL}/c');
  });

  it('waits for the URL when Back or Reload follows a click within a second (a button on the page)', () => {
    const named = (step: number, t: number, label: string, route: string): any => ({ ...nav(step, t, route), label });
    const out = buildPlaywrightSpec(session, [act(1, 1000, {}), nav(2, 1200, '/b'), act(3, 3000, {}), named(4, 3400, 'Back → /b', '/b'), act(5, 9000, {}), named(6, 9300, 'Reload', '/b')], []);
    expect(out).not.toContain('goBack');
    expect(out).not.toContain('page.reload()');
    expect(out).toContain('await page.waitForURL(');
  });

  it('answers a browser sign-in dialog from the environment, never from stored values', () => {
    const step: any = { ...nav(1, 1000, '/'), label: 'Sign in with browser dialog', result: 'The browser asked http://x.test for a username and password.' };
    const out = buildPlaywrightSpec(session, [step, nav(2, 2000, '/home')], []);
    expect(out).toContain('httpCredentials');
    expect(out).toContain('process.env.BASIC_AUTH_PASS');
    expect(out).toContain('origin: new URL(BASE_URL).origin');
    expect(out).not.toMatch(/\.click\(\)/);
    expect(buildPlaywrightSpec(session, [nav(1, 1000, '/home')], [])).not.toContain('httpCredentials');
  });

  it('collapses click+click(detail 2) into one dblclick and supports right-click', () => {
    const out = buildPlaywrightSpec(session, [
      act(1, 1000, { selector: '#r' }),
      act(2, 1100, { selector: '#r', label: 'Double-click on "row" element', result: 'Double-clicked element "row"' }),
      act(3, 3000, { label: 'Right-click on "row" element', result: 'Right-clicked element "row"' }),
    ], []);
    expect(out.match(/dblclick\(\)/g)).toHaveLength(1);
    expect(out).not.toContain('.click();');
    expect(out).toContain("click({ button: 'right' })");
  });

  it('exports file uploads as a runtime input, never a hard-coded path', () => {
    const out = buildPlaywrightSpec(session, [
      act(1, 1000, { kind: 'input', elementType: 'file', inputValue: 'invoice.pdf', label: 'Upload "invoice.pdf" to "Invoice" file input' }),
    ], []);
    expect(out).toContain('setInputFiles(await uploadFiles(page.getByTestId("b1"), "UPLOAD_1", ["invoice.pdf"]))');
    expect(out).toContain('//   UPLOAD_1: path(s) of the file(s) to upload, comma-separated; without it a stand-in file with the recorded name is uploaded (recorded: invoice.pdf)');
  });

  it('adds the upload helper only to a spec that uploads', () => {
    expect(buildPlaywrightSpec(session, [act(1, 1000, {})], [])).not.toContain('const uploadFiles');
  });

  describe('the upload helper in the spec', () => {
    const spec = buildPlaywrightSpec(session, [act(1, 1000, { kind: 'input', elementType: 'file', inputValue: 'a.txt' })], []);
    const from = spec.indexOf('const STAND_INS');
    const source = ts.transpileModule(spec.slice(from, spec.indexOf('\n};\n', from) + 3), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
    type File = { name: string; mimeType: string; buffer: Buffer };
    const run = async (env: Record<string, string>, recorded: string[], multiple = true) => {
      const annotations: { type: string; description: string }[] = [];
      const test = { info: () => ({ annotations }) };
      const target = { evaluate: async () => multiple };
      // The generated helper, run as the spec runs it.
      const uploadFiles = new Function('process', 'test', 'Buffer', `${source}; return uploadFiles;`)({ env }, test, Buffer);
      const files = (await uploadFiles(target, 'UPLOAD_1', recorded)) as string[] | File[];
      return { files, annotations };
    };

    it('uses the paths given in the runtime input', async () => {
      expect((await run({ UPLOAD_1: '/tmp/a.txt, /tmp/b.pdf' }, ['a.txt'])).files).toEqual(['/tmp/a.txt', '/tmp/b.pdf']);
    });

    it('uploads a stand-in with each recorded name when no path is given, and notes it on the test', async () => {
      const { files, annotations } = await run({}, ['photo.PNG', 'invoice.pdf', 'rows.csv', 'notes']);
      const out = files as File[];
      expect(out.map((f) => [f.name, f.mimeType])).toEqual([['photo.PNG', 'image/png'], ['invoice.pdf', 'application/pdf'], ['rows.csv', 'text/csv'], ['notes', 'text/plain']]);
      expect(out.every((f) => f.buffer.length > 0)).toBe(true);
      expect(annotations).toEqual([{ type: 'upload', description: 'Stand-in file with the recorded name: photo.PNG, invoice.pdf, rows.csv, notes' }]);
    });

    it('sends real image and PDF bytes, so a check of the file type passes', async () => {
      const out = (await run({}, ['a.png', 'b.jpg', 'c.jpeg', 'd.gif', 'e.webp', 'f.pdf'])).files as File[];
      expect(out.map((f) => f.mimeType)).toEqual(['image/png', 'image/jpeg', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf']);
      const head = (f: File, n: number) => f.buffer.subarray(0, n).toString('latin1');
      expect(head(out[0]!, 4)).toBe('\x89PNG');
      expect(out[1]!.buffer.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      expect(head(out[3]!, 6)).toBe('GIF89a');
      expect(out[4]!.buffer.subarray(8, 12).toString()).toBe('WEBP');
      const pdf = out[5]!.buffer.toString('latin1');
      expect(pdf.startsWith('%PDF-1.4')).toBe(true);
      expect(pdf).toContain('/Count 1');
      expect(pdf).toMatch(/startxref\n\d+\n%%EOF\n$/);
    });

    it('keeps a recorded name with a comma as one file when the input takes one file', async () => {
      const { files, annotations } = await run({}, ['Smith', 'John - CV.pdf'], false);
      expect((files as File[]).map((f) => f.name)).toEqual(['Smith, John - CV.pdf']);
      expect(annotations[0]!.description).toBe('Stand-in file with the recorded name: Smith, John - CV.pdf');
    });

    it('fails, naming the input to set, when no name was recorded either', async () => {
      await expect(run({}, [])).rejects.toThrow('set UPLOAD_1 to its path');
    });
  });

  it('follows a click that opens a new tab', () => {
    const out = buildPlaywrightSpec(session, [act(1, 1000, { result: 'Clicked link "Docs" (opens in new tab)' }), act(2, 2000, {})], []);
    expect(out).toContain("page.context().waitForEvent('page')");
    expect(out).toContain('page = popup;');
  });

  it('documents auth and runtime inputs in the header', () => {
    const out = buildPlaywrightSpec(session, [act(1, 1000, { kind: 'input', label: 'Type in "Email" field', locator: plan('email') })], []);
    expect(out).toContain('test.use({ storageState: process.env.AUTH_STATE_PATH })');
    expect(out).toContain('//   PARAM_1: value for "Type in "Email" field"');
  });

  it('switches back to the original tab when a step was recorded there (real recorded flow)', () => {
    const tab = (id: number) => ({ sourceTabId: id });
    const popup = { result: 'Clicked link "Docs" (opens in new tab)' };
    const out = buildPlaywrightSpec(session, [
      act(1, 1000, tab(10)),
      act(2, 2000, { ...tab(10), ...popup }),
      nav(3, 2100, '/popup.html'),
      act(4, 3000, tab(20)),
      act(5, 4000, { ...tab(10), ...popup }),
      nav(6, 4100, '/popup.html'),
      act(7, 5000, tab(30)),
      act(8, 6000, tab(10)),
    ], []);
    const stepStart = (n: number) => out.indexOf(`test.step("Step ${n}:`);
    const section = (n: number) => out.slice(stepStart(n), stepStart(n + 1) === -1 ? undefined : stepStart(n + 1));
    expect(out).toContain('const pages = [page];');
    expect(section(4)).not.toContain('page = pageOrOpen(');
    expect(section(5)).toContain('page = pageOrOpen(0);');
    expect(section(7)).not.toContain('page = pageOrOpen(');
    expect(section(8)).toContain('page = pageOrOpen(0);');
    expect(section(5)).toContain('pages.push(popup)');
  });

  it('follows a tab opened by script (window.open) and returns to the opener', () => {
    const out = buildPlaywrightSpec(session, [
      act(1, 1000, { sourceTabId: 10 }),
      act(2, 2000, { sourceTabId: 44 }),
      act(3, 3000, { sourceTabId: 44 }),
      act(4, 4000, { sourceTabId: 10 }),
    ], []);
    const stepStart = (n: number) => out.indexOf(`test.step("Step ${n}:`);
    const section = (n: number) => out.slice(stepStart(n), stepStart(n + 1) === -1 ? undefined : stepStart(n + 1));
    expect(out).toContain('const nextPage = async () =>');
    expect(section(2)).toContain('page = await nextPage();');
    expect(section(3)).not.toContain('nextPage');
    expect(section(4)).toContain('page = pageOrOpen(0);');
  });

  it('adds no tab switching for single-tab recordings', () => {
    const out = buildPlaywrightSpec(session, [act(1, 1000, { sourceTabId: 10 }), act(2, 2000, { sourceTabId: 10 })], []);
    expect(out).not.toContain('pages');
  });

  it('uses http for local dev hosts and the recorded origin when available', () => {
    const base = (over: any) => buildPlaywrightSpec({ ...session, ...over }, [act(1, 1000, {})], []);
    expect(base({ origin: '127.0.0.1:8099' })).toContain('"http://127.0.0.1:8099"');
    expect(base({ origin: 'localhost:3000' })).toContain('"http://localhost:3000"');
    expect(base({ origin: '192.168.1.20:8080' })).toContain('"http://192.168.1.20:8080"');
    expect(base({ origin: 'shop.example.com' })).toContain('"https://shop.example.com"');
    expect(base({ origin: 'shop.example.com', baseUrl: 'http://shop.example.com:81' })).toContain('"http://shop.example.com:81"');
  });

  it('accepts several files for one upload via comma-separated paths', () => {
    const out = buildPlaywrightSpec(session, [
      act(1, 1000, { kind: 'input', elementType: 'file', inputValue: 'a.txt, b.pdf', label: 'Upload "a.txt, b.pdf"' }),
    ], []);
    expect(out).toContain('"UPLOAD_1", ["a.txt","b.pdf"])');
  });
});

describe('native dialogs, downloads and permissions', () => {
  it('replays the recorded answers to confirm and prompt, and checks the dialogs appeared', () => {
    const out = buildPlaywrightSpec(session, [
      act(1, 1000, { dialogs: [{ type: 'confirm', message: 'Delete order?', accepted: false }] }),
      act(2, 2000, { dialogs: [{ type: 'prompt', message: 'Reason?', accepted: true, promptText: 'duplicate' }] }),
      act(3, 3000, { dialogs: [{ type: 'prompt', message: 'PIN?', accepted: true, promptSecret: true }] }),
    ], []);
    expect(out).toContain("import { test, expect, type Dialog } from '@playwright/test';");
    expect(out).toContain("page.on('dialog', onDialog);");
    expect(out).toContain('dialogPlan.push({ accept: false });');
    expect(out).toContain('dialogPlan.push({ accept: true, promptText: "duplicate" });');
    expect(out).toContain("dialogPlan.push({ accept: true, promptText: process.env.PROMPT_1 ?? '' });");
    expect(out).toContain('//   PROMPT_1: text to type into a prompt dialog');
    expect(out).toContain('await expect.poll(() => dialogPlan.length');
  });

  it('routes the regression safety net through the same dialog handler', () => {
    const out = buildPlaywrightSpec(session, [act(1, 1000, {})], [], { regression: true });
    expect(out).toContain("p.on('dialog', onDialog);");
    expect(out.match(/on\('dialog'/g)).toHaveLength(1);
  });

  it('adds no dialog code to a plain export without dialogs', () => {
    expect(buildPlaywrightSpec(session, [act(1, 1000, {})], [])).not.toContain('dialog');
  });

  it('waits for a download and checks it finished', () => {
    const out = buildPlaywrightSpec(session, [act(1, 1000, { result: 'Clicked link "Invoice" (starts a download)' })], []);
    expect(out).toContain("const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId(\"b1\").click()]);");
    expect(out).toContain('expect(await download.failure()');
  });

  it('grants recorded permissions up front', () => {
    const out = buildPlaywrightSpec(session, [act(1, 1000, { permissions: ['geolocation', 'clipboard-read'] })], []);
    expect(out).toContain('test.use({ permissions: ["clipboard-read","clipboard-write","geolocation"], geolocation: { latitude: GEO_LAT || 0, longitude: GEO_LNG || 0 } });');
  });
});

describe('cookie and consent banners', () => {
  it('recognizes banner clicks by vendor or cookie naming, not every Accept button', () => {
    expect(isConsentStep(act(1, 0, { label: 'Click on "Accept all" button', selector: '#onetrust-accept-btn-handler' }))).toBe(true);
    expect(isConsentStep(act(1, 0, { label: 'Click on "Accept cookies" button' }))).toBe(true);
    expect(isConsentStep(act(1, 0, { label: 'Click on "Accept invitation" button', selector: '#invite-accept' }))).toBe(false);
    expect(isConsentStep(act(1, 0, { kind: 'input', label: 'Enter "cookie" in "Search" field' }))).toBe(false);
  });

  it('registers one banner handler and makes a recorded banner click optional', () => {
    const out = buildPlaywrightSpec(session, [act(1, 1000, { label: 'Click on "Accept cookies" button' })], []);
    expect(out).toContain('await p.addLocatorHandler(');
    expect(out).toContain('await page.getByTestId("b1").click({ timeout: 3000 }).catch(() => {});');
  });
});

describe('recorded window size, language and time zone', () => {
  it('replays in the recorded browser context, each part overridable', () => {
    const out = buildPlaywrightSpec({ ...session, browserContext: { viewport: { width: 390, height: 844 }, locale: 'en-IN', timezoneId: 'Asia/Kolkata' } }, [act(1, 1000, {})], []);
    expect(out).toContain('test.use({ viewport: { width: Number(process.env.VIEWPORT_WIDTH ?? 390), height: Number(process.env.VIEWPORT_HEIGHT ?? 844) }, locale: process.env.LOCALE ?? "en-IN", timezoneId: process.env.TIMEZONE ?? "Asia/Kolkata" });');
  });

  it('drops values that are not a real size, language or zone, and old sessions without one', () => {
    const out = buildPlaywrightSpec({ ...session, browserContext: { viewport: { width: 5, height: 5 }, locale: 'en"); evil(', timezoneId: '../x' } }, [act(1, 1000, {})], []);
    expect(out).not.toContain('test.use({ viewport');
    expect(out).not.toContain('evil');
    expect(buildPlaywrightSpec(session, [act(1, 1000, {})], [])).not.toContain('VIEWPORT_WIDTH');
  });
});

describe('a login that runs out during a regression run', () => {
  it('annotates a failed run that ended on a sign-in page the recording never had', () => {
    const out = buildPlaywrightSpec(session, [act(1, 1000, {})], [], { regression: true });
    expect(out).toContain('const recordedLogin = false;');
    expect(out).toContain("if (expired) testInfo.annotations.push({ type: 'session-expired'");
  });
  it('needs the page to look like a sign-in, not only to have a password box, and ignores safety-net failures', () => {
    const out = buildPlaywrightSpec(session, [act(1, 1000, {})], [], { regression: true });
    expect(out).toContain('(await looksLikeSignIn());');
    expect(out).toContain('!recordedLogin && !safetyNetOnly');
  });
  it('does not blame the login when the recording itself signs in', () => {
    const out = buildPlaywrightSpec(session, [act(1, 1000, { kind: 'input', elementType: 'password', inputValue: '', label: 'Enter password in "Password" field' })], [], { regression: true });
    expect(out).toContain('const recordedLogin = true;');
  });
});

describe('Enter in a search box', () => {
  const enter = act(1, 1000, { label: 'Press Enter in "Search" search box' });
  it('waits for suggestions before pressing', () => {
    const out = buildPlaywrightSpec(session, [enter], []);
    expect(out).toContain('const suggestionsReady = async (field: Locator)');
    expect(out).toContain('type Locator');
    expect(out.indexOf('await suggestionsReady(page.getByTestId("b1"));')).toBeLessThan(out.indexOf('.press("Enter")'));
  });
  it('still presses the key when the field has no name', () => {
    const out = buildPlaywrightSpec(session, [act(1, 1000, { label: 'Press Enter in unnamed search box (needs review)' })], []);
    expect(out).toContain('.press("Enter")');
  });
  it('adds nothing for other keys or plain clicks', () => {
    const out = buildPlaywrightSpec(session, [act(1, 1000, { label: 'Press Tab in "Name" field' }), act(2, 2000, {})], []);
    expect(out).not.toContain('suggestionsReady');
  });
});

describe('steps that happen on some runs only', () => {
  it('treats "Not now" and "Skip" clicks as optional, and a reviewer-marked step too', async () => {
    const { isOptionalStep } = await import('../exportService');
    expect(isOptionalStep(act(1, 0, { label: 'Click on "Not now" button' }))).toBe(true);
    expect(isOptionalStep(act(1, 0, { label: 'Click on "Skip tour" link' }))).toBe(true);
    expect(isOptionalStep(act(1, 0, { label: 'Click on "Skip to content" link' }))).toBe(false);
    expect(isOptionalStep(act(1, 0, { label: 'Click on "Pay" button', optional: true }))).toBe(true);
  });

  it('waits briefly for an optional step, skips it and its check when it does not show', () => {
    const out = buildPlaywrightSpec(session, [
      act(1, 1000, { optional: true }),
      act(2, 1001, { id: 'a1-assert', kind: 'checkpoint', optional: true }),
      act(3, 2000, {}),
    ], []);
    expect(out).toContain('  let shown1 = true;');
    expect(out).toContain("    shown1 = await page.getByTestId(\"b1\").waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false);");
    expect(out).toContain('    if (!shown1) return;');
    expect(out.match(/waitFor\(/g)).toHaveLength(1);
  });
});

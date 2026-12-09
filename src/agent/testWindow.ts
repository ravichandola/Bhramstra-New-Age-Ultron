/**
 * The browser window the AI tester works in. It is a separate Chrome window opened for the run, so the tester's own
 * tabs are never driven, navigated or recorded.
 */
export interface TestWindow {
  windowId: number;
  tabId: number;
  /** The address the page actually loaded. */
  url: string;
}

/** The subset of the `chrome` API used here, so tests can pass a fake. */
export interface WindowsApi {
  windows: Pick<typeof chrome.windows, 'create' | 'remove'>;
  tabs: Pick<typeof chrome.tabs, 'get' | 'update'>;
  extension: { isAllowedIncognitoAccess(): Promise<boolean> };
}

/** Turns what the tester typed into a full http(s) address. A bare host such as `app.example.com` gets https. */
export function normalizeTargetUrl(raw: string): string {
  const text = raw.trim();
  if (!text) throw new Error('Enter the address of the web app to test.');
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error(`"${text}" is not a valid web address.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http and https addresses can be tested.');
  return url.href;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function openTestWindow(
  rawUrl: string,
  api: WindowsApi = chrome,
  opts: { timeoutMs?: number; pollMs?: number; clean?: boolean; beforeLoad?: (tabId: number) => Promise<void> } = {}
): Promise<TestWindow> {
  const url = normalizeTargetUrl(rawUrl);
  // Clean (the default) is an incognito window: no cache, cookies or logins from the tester's own profile, and
  // nothing left behind afterwards. Without access in incognito the extension would be blind there, so say so.
  const clean = opts.clean ?? true;
  if (clean && !(await api.extension.isAllowedIncognitoAccess())) {
    throw new Error(
      'A clean test needs an Incognito window. Turn on "Allow in Incognito" for Bhramastra at chrome://extensions, or switch off "Fresh browser" to use your normal profile.'
    );
  }
  // With a beforeLoad hook (the debugger), the window starts blank so the hook is in place before the first request.
  const win = await api.windows.create({ url: opts.beforeLoad ? 'about:blank' : url, type: 'normal', focused: true, incognito: clean });
  const first = win?.tabs?.[0];
  if (!win?.id || !first?.id) throw new Error('Chrome did not open the test window.');
  const windowId = win.id;
  const tabId = first.id;
  if (opts.beforeLoad) {
    await opts.beforeLoad(tabId);
    await api.tabs.update(tabId, { url });
  }

  const deadline = Date.now() + (opts.timeoutMs ?? 20_000);
  let tab = await api.tabs.get(tabId);
  // A blank tab reports "complete" before the real navigation starts, so it does not count as loaded.
  const ready = (t: chrome.tabs.Tab) => t.status === 'complete' && !(opts.beforeLoad && (!t.url || t.url.startsWith('about:')));
  while (!ready(tab) && Date.now() < deadline) {
    await wait(opts.pollMs ?? 250);
    try {
      tab = await api.tabs.get(tabId);
    } catch {
      throw new Error('The test window was closed before the page loaded.');
    }
  }
  if (!ready(tab)) {
    await closeTestWindow(windowId, api);
    throw new Error(`${url} did not finish loading in time.`);
  }
  return { windowId, tabId, url: tab.url || url };
}

/** Closes the test window. Already closed is fine. */
export async function closeTestWindow(windowId: number, api: WindowsApi = chrome): Promise<void> {
  try {
    await api.windows.remove(windowId);
  } catch {
    // The tester closed it themselves.
  }
}

import { createServer } from 'node:http';
import type { BrowserContext, Page, Request, Response } from 'playwright';
import type { TargetProfile } from '../../src/scan/profiles/index.ts';
import {
  isApprovedOrigin,
  isDeniedRoute,
  matchApprovedRoute,
} from '../../src/scan/profiles/index.ts';
import type { ThrottleProfile } from '../../src/scan/contracts.ts';
import { sanitizeScanDisplayUrl } from '../../src/scan/redact.ts';
import { createNetworkShaper, type NetworkShaper } from './networkShaper.ts';

const MAX_REDIRECTS = 6;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

type NavigationResult =
  | { kind: 'loaded'; response: Response | null }
  | { kind: 'restricted' | 'redirect_loop' | 'redirect_limit'; status: number };

type NavigationRedirect = {
  status: number;
  destination: URL | null;
};

export async function startBlockedNetworkProxy() {
  const server = createServer((_request, response) => {
    response.writeHead(403, { Connection: 'close' });
    response.end();
  });
  server.on('connect', (_request, socket) => socket.destroy());
  server.on('upgrade', (_request, socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Browser network proxy failed to start');
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}

function parseHttpUrl(value: string, base?: URL): URL | null {
  try {
    const url = new URL(value, base);
    return (url.protocol === 'http:' || url.protocol === 'https:') &&
      !url.username && !url.password
      ? url
      : null;
  } catch {
    return null;
  }
}

function withoutFragment(url: URL): string {
  return url.href.split('#', 1)[0]!;
}

export async function installCrawlNetwork(
  context: BrowserContext,
  profile: TargetProfile,
  deadlineAt: number,
  onBlockedRequest: (request: Request, reason: string) => void
) {
  const navigationRedirects = new WeakMap<Request, NavigationRedirect>();
  const activeNavigations = new WeakMap<Page, string>();
  // Set only while a slow-network load is running; responses are then held back like a slow link.
  let shaper: NetworkShaper | null = null;
  // Set only while the connection-loss check watches a page; every request then fails like a dead link.
  let offline = false;

  const restriction = (url: URL | null, document: boolean): string | undefined => {
    if (!url) return 'The URL scheme or credentials are outside scan policy';
    if (!isApprovedOrigin(url.origin, profile) && !(!document && profile.apiOrigins?.includes(url.origin))) return 'The destination origin is outside the target profile';
    if (isDeniedRoute(url.pathname, profile)) return 'The destination route is restricted by the target profile';
    if (document && !matchApprovedRoute(url.pathname, profile) &&
        !profile.authRedirectPaths.includes(url.pathname)) {
      return 'The document route is outside the target profile';
    }
  };

  await context.routeWebSocket('**/*', async (socket) => {
    await socket.close({ code: 1008, reason: 'WebSocket disabled during Deep scan' });
  });

  await context.route('**/*', async (route) => {
    if (offline) {
      await route.abort('internetdisconnected');
      return;
    }
    const request = route.request();
    const method = request.method();
    const document = request.isNavigationRequest();
    let url = parseHttpUrl(request.url());
    const block = async (reason: string) => {
      onBlockedRequest(request, reason);
      await route.abort('blockedbyclient');
    };
    const requestRestriction = restriction(url, document);
    if (!url || requestRestriction || (method !== 'GET' && method !== 'HEAD')) {
      await block(requestRestriction ?? `HTTP ${method} is outside the GET and HEAD scan policy`);
      return;
    }

    const visited = new Set([withoutFragment(url)]);
    let headers: Record<string, string> | undefined;
    try {
      for (let redirectCount = 0; ; redirectCount += 1) {
        const timeout = deadlineAt - Date.now();
        if (timeout <= 0) {
          await route.abort('timedout');
          return;
        }

        // Playwright browser routes only intercept the first URL in a redirect chain.
        // Fetch one response at a time so Chromium never follows an unchecked Location.
        const response = await route.fetch({
          url: url.href,
          headers,
          maxRedirects: 0,
          timeout: Math.min(timeout, 8000),
        });
        try {
          const status = response.status();
          const location = response.headers().location;
          if (!REDIRECT_STATUSES.has(status) || !location) {
            if (shaper) {
              const body = await response.body();
              const hold = Math.min(shaper.delayMs(body.length), Math.max(0, deadlineAt - Date.now()));
              if (hold > 0) await new Promise((resolve) => setTimeout(resolve, hold));
              await route.fulfill({ response, body });
            } else {
              await route.fulfill({ response });
            }
            return;
          }

          const next = parseHttpUrl(location, url);
          const redirectRestriction = restriction(next, document);
          const approved = redirectRestriction ? null : next;
          const redirectReason = next && redirectRestriction
            ? `${redirectRestriction}. Redirect destination ${sanitizeScanDisplayUrl(next.href)}`
            : redirectRestriction;
          if (document) {
            const frame = request.frame();
            const page = frame.page();
            if (frame === page.mainFrame() && activeNavigations.get(page) === withoutFragment(url)) {
              if (redirectReason) onBlockedRequest(request, redirectReason);
              navigationRedirects.set(request, { status, destination: approved });
              await route.fulfill({ status: 200, contentType: 'text/html', body: '' });
              return;
            }
            await block(redirectReason ?? 'Redirect from a document outside the current crawl attempt was stopped');
            return;
          }

          if (!approved) {
            await block(redirectReason ?? 'Redirect destination was unavailable');
            return;
          }
          if (redirectCount >= MAX_REDIRECTS || visited.has(withoutFragment(approved))) {
            await block(redirectCount >= MAX_REDIRECTS
              ? 'The request reached the redirect limit'
              : 'The request repeated a redirect destination');
            return;
          }

          headers ??= await request.allHeaders();
          delete headers.cookie;
          delete headers.host;
          if (approved.origin !== url.origin) {
            headers = Object.fromEntries(Object.entries(headers).filter(([name]) =>
              ['accept', 'accept-language', 'user-agent'].includes(name)
            ));
          }
          url = approved;
          visited.add(withoutFragment(url));
        } finally {
          await response.dispose();
        }
      }
    } catch {
      await route.abort('failed').catch(() => {});
    }
  });

  return {
    /** Makes every request fail as if the connection were gone (true), or restores it (false). */
    setOffline(on: boolean): void {
      offline = on;
    },
    /** Starts (profile) or stops (null) holding responses back like the given slow connection. */
    setNetworkShaping(profile: ThrottleProfile | null): void {
      shaper = profile ? createNetworkShaper(profile) : null;
    },
    async navigate(page: Page, address: string, timeoutMs: number): Promise<NavigationResult> {
      const stopAt = Math.min(deadlineAt, Date.now() + timeoutMs);
      const visited = new Set<string>();
      let url = new URL(address);
      for (let redirectCount = 0; ; redirectCount += 1) {
        const address = withoutFragment(url);
        activeNavigations.set(page, address);
        visited.add(address);
        try {
          const remaining = stopAt - Date.now();
          if (remaining <= 0) throw new Error('Navigation deadline reached');
          const response = await page.goto(url.href, {
            waitUntil: 'domcontentloaded',
            timeout: remaining,
          });
          const redirect = response && navigationRedirects.get(response.request());
          if (!redirect) return { kind: 'loaded', response };
          const { status, destination } = redirect;
          if (!destination) return { kind: 'restricted', status };
          if (visited.has(withoutFragment(destination))) return { kind: 'redirect_loop', status };
          if (redirectCount >= MAX_REDIRECTS) return { kind: 'redirect_limit', status };
          url = destination;
        } finally {
          activeNavigations.delete(page);
        }
      }
    },
  };
}

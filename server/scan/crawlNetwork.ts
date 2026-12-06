import { createServer } from 'node:http';
import type { BrowserContext, Page, Request, Response } from 'playwright';
import type { TargetProfile } from '../../src/scan/profiles/index.ts';
import {
  isApprovedOrigin,
  isDeniedRoute,
  matchApprovedRoute,
} from '../../src/scan/profiles/index.ts';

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
  onBlockedRequest: (request: Request) => void
) {
  const navigationRedirects = new WeakMap<Request, NavigationRedirect>();
  const activeNavigations = new WeakMap<Page, string>();

  const isAllowed = (url: URL, document: boolean) =>
    isApprovedOrigin(url.origin, profile) &&
    !isDeniedRoute(url.pathname, profile) &&
    (!document ||
      Boolean(matchApprovedRoute(url.pathname, profile)) ||
      profile.authRedirectPaths.includes(url.pathname));

  await context.routeWebSocket('**/*', async (socket) => {
    await socket.close({ code: 1008, reason: 'WebSocket disabled during Deep scan' });
  });

  await context.route('**/*', async (route) => {
    const request = route.request();
    const method = request.method();
    const document = request.isNavigationRequest();
    let url = parseHttpUrl(request.url());
    const block = async () => {
      onBlockedRequest(request);
      await route.abort('blockedbyclient');
    };
    if (!url || !isAllowed(url, document) || (method !== 'GET' && method !== 'HEAD')) {
      await block();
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
            await route.fulfill({ response });
            return;
          }

          const next = parseHttpUrl(location, url);
          const approved = next && isAllowed(next, document) ? next : null;
          if (document) {
            const frame = request.frame();
            const page = frame.page();
            if (frame === page.mainFrame() && activeNavigations.get(page) === withoutFragment(url)) {
              if (!approved) onBlockedRequest(request);
              navigationRedirects.set(request, { status, destination: approved });
              await route.fulfill({ status: 200, contentType: 'text/html', body: '' });
              return;
            }
            await block();
            return;
          }

          if (!approved || redirectCount >= MAX_REDIRECTS || visited.has(withoutFragment(approved))) {
            await block();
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

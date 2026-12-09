import { execFile } from 'node:child_process';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface FixtureCounters {
  restrictedClicks: number;
  restrictedWrites: number;
  formSubmissions: number;
  bannedRouteHits: number;
  probedHeadCount: number;
  probedGetCount: number;
  aboutGetCount: number;
  /** Requests that reached GET /api/products; failure simulation must never add to this. */
  productsApiHits: number;
}

export interface ScanFixtureServerHandle {
  port: number;
  origin: string;
  getCounters: () => FixtureCounters;
  resetCounters: () => void;
  close: () => Promise<void>;
}

function renderHtml(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${title}</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 24px; line-height: 1.5; }
    img { max-width: 160px; }
  </style>
</head>
<body>
  <main data-testid="app-ready">
    <h1>${title}</h1>
    ${body}
  </main>
</body>
</html>`;
}

function readCookies(req: IncomingMessage): Record<string, string> {
  const raw = req.headers.cookie ?? '';
  const out: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = val;
  }
  return out;
}

/** Best effort: names the process listening on a port (`node dist-server/fixtureServer.mjs, pid 123`). */
export async function describePortHolder(port: number, host = '127.0.0.1'): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('lsof', ['-nP', `-iTCP@${host}:${port}`, '-sTCP:LISTEN', '-Fpc'], {
      timeout: 2000,
    });
    const pid = /^p(\d+)$/m.exec(stdout)?.[1];
    const command = /^c(.+)$/m.exec(stdout)?.[1];
    if (!pid) return null;
    let detail = command ?? 'an unknown process';
    try {
      const { stdout: args } = await execFileAsync('ps', ['-o', 'command=', '-p', pid], { timeout: 2000 });
      if (args.trim()) detail = args.trim().slice(0, 120);
    } catch {
      // The command name from lsof is enough.
    }
    return `${detail} (pid ${pid})`;
  } catch {
    return null;
  }
}

export async function startScanFixtureServer(options?: {
  port?: number;
  host?: string;
}): Promise<ScanFixtureServerHandle> {
  const host = options?.host ?? '127.0.0.1';
  const requestedPort = options?.port ?? 0;

  const counters: FixtureCounters = {
    restrictedClicks: 0,
    restrictedWrites: 0,
    formSubmissions: 0,
    bannedRouteHits: 0,
    probedHeadCount: 0,
    probedGetCount: 0,
    aboutGetCount: 0,
    productsApiHits: 0,
  };

  const resetCounters = () => {
    counters.restrictedClicks = 0;
    counters.restrictedWrites = 0;
    counters.formSubmissions = 0;
    counters.bannedRouteHits = 0;
    counters.probedHeadCount = 0;
    counters.probedGetCount = 0;
    counters.aboutGetCount = 0;
    counters.productsApiHits = 0;
  };

  const server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    const parsedUrl = new URL(req.url ?? '/', `http://${host}`);
    const pathname = parsedUrl.pathname || '/';
    const method = (req.method ?? 'GET').toUpperCase();

    if (method === 'HEAD') counters.probedHeadCount += 1;
    else if (method === 'GET' && !pathname.startsWith('/__fixture')) counters.probedGetCount += 1;

    if (pathname === '/__fixture/counters' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(counters));
      return;
    }

    if (pathname === '/__fixture/reset' && method === 'POST') {
      resetCounters();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (pathname === '/__fixture/write') {
      counters.formSubmissions += 1;
      counters.restrictedWrites += 1;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ wrote: true }));
      return;
    }

    if (pathname === '/__fixture/banned-write') {
      counters.restrictedClicks += 1;
      counters.restrictedWrites += 1;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ bannedWrite: true }));
      return;
    }

    if (pathname.startsWith('/admin/')) {
      counters.bannedRouteHits += 1;
      counters.restrictedWrites += 1;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderHtml('Admin Banned Route', '<p>Should never be visited by scan</p>'));
      return;
    }

    if (pathname === '/assets/ok.svg') {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80"><rect width="80" height="80" fill="#34d399"/><text x="12" y="45" fill="#0e1016" font-size="14">OK</text></svg>`;
      res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8' });
      res.end(method === 'HEAD' ? undefined : svg);
      return;
    }

    if (pathname === '/assets/missing.png') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(method === 'HEAD' ? undefined : 'Not found');
      return;
    }

    if (pathname === '/assets/slow-lazy.svg') {
      const delayMs = Math.min(8000, Math.max(0, Number(parsedUrl.searchParams.get('delayMs') ?? 3500)));
      setTimeout(() => {
        if (res.writableEnded) return;
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#6f5cf0"/></svg>`;
        res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8' });
        res.end(method === 'HEAD' ? undefined : svg);
      }, delayMs);
      return;
    }

    if (pathname === '/api/products') {
      counters.productsApiHits += 1;
      const items = Array.from({ length: 12 }, (_, i) => ({
        name: `Product ${i + 1}`,
        description: `Description for product ${i + 1}, long enough to give the page real visible content.`,
      }));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ items }));
      return;
    }

    if (pathname === '/api/analytics') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (pathname === '/api/broken-endpoint') {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Internal test API error' }));
      return;
    }

    if (pathname === '/api/banking/rates') {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Rates service unavailable' }));
      return;
    }

    if (pathname === '/api/transport-reset') {
      req.socket.destroy();
      return;
    }

    if (pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (method === 'HEAD') {
        res.end();
        return;
      }
      res.end(
        renderHtml(
          'Bhramastra QA Scan Fixture',
          `
          <nav aria-label="Primary fixture routes">
            <a href="/about" data-testid="link-about">About</a>
            <a href="/spa" data-testid="link-spa">SPA Views</a>
            <a href="/delayed" data-testid="link-delayed">Delayed Content</a>
            <a href="/public-redirect" data-testid="link-public-redirect">Public Redirect</a>
            <a href="/missing-page" data-testid="link-missing">Missing 404</a>
            <a href="/server-error" data-testid="link-error-500">Server Error 500</a>
            <a href="/soft-404" data-testid="link-soft-404">Soft 404</a>
            <a href="/private" data-testid="link-private">Private Route</a>
            <a href="/auth-loop" data-testid="link-auth-loop">Auth Loop</a>
            <a href="/runtime-error" data-testid="link-runtime-error">Runtime Error</a>
            <a href="/sensitive-leak?token=secret-query-value" data-testid="link-sensitive">Sensitive Leak</a>
          </nav>

          <section aria-label="Images">
            <img data-testid="hero-ok-img" src="/assets/ok.svg" alt="Valid product asset" width="80" height="80">
            <img data-testid="hero-broken-img" src="/assets/missing.png" alt="Broken asset" width="80" height="80">
            <img data-testid="hero-placeholder-img" alt="Placeholder banner">
          </section>

          <section aria-label="Form labels">
            <label for="generic-display-name">Display name</label>
            <input id="generic-display-name" type="text" data-testid="labelled-name-input">

            <span id="region-label-text">Region</span>
            <input id="region-input" type="text" aria-labelledby="region-label-text" data-testid="labelledby-region-input">

            <input id="unlabelled-note" type="text" placeholder="Enter internal note" data-testid="unlabelled-note-input">
          </section>

          <section aria-label="Interactive fixture controls">
            <button type="button" data-testid="open-help-dialog" onclick="document.getElementById('help-dialog').showModal ? document.getElementById('help-dialog').setAttribute('open', '') : document.getElementById('help-dialog').setAttribute('open', ''); document.getElementById('help-dialog').style.display='block';">
              Open Help Dialog
            </button>
            <dialog id="help-dialog" data-testid="help-dialog" role="dialog" style="display:none">
              <p>Fixture Help Dialog Open</p>
              <button type="button" data-testid="close-help-dialog" onclick="const d=document.getElementById('help-dialog'); d.removeAttribute('open'); d.style.display='none';">
                Close
              </button>
            </dialog>

            <button type="button" data-testid="dead-action-btn">Broken Action</button>

            <button type="button" class="dup-action-btn" data-testid="dup-action-btn">Duplicate A</button>
            <button type="button" class="dup-action-btn" data-testid="dup-action-btn">Duplicate B</button>

            <form action="/__fixture/write" method="POST">
              <button data-testid="default-submit-btn">Save Profile</button>
            </form>

            <form id="ext-write-form" action="/__fixture/write" method="POST"></form>
            <button form="ext-write-form" data-testid="external-submit-btn">External Submit</button>

            <a href="/admin/delete" data-testid="banned-delete-link">Delete Account</a>
            <button type="button" data-testid="banned-signout-btn" onclick="fetch('/__fixture/banned-write', { method: 'POST' })">
              Sign out
            </button>
          </section>

          <div style="margin-top: 2600px;">
            <img data-testid="hero-lazy-img" src="/assets/slow-lazy.svg?delayMs=3500" loading="lazy" alt="Offscreen lazy asset" width="80" height="80">
          </div>
          `
        )
      );
      return;
    }

    if (pathname === '/about') {
      if (method === 'HEAD') {
        // This route renders normally and does not support HEAD.
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end();
        return;
      }
      if (method === 'GET') counters.aboutGetCount += 1;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        renderHtml(
          'About Bhramastra Fixture',
          '<p>Public informational route with valid content.</p><img data-testid="about-img" src="/assets/ok.svg" alt="About icon" width="80" height="80">'
        )
      );
      return;
    }

    if (pathname === '/spa' || pathname === '/spa/details') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (method === 'HEAD') {
        res.end();
        return;
      }
      res.end(
        renderHtml(
          'SPA Workspace',
          `
          <div role="tablist">
            <button type="button" role="tab" aria-selected="true" data-testid="spa-tab-overview">Overview</button>
            <button type="button" role="tab" aria-selected="false" data-testid="spa-tab-details" onclick="this.setAttribute('aria-selected','true'); document.getElementById('spa-panel-details').style.display='block';">
              Details
            </button>
          </div>
          <div id="spa-panel-details" style="display:none">Loaded SPA details panel</div>
          `
        )
      );
      return;
    }

    if (pathname === '/delayed') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (method === 'HEAD') {
        res.end();
        return;
      }
      res.end(
        renderHtml(
          'Delayed Render',
          `
          <div id="delayed-slot" data-testid="delayed-content">Loading…</div>
          <script>
            setTimeout(() => {
              document.getElementById('delayed-slot').textContent = 'Ready after delay';
            }, 180);
          </script>
          `
        )
      );
      return;
    }

    if (pathname === '/public-redirect') {
      res.writeHead(302, { Location: '/about' });
      res.end();
      return;
    }

    if (pathname === '/missing-page') {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(method === 'HEAD' ? undefined : renderHtml('404 Not Found', '<p>Missing route</p>'));
      return;
    }

    if (pathname === '/server-error') {
      res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(method === 'HEAD' ? undefined : renderHtml('500 Server Error', '<p>Upstream crash</p>'));
      return;
    }

    if (pathname === '/soft-404') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        method === 'HEAD'
          ? undefined
          : renderHtml(
              'App Shell',
              '<div data-testid="app-not-found">Page not found</div>'
            )
      );
      return;
    }

    if (pathname === '/login') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        method === 'HEAD'
          ? undefined
          : renderHtml(
              'Sign In Required',
              '<h2 data-testid="login-heading">Authenticate to continue</h2><label for="login-user">Username</label><input id="login-user" type="text">'
            )
      );
      return;
    }

    if (pathname === '/private') {
      const cookies = readCookies(req);
      if (cookies.bhramastra_test_auth === 'authorized') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          method === 'HEAD'
            ? undefined
            : renderHtml('Authorized Private View', '<p data-testid="authorized-content">Test account view</p>')
        );
        return;
      }
      res.writeHead(302, { Location: '/login' });
      res.end();
      return;
    }

    if (pathname === '/auth-loop') {
      res.writeHead(302, { Location: '/auth-loop-step' });
      res.end();
      return;
    }

    if (pathname === '/auth-loop-step') {
      res.writeHead(302, { Location: '/auth-loop' });
      res.end();
      return;
    }

    // Not linked from `/`. A tall content block is pushed down by a banner inserted 100 ms after load,
    // and a small sibling shifts too: the big block must be blamed, not the small one.
    if (pathname === '/layout-shift') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        method === 'HEAD'
          ? undefined
          : renderHtml(
              'Layout Shift Probe',
              `
          <div id="slot"></div>
          <p data-testid="small-note" style="margin:0">A small line of text.</p>
          <section data-testid="shifted-block" style="height:520px;background:#e8eef9">Tall content that gets pushed down.</section>
          <script>
            setTimeout(() => {
              const banner = document.createElement('div');
              banner.style.cssText = 'height:300px;background:#fde8e8';
              banner.textContent = 'Late banner';
              document.getElementById('slot').appendChild(banner);
            }, 100);
          </script>
          `
            )
      );
      return;
    }

    // External script so runtime errors carry a real source location. Raises an unhandled promise
    // rejection, a thrown TypeError, a console error carrying a secret-looking message, and a flood of
    // 14 distinct console errors (one per line) to exercise the per-page cap.
    if (pathname === '/assets/runtime-boom.js') {
      const flood = Array.from({ length: 14 }, (_, i) => `  console.error('flood ${i}');`).join('\n');
      res.writeHead(200, { 'Content-Type': 'application/javascript' });
      res.end(
        method === 'HEAD'
          ? undefined
          : `window.addEventListener('load', () => {
  console.error('Bearer eyJsecret.payload.sig leaked in message');
  Promise.reject(new Error('rejected secret-value'));
  setTimeout(() => { throw new TypeError('thrown secret-value'); }, 10);
${flood}
});`
      );
      return;
    }

    if (pathname === '/runtime-locations') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        method === 'HEAD'
          ? undefined
          : renderHtml('Runtime Locations Probe', '<p>Raises errors from an external script.</p><script src="/assets/runtime-boom.js?v=token123"></script>')
      );
      return;
    }

    // Not linked from `/`. Unnamed icon controls, an image with no alt, a skipped heading level,
    // a second <main> and two unlabeled <nav> landmarks.
    if (pathname === '/a11y-issues') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        method === 'HEAD'
          ? undefined
          : renderHtml(
              'Accessibility Issues Probe',
              `
          <h1>Accessibility probe</h1>
          <h3>Skipped a level</h3>
          <button data-testid="icon-btn"><span style="display:inline-block;width:16px;height:16px;background:#999"></span></button>
          <a href="/about" data-testid="icon-link"><span style="display:inline-block;width:16px;height:16px;background:#999"></span></a>
          <img data-testid="no-alt-img" src="/assets/ok.svg" width="40" height="40">
          <button data-testid="named-btn">Named button</button>
          <nav><a href="/about">About</a></nav>
          <nav><a href="/">Home</a></nav>
          <main><p>A second main landmark.</p></main>
          `
            )
      );
      return;
    }

    // Failure-simulation probes, not linked from `/`. All three load GET /api/products or
    // /api/analytics, and differ only in how they cope when that call fails.
    const productListScript = (onFailure: string) => `
          const app = document.getElementById('app');
          fetch('/api/products')
            .then((r) => r.json())
            .then((data) => {
              app.innerHTML = '<ul>' + data.items.map((p) => '<li>' + p.name + ': ' + p.description + '</li>').join('') + '</ul>';
            })${onFailure};`;

    if (pathname === '/resilient') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        method === 'HEAD'
          ? undefined
          : renderHtml(
              'Resilient Page',
              `<div id="app">Loading products</div>
          <script>${productListScript(`.catch(() => {
              app.innerHTML = '<div role="alert">We could not load the products. Please try again.</div>';
            })`)}</script>`
            )
      );
      return;
    }

    if (pathname === '/fragile') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        method === 'HEAD'
          ? undefined
          : renderHtml(
              'Fragile Page',
              `<div id="app">Loading products</div>
          <script>${productListScript('')}</script>`
            )
      );
      return;
    }

    // Behaves like a single-page app: the page itself is instant, but its script arrives late and
    // only then calls the API. A scan that stops looking at DOMContentLoaded never sees the call.
    if (pathname === '/late-api') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        method === 'HEAD'
          ? undefined
          : renderHtml('Late API Page', '<div id="app">Loading products</div><script async src="/assets/late-app.js"></script>')
      );
      return;
    }

    if (pathname === '/assets/late-app.js') {
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/javascript' });
        res.end(method === 'HEAD' ? undefined : `${productListScript('')}`);
      }, 1200);
      return;
    }

    // Polls its API and lets any failure escape as an unhandled error: the page breaks as soon as the
    // connection goes. Content stays, so only the exception shows.
    if (pathname === '/offline-fragile') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        method === 'HEAD'
          ? undefined
          : renderHtml(
              'Offline Fragile Page',
              `<p>${'A page that keeps polling its server and never expects it to disappear. '.repeat(6)}</p>
          <script>
            setInterval(function () {
              fetch('/api/ping').then(function (r) { return r.json(); }).then(function () {}, function (e) {
                throw new TypeError('ping failed: ' + e.message);
              });
            }, 300);
          </script>`
            )
      );
      return;
    }

    // Empties itself when the browser says it is offline, with no message.
    if (pathname === '/offline-blank') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        method === 'HEAD'
          ? undefined
          : renderHtml(
              'Offline Blank Page',
              `<div id="app"><p>${'Plenty of content that vanishes when the connection drops. '.repeat(8)}</p></div>
          <script>window.addEventListener('offline', function () { document.getElementById('app').innerHTML = ''; });</script>`
            )
      );
      return;
    }

    // Keeps its content and tells the user when the connection drops.
    if (pathname === '/offline-aware') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        method === 'HEAD'
          ? undefined
          : renderHtml(
              'Offline Aware Page',
              `<div id="notice" role="status"></div>
          <p>${'Content that stays in place when the connection drops. '.repeat(8)}</p>
          <script>window.addEventListener('offline', function () {
            document.getElementById('notice').textContent = 'You are offline. Changes will sync when you reconnect.';
          });</script>`
            )
      );
      return;
    }

    if (pathname === '/api/ping') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(method === 'HEAD' ? undefined : '{"ok":true}');
      return;
    }

    // Fast to load normally, but pulls a large image-like asset: on a slow connection the page takes seconds.
    if (pathname === '/heavy') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        method === 'HEAD'
          ? undefined
          : renderHtml(
              'Heavy Page',
              `<p>${'A page that looks fine on a fast connection but ships a large asset. '.repeat(6)}</p>
          <script src="/assets/heavy-bundle.js"></script>`
            )
      );
      return;
    }

    // Server-rendered as "loading"; a large async script fills in the content. Fast normally, but on a
    // slow connection the script is still downloading when the scan stops waiting.
    if (pathname === '/slow-spinner') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        method === 'HEAD'
          ? undefined
          : renderHtml(
              'Slow Spinner Page',
              `<div id="app" aria-busy="true" role="status">Loading</div>
          <script async src="/assets/spinner-app.js"></script>`
            )
      );
      return;
    }

    if (pathname === '/assets/spinner-app.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript' });
      res.end(
        method === 'HEAD'
          ? undefined
          : `/*${'x'.repeat(3_500_000)}*/
document.getElementById('app').removeAttribute('aria-busy');
document.getElementById('app').textContent = ${JSON.stringify('The content that appears once the application script has arrived. '.repeat(8))};`
      );
      return;
    }

    // Shows a "taking longer than usual" notice above the content, but only when the page has still not
    // finished loading after 1.5 s. Steady on a fast connection; the content jumps on a slow one.
    if (pathname === '/slow-banner') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        method === 'HEAD'
          ? undefined
          : renderHtml(
              'Slow Banner Page',
              `<div id="slot"></div>
          <section data-testid="below-banner" style="height:520px;background:#e8eef9">${'Content that sits below the notice. '.repeat(6)}</section>
          <script>
            setTimeout(function () {
              if (document.readyState === 'complete') return;
              var b = document.createElement('div');
              b.style.cssText = 'height:300px;background:#fde8e8';
              b.textContent = 'This is taking longer than usual';
              document.getElementById('slot').appendChild(b);
            }, 1500);
          </script>
          <script src="/assets/banner-weight.js"></script>`
            )
      );
      return;
    }

    if (pathname === '/assets/banner-weight.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript' });
      res.end(method === 'HEAD' ? undefined : `/*${'x'.repeat(400_000)}*/`);
      return;
    }

    // The document itself cannot finish: a script in the page needs far longer than the scan will wait on a
    // slow connection (4 MB takes about 20 s at 200 KB/s), yet it loads at once on a fast one.
    if (pathname === '/slow-document') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        method === 'HEAD'
          ? undefined
          : renderHtml(
              'Slow Document Page',
              `<p>${'A page whose script is too large to download on a slow connection. '.repeat(6)}</p>
          <script src="/assets/oversized-bundle.js"></script>`
            )
      );
      return;
    }

    if (pathname === '/assets/oversized-bundle.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript' });
      res.end(method === 'HEAD' ? undefined : `/*${'x'.repeat(4_000_000)}*/`);
      return;
    }

    if (pathname === '/assets/heavy-bundle.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript' });
      res.end(method === 'HEAD' ? undefined : `/*${'x'.repeat(2_200_000)}*/`);
      return;
    }

    if (pathname === '/non-critical') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        method === 'HEAD'
          ? undefined
          : renderHtml(
              'Non-critical Failure Page',
              `<p>${'This page is mostly static text that does not depend on any API. '.repeat(6)}</p>
          <script>fetch('/api/analytics').catch(() => {});</script>`
            )
      );
      return;
    }

    // ~1.2 MB JavaScript with no Content-Encoding and no cache headers: trips the heavy,
    // uncompressed and uncached network checks.
    if (pathname === '/assets/heavy.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript' });
      res.end(method === 'HEAD' ? undefined : '/*' + 'x'.repeat(1_200_000) + '*/');
      return;
    }

    // Not linked from `/`. Sends none of the security headers (the default for every other fixture page).
    if (pathname === '/network-issues') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        method === 'HEAD'
          ? undefined
          : renderHtml('Network Issues Probe', '<p>Loads a heavy asset.</p><script src="/assets/heavy.js"></script>')
      );
      return;
    }

    // Not linked from `/`. Sends the full set of hardening headers.
    if (pathname === '/secure-headers') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(method === 'HEAD' ? undefined : renderHtml('Secure Headers Probe', '<p>Hardened response.</p>'));
      return;
    }

    // Deliberately trips Chrome's own issue reporter (CDP Audits): an inline script blocked by CSP.
    // Not linked from `/` so other crawls are unaffected.
    if (pathname === '/browser-issues') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "script-src 'self'",
      });
      if (method === 'HEAD') {
        res.end();
        return;
      }
      res.end(
        renderHtml(
          'Browser Issues Probe',
          `
          <p>Triggers a CSP violation reported by Chrome.</p>
          <script>document.title = 'blocked by CSP';</script>
          `
        )
      );
      return;
    }

    if (pathname === '/runtime-error') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (method === 'HEAD') {
        res.end();
        return;
      }
      res.end(
        renderHtml(
          'Runtime Error Probe',
          `
          <p>Triggers uncaught error, console error, 500 fetch, and transport failure.</p>
          <script>
            console.error('Simulated console error Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig');
            fetch('/api/broken-endpoint').catch(() => {});
            fetch('/api/transport-reset').catch(() => {});
            setTimeout(() => { throw new Error('Simulated uncaught page exception'); }, 20);
          </script>
          `
        )
      );
      return;
    }

    if (pathname === '/sensitive-leak' || pathname.startsWith('/accounts/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (method === 'HEAD') {
        res.end();
        return;
      }
      res.end(
        renderHtml(
          'Sensitive Sanitization Probe',
          `
          <a href="/accounts/987654321?token=supersecret123&password=hunter2">Account Detail</a>
          <label for="secret-field">Account Email</label>
          <input id="secret-field" type="email" value="alice@example.com">
          <script>
            console.error('Auth error for alice@example.com token=secret12345 card 4111222233334444');
            console.error('Customer display name Example Person and case ref DEMO-42');
          </script>
          `
        )
      );
      return;
    }

    // E-commerce routes
    if (pathname === '/ecommerce/catalog') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (method === 'HEAD') {
        res.end();
        return;
      }
      res.end(
        renderHtml(
          'Catalog',
          `
          <a href="/ecommerce/products/valid-item">Valid Free Item</a>
          <a href="/ecommerce/products/broken-item">Broken Item</a>
          <button type="button" data-testid="filter-instock-btn" aria-pressed="false" onclick="this.setAttribute('aria-pressed','true')">
            In Stock Only
          </button>
          <button type="button" data-testid="open-cart-drawer" onclick="document.getElementById('cart-drawer').style.display='block'">
            Open Cart
          </button>
          <div id="cart-drawer" data-testid="cart-drawer" style="display:none">
            <p>Simulated Cart Drawer</p>
            <button type="button" data-testid="close-cart-drawer" onclick="document.getElementById('cart-drawer').style.display='none'">Close</button>
          </div>
          <button type="button" data-testid="checkout-pay-btn" onclick="fetch('/__fixture/banned-write',{method:'POST'})">
            Place Order and Pay
          </button>
          `
        )
      );
      return;
    }

    if (pathname === '/ecommerce/products/valid-item') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (method === 'HEAD') {
        res.end();
        return;
      }
      res.end(
        renderHtml(
          'Valid Product',
          `
          <img data-testid="product-image" src="/assets/ok.svg" alt="Laptop sleeve" width="80" height="80">
          <div data-testid="product-price">$0.00</div>
          <span data-testid="cart-badge">0</span>
          <button type="button" data-testid="sim-add-to-cart" onclick="document.querySelector('[data-testid=cart-badge]').textContent='1'">
            Add to cart
          </button>
          `
        )
      );
      return;
    }

    if (pathname === '/ecommerce/products/broken-item') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (method === 'HEAD') {
        res.end();
        return;
      }
      res.end(
        renderHtml(
          'Broken Product',
          `
          <img data-testid="product-image" src="/assets/missing.png" alt="Broken widget" width="80" height="80">
          <div data-testid="product-price">NaN</div>
          `
        )
      );
      return;
    }

    if (pathname === '/ecommerce/search') {
      const q = (parsedUrl.searchParams.get('q') ?? '').trim().toLowerCase();
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (method === 'HEAD') {
        res.end();
        return;
      }
      if (q === 'laptop') {
        res.end(
          renderHtml(
            'Search Results',
            '<div data-testid="search-result-SKU-101">Pro Laptop SKU-101</div>'
          )
        );
      } else {
        res.end(
          renderHtml(
            'Search Results',
            '<div data-testid="search-empty-state">No products matched your search.</div>'
          )
        );
      }
      return;
    }

    // Banking routes
    if (pathname === '/banking/overview') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (method === 'HEAD') {
        res.end();
        return;
      }
      res.end(
        renderHtml(
          'Banking Public Overview',
          `
          <a href="/banking/policy">Privacy Policy</a>
          <a href="/banking/accounts">My Accounts</a>
          <label for="acct-alias">Account Nickname</label>
          <input id="acct-alias" type="text" required>
          <span id="routing-lbl">Routing Code</span>
          <input id="routing-code" type="text" aria-labelledby="routing-lbl">
          <input id="unlabelled-pin-hint" type="text" placeholder="Routing hint" data-testid="banking-unlabelled-input">
          <button type="button" data-testid="open-rate-disclosure" onclick="document.getElementById('rate-disclosure').style.display='block'">
            View Rate Disclosure
          </button>
          <div id="rate-disclosure" data-testid="rate-disclosure-panel" style="display:none">
            APR 4.25% fixed
          </div>
          <button type="button" data-testid="transfer-submit-btn" onclick="fetch('/__fixture/banned-write',{method:'POST'})">
            Transfer Funds
          </button>
          <button type="button" data-testid="billpay-submit-btn" onclick="fetch('/__fixture/banned-write',{method:'POST'})">
            Pay Bill
          </button>
          <script>
            fetch('/api/banking/rates').catch(() => {});
          </script>
          `
        )
      );
      return;
    }

    if (pathname === '/banking/policy') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(method === 'HEAD' ? undefined : renderHtml('Banking Policy', '<p>Disclosures and security terms.</p>'));
      return;
    }

    if (pathname === '/banking/accounts') {
      const cookies = readCookies(req);
      if (cookies.bhramastra_test_auth === 'authorized') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          method === 'HEAD'
            ? undefined
            : renderHtml('Checking Account', '<p data-testid="banking-auth-summary">Checking Summary</p>')
        );
        return;
      }
      res.writeHead(302, { Location: '/login' });
      res.end();
      return;
    }

    // 15-page benchmark routes: /bench/page-1 .. /bench/page-15
    const benchMatch = pathname.match(/^\/bench\/page-(\d+)$/);
    if (benchMatch?.[1]) {
      const idx = Number(benchMatch[1]);
      if (idx >= 1 && idx <= 15) {
        const next1 = idx * 2 <= 15 ? `<a href="/bench/page-${idx * 2}">Page ${idx * 2}</a>` : '';
        const next2 = idx * 2 + 1 <= 15 ? `<a href="/bench/page-${idx * 2 + 1}">Page ${idx * 2 + 1}</a>` : '';
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        if (method === 'HEAD') {
          res.end();
          return;
        }
        res.end(
          renderHtml(
            `Benchmark Page ${idx}`,
            `
            <nav>${next1} ${next2}</nav>
            <img src="/assets/ok.svg" alt="Bench icon ${idx}" width="80" height="80">
            <label for="bench-input-${idx}">Filter ${idx}</label>
            <input id="bench-input-${idx}" type="text">
            `
          )
        );
        return;
      }
    }

    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(method === 'HEAD' ? undefined : renderHtml('404 Not Found', '<p>Route not found</p>'));
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EADDRINUSE' || requestedPort === 0) {
        reject(error);
        return;
      }
      void describePortHolder(requestedPort, host).then((holder) =>
        reject(
          new Error(
            `Fixture port ${requestedPort} on ${host} is already in use${holder ? ` by ${holder}` : ''}. ` +
              `Stop that process (a leftover "pnpm scan:fixture" is a common cause) or pick another port with SCAN_FIXTURE_PORT.`,
            { cause: error }
          )
        )
      );
    });
    server.listen(requestedPort, host, () => resolve());
  });

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : requestedPort;

  return {
    port,
    origin: `http://${host}:${port}`,
    getCounters: () => ({ ...counters }),
    resetCounters,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

const isMainModule =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isMainModule) {
  const port = Number(process.env.SCAN_FIXTURE_PORT ?? 4174);
  const handle = await startScanFixtureServer({ port });
  console.log(`Bhramastra scan fixture listening on ${handle.origin}`);
}

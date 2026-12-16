import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A small shop to record, review, export and scan: a sign-in form with validation, a product list, a cart and a
 * page with known accessibility problems for the audit. Served on a free local port for one test.
 */
export interface TestApp {
  origin: string;
  url: (path?: string) => string;
  close: () => Promise<void>;
}

const page = (title: string, body: string) => `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>${title}</title><meta name="viewport" content="width=device-width"></head>
  <body>
    <nav><a href="/">Home</a> · <a href="/login">Sign in</a> · <a href="/products">Products</a> · <a href="/cart">Cart</a></nav>
    <main>
      <h1>${title}</h1>
      ${body}
    </main>
  </body>
</html>`;

const ROUTES: Record<string, string> = {
  '/': page('Shop home', '<p>Welcome to the test shop.</p>'),
  '/login': page(
    'Sign in',
    `<form id="login" novalidate>
      <label for="email">Email</label><input id="email" name="email" type="email">
      <label for="password">Password</label><input id="password" name="password" type="password">
      <button type="submit">Sign in</button>
      <p id="message" role="status"></p>
    </form>
    <script>
      document.getElementById('login').addEventListener('submit', (e) => {
        e.preventDefault();
        const ok = document.getElementById('email').value === 'shopper@example.com' && document.getElementById('password').value === 'secret';
        document.getElementById('message').textContent = ok ? 'Welcome back, shopper' : 'Wrong email or password';
      });
    </script>`,
  ),
  '/products': page(
    'Products',
    `<ul>
      <li>Blue mug <button type="button" data-sku="mug" class="add">Add to cart</button></li>
      <li>Green cap <button type="button" data-sku="cap" class="add">Add to cart</button></li>
    </ul>
    <p id="cart-count" role="status">Cart: 0</p>
    <script>
      let count = 0;
      document.querySelectorAll('.add').forEach((b) => b.addEventListener('click', () => {
        count += 1;
        document.getElementById('cart-count').textContent = 'Cart: ' + count;
      }));
    </script>`,
  ),
  '/cart': page('Cart', '<p>Your cart is empty.</p><button type="button">Check out</button>'),
  // Controls that are hard to record: plain divs, a closed web component, rows and canvases that depend on position.
  '/widgets': page(
    'Widgets',
    `<div id="silent" style="display:inline-block;padding:8px">Mark as read</div>
    <p id="prose">Plain text that does nothing when clicked.</p>
    <div id="city-field" style="display:inline-block"></div>
    <p id="city-status" role="status">No city</p>
    <div id="shadow-host"></div>
    <canvas id="map" width="200" height="80" style="border:1px solid"></canvas>
    <p id="map-status" role="status">No point picked</p>
    <div id="map-next"></div>
    <div id="list" style="height:100px;overflow:auto;border:1px solid"><div id="spacer" style="height:1200px"></div></div>
    <iframe title="Help frame" srcdoc="<button>Frame help</button>"></iframe>
    <script>
      // Reacts only by marking itself read: nothing a person could read on the page changes.
      document.getElementById('silent').addEventListener('click', (e) => e.target.setAttribute('data-state', 'read'));
      const city = document.getElementById('city-field').attachShadow({ mode: 'closed' });
      city.innerHTML = '<input aria-label="City">';
      city.querySelector('input').addEventListener('input', (e) => {
        document.getElementById('city-status').textContent = 'City: ' + e.target.value;
      });
      document.getElementById('shadow-host').attachShadow({ mode: 'open' }).innerHTML = '<button>Shadow save</button>';
      // Only the left part of the map picks a point, so a replay that clicks the centre fails at the next step.
      document.getElementById('map').addEventListener('click', (e) => {
        if (e.offsetX > 60) return;
        document.getElementById('map-status').textContent = 'Point picked';
        document.getElementById('map-next').innerHTML = '<button type="button">Confirm point</button>';
      });
      // A virtual list: the last row exists only once the list has been scrolled.
      const list = document.getElementById('list');
      list.addEventListener('scroll', () => {
        if (document.getElementById('row-90')) return;
        document.getElementById('spacer').insertAdjacentHTML('beforeend', '<button id="row-90" type="button">Open row 90</button>');
      });
    </script>`,
  ),
  '/pdf': page('Invoice', '<embed type="application/pdf" src="/missing.pdf" width="200" height="100"><button type="button">Back to list</button>'),
  // Known problems for the audit: an image with no alt text, an unlabelled input, an empty button.
  '/broken': page('Broken page', '<img src="/missing.png"><input type="text"><button type="button"></button><a href="/nowhere">Dead link</a>'),
};

export async function startTestApp(): Promise<TestApp> {
  const server = http.createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    const html = ROUTES[path];
    if (!html) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(page('Not found', '<p>This page does not exist.</p>'));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;
  return {
    origin,
    url: (path = '/') => `${origin}${path}`,
    // The browser keeps connections alive; close them, or server.close() waits until the test times out.
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

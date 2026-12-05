import http from 'node:http';

const PORT = Number(process.env.FIXTURE_PORT ?? 4173);

const htmlPage = (title, body) => `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>${title}</title></head>
  <body>
    <h1>${title}</h1>
    ${body}
  </body>
</html>`;

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');

  if (url.pathname.startsWith('/api/orders/')) {
    const delayMs = Number(url.searchParams.get('delayMs') ?? 0);
    setTimeout(() => {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          orderId: url.pathname.split('/').pop(),
          status: 'Pending',
          total: '$120.00',
        })
      );
    }, delayMs);
    return;
  }

  if (url.pathname === '/orders' || url.pathname === '/orders/pending') {
    res.end(
      htmlPage(
        'Orders',
        `
        <p id="route">${url.pathname}</p>
        <label for="order-filter">Order Filter</label>
        <input id="order-filter" type="text" placeholder="Filter orders" />
        <label for="pending-only">Pending Only</label>
        <input id="pending-only" type="checkbox" />
        <label for="status-select">Status</label>
        <select id="status-select">
          <option value="all">All</option>
          <option value="pending">Pending</option>
        </select>
        <input id="secret-password" type="password" placeholder="Password" />
        <input id="otp-code" type="text" autocomplete="one-time-code" placeholder="OTP" />
        <input id="card-number" type="text" autocomplete="cc-number" placeholder="Card Number" />
        <div data-row-id="ORD-100">
          <span>ORD-100</span>
          <button class="scoped-view" onclick="openOrderModal('ORD-100', 250)">View details</button>
        </div>
        <div id="order-modal" class="modal-shell" role="dialog" style="display:none; border:1px solid #000; padding:8px;">
          <h2>Order Details</h2>
          <div id="modal-data" class="modal-data" style="display:none;"></div>
        </div>
        <script>
          function openOrderModal(id, delayMs) {
            const modal = document.getElementById('order-modal');
            const data = document.getElementById('modal-data');
            modal.style.display = 'block';
            data.style.display = 'none';
            fetch('/api/orders/' + id + '?delayMs=' + delayMs)
              .then(r => r.json())
              .then(d => {
                data.textContent = d.orderId + ' - ' + d.status;
                data.setAttribute('data-details-loaded', 'true');
                data.style.display = 'block';
              });
          }
        </script>
        <div class="unscoped-row">
          <button class="ambig-view">View details</button>
          <button class="ambig-view-2">View details</button>
        </div>
        <div id="drag-item" draggable="true">Drag me</div>
        <button id="spa-pending" onclick="history.pushState({}, '', '/orders/pending'); document.getElementById('route').textContent='/orders/pending';">
          Go Pending (SPA)
        </button>
        <a id="reload-link" href="/orders">Full Reload</a>
        <a id="external-link" href="http://127.0.0.1:${PORT}/external">Cross-Origin Link</a>
        `
      )
    );
    return;
  }

  if (url.pathname === '/external') {
    res.end(htmlPage('External Site', '<p>Outside configured origin</p>'));
    return;
  }

  res.end(htmlPage('Login', '<a href="/orders">Go to Orders</a>'));
});

server.listen(PORT, () => {
  console.log(`QA-101 fixture listening on http://localhost:${PORT}`);
});

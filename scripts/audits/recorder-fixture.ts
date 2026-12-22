import { createServer } from 'node:http';

/** Independent application oracle: requests arrive from both recording and replay browsers. */
export async function recorderFixture() {
  let mutation = '';
  const events: Array<{ action: string; value: string }> = [];
  const visits: Array<{ path: string; at: number }> = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://fixture.test');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (url.pathname === '/event') {
      events.push({ action: url.searchParams.get('action') ?? '', value: url.searchParams.get('value') ?? '' });
      res.end('ok'); return;
    }
    if (url.pathname === '/frame') {
      res.end(`<label>Frame field<input oninput="parent.postMessage({field:this.value}, '*')"></label><button onclick="fetch('/event?action=frame&value=clicked')">Frame save</button>`); return;
    }
    visits.push({ path: url.pathname, at: Date.now() });
    const rows = mutation.includes('reorder-first') ? ['beta', 'gamma', 'alpha'] : mutation.includes('reorder-last') ? ['gamma', 'alpha', 'beta'] : ['alpha', 'beta'];
    const rowMarkup = rows.map(id => `<tr data-row-id="${id}"><td>${id}</td><td><button onclick="act('edit','${id}')">Edit</button></td></tr>`).join('');
    res.end(`<!doctype html><html><head><title>Audit orders</title><style>
      body{font:16px sans-serif;padding:20px}label,section{display:block;margin:10px}button,input,select,textarea{padding:8px;margin:5px}td{padding:8px;border:1px solid #ccc}.card{cursor:pointer;padding:12px}.hover button{display:none}.hover:hover button{display:inline-block}
      </style></head><body><h1>Audit orders</h1>
      <label>Customer<input id="customer" oninput="act('customer',this.value)"></label>
      <input aria-label="Reference" id="ref-${mutation ? 'xy89pq' : 'ab12cd'}" class="css-${mutation ? 'zzz' : 'aaa'}" oninput="act('reference',this.value)">
      <input placeholder="Search inventory" oninput="act('search',this.value)">
      <label>Notes<textarea oninput="act('notes',this.value)"></textarea></label>
      <label><input type="checkbox" onchange="act('check',String(this.checked))">Priority</label>
      <label><input type="radio" name="delivery" value="express" onchange="act('radio',this.value)">Express</label>
      <label>Region<select onchange="act('region',this.value)"><option value="">Choose</option><option value="west">West</option><option value="east">East</option></select></label>
      <button data-cy="save-draft" onclick="act('draft','saved')">Save draft</button>
      <button aria-label="Expand details" onclick="act('icon','expanded')"><svg width="20" height="20"><circle cx="10" cy="10" r="8"/></svg></button>
      <div class="card" role="button" tabindex="0" onclick="act('card','selected')">Select premium plan</div>
      <div contenteditable="true" role="textbox" aria-label="Rich note" oninput="act('rich',this.textContent)"></div>
      <button onclick="act('cart','opened')">Cart (${mutation ? 3 : 1})</button>
      ${mutation.includes('wrapper') ? '<section aria-label="Orders container">' : ''}
      <table aria-label="Orders"><thead><tr><th>Order</th><th>Action</th></tr></thead><tbody>${rowMarkup}</tbody></table>
      ${mutation.includes('wrapper') ? '</section>' : ''}
      ${mutation.includes('duplicate') ? '<button onclick="act(\'edit\',\'outside\')">Edit</button>' : ''}
      <button onclick="document.querySelector('#modal').showModal()">Open dialog</button><dialog id="modal"><button onclick="act('modal','confirmed');this.closest('dialog').close()">Confirm choice</button></dialog>
      <div class="hover">Hover tools<button onclick="act('hover','revealed')">Reveal action</button></div>
      <button onclick="document.querySelector('#menu').hidden=false">Choose city</button><div id="menu" role="listbox" hidden><div role="option" onclick="act('city','Pune');this.parentElement.hidden=true">Pune</div></div>
      <label>Ship date<input type="date" onchange="act('date',this.value)"></label>
      <label>Attachment<input type="file" onchange="act('upload',this.files[0].name)"></label>
      <button onclick="act('confirm',confirm('Continue order?')?'yes':'no')">Ask confirmation</button>
      <a href="/next">Next screen</a><a href="/popup" target="_blank">Open help</a>
      <div id="open-host"></div><div id="closed-host" style="display:inline-block;padding:8px"></div>
      <iframe title="Same origin" src="/frame"></iframe><iframe title="Other origin" src="http://localhost:${(server.address() as {port:number}).port}/frame"></iframe>
      <button id="submit" onclick="submitOrder()">Submit order</button><p id="outcome" role="status">Not submitted</p><button id="finish" disabled>Finish order</button>
      ${url.pathname === '/next' ? '<h2>Next screen ready</h2>' : ''}
      ${url.pathname === '/popup' ? '<button onclick="act(\'popup\',\'helped\')">Help me</button>' : ''}
      <script>
      function act(action,value){fetch('/event?action='+encodeURIComponent(action)+'&value='+encodeURIComponent(value));}
      function submitOrder(){${mutation.includes('business-fail') ? "act('submit','refused');document.querySelector('#outcome').textContent='Order refused';" : "act('submit','saved');document.querySelector('#outcome').textContent='Order saved';document.querySelector('#finish').disabled=false;"}}
      for(const [host,mode,name] of [['open-host','open','Open shadow save'],['closed-host','closed','Closed shadow save']]){const root=document.getElementById(host).attachShadow({mode});root.innerHTML='<button>'+name+'</button>';root.querySelector('button').onclick=()=>act(mode,'saved');}
      ${mutation.includes('missing') ? "document.querySelector('#submit').remove();" : ''}
      ${mutation.includes('delay') ? "const r=document.querySelector('[data-row-id=beta]');r.hidden=true;setTimeout(()=>r.hidden=false,900);" : ''}
      ${mutation.includes('slow') ? "document.querySelector('#submit').disabled=true;setTimeout(()=>document.querySelector('#submit').disabled=false,4000);" : ''}
      </script></body></html>`);
  });
  // Both localhost and 127.0.0.1 must reach the same disposable fixture.
  await new Promise<void>(resolve => server.listen(0, resolve));
  const origin = `http://127.0.0.1:${(server.address() as {port:number}).port}`;
  return { origin, events, visits, mutate(value: string) { mutation = value; }, clear() { events.length = 0; }, close: () => new Promise<void>(resolve => server.close(() => resolve())) };
}

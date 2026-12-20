# Client-side security testing

How Bhramastra tests the web application in the browser: the code that runs on the page, what it stores, what it
sends to third parties, and how it reacts to data an attacker controls. The API side (access control, exposure,
probes) is in the [low-level design](./03-design-lld.md); this document covers the browser, and the places where the
two meet.

## 1. Why the browser needs its own testing

An API test sees requests and responses. Many weaknesses live only in the browser:

| Weakness | Where it lives | Why an API test misses it |
| --- | --- | --- |
| DOM-based XSS | Page script moves URL or message data into HTML | The server never sees the payload (it is in the hash or a message) |
| Prototype pollution | Page script merges URL parameters into objects | Only the page's JavaScript is affected |
| Clickjacking | The page can be framed by another site | A missing header is a hint; only framing the page proves it |
| `postMessage` without an origin check | A message listener trusts any sender | No HTTP request is involved |
| Tokens and personal data in browser storage | `localStorage`, IndexedDB, URLs | Not in any API response |
| Data sent to third parties | Analytics and ad scripts carry emails, IDs, tokens | Requests to other companies' hosts |
| Secrets and hidden routes in bundles | JavaScript files the page loads | Never called during the journey |
| Client-only access checks | `if (user.role === 'admin')` in a component | The UI hides the button; the server may not check |
| Session handling | Cookie rotation at sign-in, storage left after sign-out | Needs a browser and a journey |

Code written by assistants makes the same mistakes again and again: `dangerouslySetInnerHTML` or `v-html` with
user or markdown content, tokens in `localStorage`, server secrets shipped through `NEXT_PUBLIC_` or `VITE_`
variables, a Supabase `service_role` key in the bundle, admin checks only in components, and an open redirect in a
sign-in page's `?next=` parameter.

## 2. Two places, two rules

```mermaid
flowchart LR
  subgraph Real["The tester's own tab (recording)"]
    O["Observe only<br/>CDP + page hooks<br/>nothing is sent"]
  end
  subgraph Ctrl["Controlled browser (companion)"]
    J["Replay the recorded journey<br/>as an identity"] --> P["Probe point<br/>(a step)"] --> M["Inject a harmless marker"] --> D["Detect it in a sink,<br/>a frame or a navigation"]
  end
  O --> F["Findings: suspected or confirmed by observation"]
  D --> G["Findings: confirmed"]
```

| | Real tab | Controlled browser |
| --- | --- | --- |
| Where | The tab the tester records, in their own Chrome | A fresh Playwright context in the companion, one per identity |
| What it may do | Observe: traffic, storage, scripts, DOM, browser-reported issues | Replay the journey, change URLs, send messages, frame the page |
| Safety class | `observe` only | `replay_read`, `replay_write`, `probe`, under a ticket |
| Environment | Any, including production | Verified target; probes on disposable environments only |
| Why | Zero setup, no risk, works where the tester already is | Proof: a marker that reaches a sink is a confirmed finding |

The real tab never receives a probe. A tester's own session, data and browser are never used for anything but
watching.

**The journey is the advantage.** A crawler reaches the pages it can find from links. Bhramastra replays the
recorded journey (signed in, cart filled, step 3 of a form) and probes the page in exactly that state, as each
identity.

## 3. What it uses

| Mechanism | Gives | Real tab | Controlled |
| --- | --- | --- | --- |
| CDP `Network` | Every request and response, with cookies, bodies within caps | ✓ | ✓ |
| CDP `Audits` | Issues Chrome reports itself: CSP violations, mixed content, cookie problems, CORS, deprecated APIs | ✓ | ✓ |
| CDP `Debugger.scriptParsed` + `getScriptSource` | Every script the page ran, including inline and `eval` code, with its source map URL | ✓ | ✓ |
| CDP `DOMSnapshot` | Forms, iframes, inline handlers, links with their attributes | ✓ | ✓ |
| CDP `DOMStorage`, `IndexedDB`, `Storage.getCookies` | What the app keeps in the browser | ✓ (read) | ✓ |
| CDP `Target.setAutoAttach` (flatten) | Iframes and workers of the page, so their traffic is not missed | ✓ | ✓ |
| CDP `Runtime.evaluate` | Read state, such as `Object.prototype` after a probe | — | ✓ |
| Page hooks (security module of the C4 loader) | Which values reach dangerous sinks; message listeners; storage writes | Main-world content script | `Page.addScriptToEvaluateOnNewDocument` |
| Bundle analysis (`sec-core/client/bundle`) | Secrets, hidden endpoints and routes, client-side role checks, library versions | ✓ | ✓ |
| Journey replay to a step | The page in the right state, as an identity | — | ✓ |
| Data | OSV (and retire.js signatures) for library versions, CSP evaluator rules | Bundled, updated with releases | Same |

Page hooks load before the page's own scripts. A main-world content script and a CDP init script both run outside
the page's CSP, so a strict CSP does not block them.

## 4. Page hooks

Security's hooks are one module, `packages/sec-core/src/client/hooks/`, of the platform's page hook loader (C4,
[browser platform §5](../BrowserPlatform/README.md#5-c4-page-hook-library)), which loads it in both places. Like the
[network tracker](../../src/collector/networkTracker.ts), it never throws and reports through a DOM `CustomEvent`
whose name changes per page load.

| Hook | What it records |
| --- | --- |
| Sinks: `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write(ln)`, `eval`, `Function`, string `setTimeout` and `setInterval`, `location` and `location.href` assignment, `window.open`, `src` and `href` set to `javascript:` | The sink, a stack (first-party script and line), and whether the value contains a value from a source or a marker |
| Sources: `location.*`, `document.referrer`, `window.name`, `postMessage` data, `document.cookie` reads | Values seen, kept in a short in-memory list for matching (real tab), or the marker (controlled) |
| `addEventListener('message')` | The listener's script location, and whether the handler reads `event.origin` during a test message |
| `localStorage`, `sessionStorage`, `indexedDB` writes, `document.cookie` writes | Keys and value shapes (token-like, email-like, JWT), never full values in reports |
| `console.*` | Count of messages holding token-like or email-like text |

**Two modes.** In the real tab the hooks only match: a value from `location` that shows up in an `innerHTML` call
is a `suspected` finding. In the controlled browser they look for the run's marker, and a marker in a sink is
`confirmed`.

**The page is hostile.** A page can fake hook events or replace prototypes before the hooks. So hook reports are
never enough to confirm on their own in the real tab, and a confirmation in the controlled browser also needs the
marker, a value the page cannot guess (random per probe).

## 5. Bundle analysis

Scripts come from CDP (`Debugger.getScriptSource`) and from fetching the URLs the page loaded. Source maps are
fetched only when the page referenced them. Steps:

1. **Parse** with a JavaScript parser (acorn, in a worker, with a size cap of 5 MB per file and a time cap).
2. **Secrets**: provider patterns (Stripe `sk_live_`, AWS, Google, OpenAI-style keys, GitHub tokens, Twilio,
   SendGrid, private keys) plus entropy for long string literals. A Supabase key is decoded (it is a JWT): role
   `service_role` in a page is **Critical**; `anon` is expected and only feeds the backend-as-a-service checks.
3. **Endpoints and routes**: string literals and template literals that look like paths (`/api/…`, `fetch(\`…\`)`,
   router definitions). They join the inventory as `source: bundle`, so the access-control matrix can try endpoints
   the journey never called.

   An endpoint nobody has called is unknown, and badly written apps sometimes change data on a `GET` (for example
   `GET /api/users/5/delete` or `GET /api/cron/run`). So a bundle-only endpoint is tried with `GET` or `HEAD` only,
   once per identity, within budget, and on **production** only when it passes the **safe-read filter**:
   - no action word in the path: `delete`, `remove`, `destroy`, `reset`, `purge`, `logout`, `signout`, `cancel`,
     `approve`, `reject`, `send`, `notify`, `email`, `sms`, `pay`, `charge`, `refund`, `transfer`, `run`, `trigger`,
     `cron`, `job`, `sync`, `import`, `export`, `migrate`, `seed`, `webhook`, `callback`, `unsubscribe`, `confirm`,
     `verify`, `activate`, `toggle`, `enable`, `disable`, `upload`, `generate`;
   - no query parameter that the bundle builds and Bhramastra would have to guess, except an identifier the owner
     identity really has;
   - not on the deny list, and not a path the bundle calls only with `POST`, `PUT`, `PATCH` or `DELETE`.

   Endpoints that fail the filter are listed in coverage as "waiting for a staging environment" and tried there. The
   filter is a list in `sec-core`, tested like any rule, and admins can add words per target.
4. **Client-side role checks**: comparisons of `role`, `isAdmin`, `permissions` near route or component definitions.
   Each one names the routes it guards; those routes become "function-level" candidates for the matrix, sent as a
   lower role.
5. **Libraries**: version banners and known signatures, matched against OSV. Only versions that are certain are
   reported.
6. **Source maps** that load publicly: a Low finding on production, Info elsewhere. They also make findings point to
   the original file and line.

This is where client and API testing meet: the bundle tells the API side which endpoints exist and which ones the
UI guards, and the API side tests whether the server guards them too.

## 6. Controlled browser

### Journey replay to a probe point

Today the companion replays a recording by turning it into one Playwright spec and running it whole
([server/scan/replay.ts](../../server/scan/replay.ts)). Probing needs a step-level driver (prerequisite **C3** in the
[roadmap](./04-roadmap-and-work-plan.md#2-build-first-what-the-security-module-needs)):

```ts
interface JourneyDriver {
  open(identity: IdentityRef, opts: { initScripts: string[]; capture: CaptureOptions }): Promise<BrowserSession>;
  runTo(session: BrowserSession, stepIndex: number, signal: AbortSignal): Promise<StepState>;  // stops after the step
  snapshot(session: BrowserSession): Promise<PageState>;          // URL, storage, cookies, DOM snapshot
  close(session: BrowserSession): Promise<void>;
}
```

Identities sign in with the companion's existing saved logins ([AuthStore and LoginOnceManager](../../server/scan/suite/auth.ts)),
one storage state per identity, kept in `~/.bhramastra/auth` with the existing file permissions.

### Probe points and injection

A probe point is a recorded step where the page has inputs worth testing. For each one the run builds injections:

| Injection point | How the marker is delivered |
| --- | --- |
| URL query parameters the page reads | Reload the step's URL with the parameter set to the marker |
| URL hash | Navigate to `#marker` and variants (`#/route?x=marker`) |
| `document.referrer` | Arrive from a page on the run's test origin whose URL holds the marker |
| `window.name` | Set from the opener page, then navigate |
| `postMessage` | A test frame or opener on the run's own origin sends structured and string messages with the marker |
| Form fields of the step | Fill with the marker instead of the recorded value (disposable environments only, it may save) |
| Storage keys the page reads | Write the marker into the key, reload |

**Markers are harmless.** A marker is a random string with characters that break out of HTML and JavaScript
contexts but run nothing, for example `bhr7x9q"'<bhr7x9q>`. Bhramastra never sends a working exploit, never runs
`alert`, and never sends data out of the page. The test origin is a page the companion serves on loopback.

### Detection

| Signal | Means |
| --- | --- |
| A hook reports the marker inside a sink argument | DOM XSS path confirmed (the sink and the script line are in the evidence) |
| The marker appears as an element or attribute in a DOM snapshot | Markup injection confirmed |
| `Object.prototype` has the marker's property after `?__proto__[bhr…]=1` or `?constructor[prototype][bhr…]=1` | Prototype pollution confirmed |
| The page renders inside a frame on the test origin (frame size, a visible element) | Clickjacking confirmed |
| A navigation to the marker host follows `?next=`, `?redirect=` and similar | Client-side open redirect confirmed |
| A message from the test origin changes state or reaches a sink | Missing origin check confirmed |

## 7. Check catalogue

| ID | Check | Class | Where | Confirmed by | Phase |
| --- | --- | --- | --- | --- | --- |
| `client.bundle.secret` | Secrets in scripts; Supabase `service_role` key | observe | Both | Pattern and decoding; Critical for `service_role` | S1 |
| `client.bundle.sourcemap` | Public source maps | observe | Both | The map loads | S1 |
| `client.bundle.library` | Known-vulnerable library versions | observe | Both | Exact version match in OSV | S1 |
| `client.bundle.endpoints` | Hidden endpoints and routes into the inventory | observe | Both | (Feeds other checks) | S1 |
| `client.bundle.rolecheck` | Routes guarded only in the UI, as matrix candidates | observe → replay_read | Both, then matrix | The matrix result | S1, S2 |
| `client.storage.tokens` | Session tokens or personal data in `localStorage`, IndexedDB, URLs | observe | Both | Seen in storage | S1 |
| `client.thirdparty.leak` | Owner markers (email, user ID) or tokens in requests to third-party hosts | observe | Both | Seen in a third-party request | S1 (tokens), S2 (owner markers) |
| `client.thirdparty.inventory` | Third-party scripts, without integrity, and new ones since the last run | observe | Both | Diff between runs | S1 |
| `client.csp.quality` | CSP that allows inline script, wildcards or known bypass hosts | observe | Both | CSP evaluator rules | S1 |
| `client.forms` | Password fields over HTTP, forms posting to HTTP, missing anti-CSRF token on state-changing forms (hint) | observe | Both | DOM snapshot | S1 |
| `client.dom.sink` | Source data reaching a sink | observe (suspected) → probe | Real tab, then controlled | Marker in sink | S1 (suspected), S3 (confirmed) |
| `client.session.fixation` | Session cookie unchanged across sign-in | replay_read | Controlled | Cookies before and after sign-in | S2 |
| `client.session.logout` | After sign-out: old token still accepted, storage not cleared | replay_read | Controlled | Replay the old token; read storage | S2 |
| `client.session.cache` | Signed-in pages served from cache after sign-out (`Cache-Control`) | replay_read | Controlled | Back navigation shows private data | S2 |
| `client.clickjacking` | Page can be framed by another origin | probe | Controlled | Renders inside the test frame | S3 |
| `client.dom.xss` | DOM XSS through URL, hash, referrer, `window.name`, storage | probe | Controlled | Marker in sink or DOM | S3 |
| `client.proto` | Prototype pollution through the URL | probe | Controlled | `Object.prototype` has the marker | S3 |
| `client.postmessage` | Listener without origin check | probe | Controlled | Test-origin message has an effect | S3 |
| `client.redirect` | Open redirect in sign-in and other `?next=` flows | probe | Controlled | Navigation to the marker host | S3 |
| `client.csrf` | State-changing request accepted from another site (no token, cookie `SameSite` too loose, no `Origin` check) | replay_write | Controlled + Node | Replay from the test origin without the token changes state | S3 |

## 8. Contracts added

```ts
interface ClientSignal {                                   // from hooks; untrusted
  kind: 'sink' | 'message_listener' | 'storage_write' | 'console';
  sink?: string; script?: { url: string; line: number; column: number };
  matched?: { source: string } | { marker: string }; at: number; frameUrl: string;
}
interface ScriptAsset {
  url: string; sha256: string; bytes: number; sourceMapUrl?: string; thirdParty: boolean;
  integrity?: string; libraries: { name: string; version: string }[];
}
interface ProbePoint { recordingId: string; stepIndex: number; url: string; injections: InjectionKind[] }
type InjectionKind = 'query' | 'hash' | 'referrer' | 'window_name' | 'post_message' | 'form_field' | 'storage';
interface MarkerSpec { value: string; probeId: string }      // random per probe; part of the ticket's run
```

Client findings use the same `FindingDraft`. The fingerprint's `location` for a client finding is the sink and the
script's URL path without its hash (`innerHTML@/assets/app.js`), so a rebuilt bundle does not create a new finding.

## 9. Safety rules for client tests

- Probes run only in the controlled browser, under a ticket, on a verified target, on a disposable environment.
- Markers are inert strings. No exploit code, no `alert`, no outbound requests to anything but the companion's
  loopback test origin.
- The test origin is served by the companion on `127.0.0.1` with a random port and path per run.
- Form-field and CSRF probes may save data, so they are `replay_write` and use canary objects where possible.
- Captured scripts are stored locally by hash, like exchanges, with the same expiry. Source maps are never uploaded.
- A finding's evidence holds the sink name, script URL and line, and a 4 KB excerpt around the marker. Never the
  whole script.

## 10. Limits

- Closed shadow roots hide some DOM from snapshots; hooks still see sink calls inside them.
- Service workers can serve responses from cache; auto-attach sees their own fetches, but a response served from
  their cache shows as such.
- WebAssembly and heavily obfuscated bundles reduce what bundle analysis can say. It reports "not analysed" in
  coverage instead of guessing.
- A journey that fails to replay (changed UI) makes its probe points "not run". Self-healing in replay helps but is
  not trusted for probes: a healed step is reported.
- Firefox and Safari are out of scope; CDP is Chromium only.

## 11. What the first security plan missed

The first version of this folder had client checks only as observation. These gaps are now part of the plan:

| Gap | Now | Phase |
| --- | --- | --- |
| No way to confirm a client weakness; DOM findings stayed "suspected" | Controlled browser with journey replay, probe points and markers (§6) | S3 (needs C3 first) |
| No clickjacking, CSRF or session lifecycle checks | `client.clickjacking`, `client.csrf`, `client.session.*` (§7) | S2, S3 |
| Bundle findings did not reach the API side | Hidden endpoints and client-side role checks feed the inventory and the matrix (§5) | S1, S2 |
| No third-party data leakage or script diff | `client.thirdparty.leak`, `client.thirdparty.inventory` | S1, S2 |
| Safety rules did not cover client probes | §9, and the class rules in [HLD §6](./02-architecture-hld.md#6-safety-model) | S0 |
| Three parts of the extension attach `chrome.debugger` on their own | A shared attach broker (prerequisite C1) | Before S1 |
| Companion replay runs a whole spec; no stop at a step | Step-level journey driver (prerequisite C3) | Before S2 |

## 12. Tests

The planted-bug fixture gets client pages, each with a correct twin ([test strategy §3](./05-test-strategy.md#3-the-planted-bug-fixture)):
DOM XSS through the hash, prototype pollution through the query, a frameable page, a `postMessage` listener without
an origin check, `?next=` open redirect, tokens in `localStorage`, an analytics call carrying the user's email, a
`service_role` key in a bundle, a route guarded only in the UI, a session cookie that survives sign-in, and storage
left after sign-out. The hostile page tests in §7 of the test strategy cover fake hook events.

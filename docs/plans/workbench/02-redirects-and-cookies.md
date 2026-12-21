# 02 Redirects and cookie jar

Size: M. Requirements: WB-EXE-03, WB-EXE-04. Release: R1. Branch: `feature/workbench-redirects-cookies`.

## What exists

- The browser runner sends with `redirect: 'manual'` and `credentials: 'omit'`; a redirect is shown as the response
  and not followed. "Requests go without the browser's cookies" is in the Workbench README.
- `RequestDefinition.settings` in the LLD has `followRedirects` and `maxRedirects`; check
  `packages/api-contracts/src/request.ts` for what is actually in the schema today.
- `CookieStore` is a port in the LLD (§4); no implementation exists. Capabilities has `redirectHops` and `cookieJar`
  flags (WB-EXT-07 adds `cookieHeader`).

## Goal

- **Follow redirects** with the right method rules, a hop limit, credentials dropped on a change of origin, every hop
  shown and every hop checked against destination approval.
- **Cookie jar** per environment (profile), viewable and clearable, filled from `Set-Cookie` and sent as `Cookie`.

## Non-goals

Using the browser's own cookies (stays off; a different feature: Browser platform C5 session export), HTTP cache,
cookie jars shared with teammates.

## Design decisions

1. **Redirect engine in `packages/api-core`** (`redirects.ts`), pure, with the transport port doing one hop at a time.
   Rules: 301/302 on POST become GET without body; 303 always GET; 307/308 keep method and body (a streamed body that
   cannot be replayed stops with an error); default limit 10, setting `maxRedirects` 0 to 20.
2. **On a change of origin** drop `Authorization`, `Cookie` and any header the request marked as credential; a
   scheme downgrade (https to http) is refused unless the request opted in.
3. **Every hop passes the destination approval** of the person. An unapproved hop pauses with the same approval window
   the first send uses, or stops with `config_error redirect_not_approved` in the companion/cloud runners (no window).
4. **Emit one `redirect` event per hop** (already in `ExecutionEvent`): status, `Location`, method after, headers
   dropped. The response viewer gets a **Redirects** tab.
5. **Cookie jar** lives on the runner side. In the extension it is kept in `chrome.storage.session` (memory only, gone
   when the browser closes), keyed by user, workspace and profile name. Domain, path, Secure, SameSite, Expires and
   `Max-Age` are honoured; public-suffix rules use a small bundled list, never the network. A "Remember cookies"
   option on disk can come later.
6. A jar's cookie values are secrets for logging: masked in history and "request as sent", shown only in the jar
   viewer behind a reveal click.
7. The browser cannot read `Set-Cookie` from Fetch. **Spike S3 first** (`docs/Workbench/06-test-strategy-stlc.md`
   mentions it; ADR-003 records the result): use `chrome.webRequest.onHeadersReceived` (extraHeaders) for the
   extension's own requests to read `Set-Cookie`, and `declarativeNetRequest` to set `Cookie`. If this needs a new
   permission, stop and ask. The companion and cloud runners do not have this limit (plan 08).

## Slices

1. **Spike (half a day):** write the result into `docs/Workbench/spikes/s3-cookies.md`: can the extension read
   `Set-Cookie` and set `Cookie` on its own fetches without new warnings? Decide with a person.
2. **Engine:** `redirects.ts` with a table-driven test of every status and method; `cookieJar.ts` (parse, match,
   expire, serialise) with RFC 6265 cases.
3. **Contracts:** `settings.followRedirects`, `settings.maxRedirects`; the `redirect` event payload; capabilities
   `cookieJar: true` for the browser runner when the spike allows it.
4. **Runner:** use the engine in `browserRunner.ts`; fixture routes for chains, loops, cross-origin and downgrade
   (`packages/api-testing/src/fixtureServer.ts`).
5. **Console:** Settings section on the request ("Follow redirects", max hops), Redirects tab, **Cookies** drawer per
   profile (list, delete one, clear all) using `@bhramastra/ui`.
6. **Docs.**

## Acceptance

- Given `/r/301-post` redirecting to `/final`, when sending POST with follow on, then the second hop is a GET and the
  Redirects tab lists both hops.
- Given a redirect from `localhost:A` to `localhost:B`, then `Authorization` is not sent to B.
- Given a loop, then the run ends with `too_many_redirects` as a tool-reported error, not as an API answer.
- Given the jar was cleared, then the next request has no `Cookie`.

## Security

Cookie values never reach the Console's logs or Supabase. Canary test on the jar. Redirects to a private address are
fine in the browser runner (it is the person's own network) but are subject to destination approval.

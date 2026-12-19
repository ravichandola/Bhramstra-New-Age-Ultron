# Recording on other sites: design brief

Size: L. Author: architect subagent (read-only). Status: built in `fix/multi-origin-recording`; see "What was built differently" at the end.

## Problem
A recording is tied to the origin it started on (`allowedOrigin`). If the session tab moves to another origin that is not a sign-in or payment page:
- `handleNav` in `src/entrypoints/background.ts` (about lines 583-602) only queues an `external` event and never calls `ensureContentScriptAndState`.
- `isCaptureOrigin` (lines 44-46) makes `BHRAMASTRA_GET_CAPTURE_STATE` answer `recordingId: null` and makes `BHRAMASTRA_CONTENT_ACTION` drop every click from that page (lines 255-262).

Reproduced: record on https://example.com, `page.goto` to en.wikipedia.org/wiki/Talk:Main_Page, click the hamburger and the Talk tab. Only `{kind:'external', origin}` events are queued, no click steps. Recording directly on Wikipedia works. The content script already runs on every http(s) page; the worker refuses it.

## How the parts work today
- **Background.** `LiveCaptureBinding.followOrigins` and `followKinds` are filled only when `flowKindOf(url)` (`src/shared/flowProviders.ts`) says `sign-in` or `payment`. The list keeps only the last 10 (`slice(-10)`), so older entries are silently dropped.
- **Content actions.** Line 281 sets `pageOrigin` and `pageFlow` from the sender tab's origin.
- **Drain.** `src/services/liveSessionService.ts` copies both onto `ActionItem` (`src/types/session.ts` 187-190). The `external` branch adds one `CaptureGap` per origin and kind, sets `externalOrigin` on the step that caused the departure (within 10 s), or else records an unreplayable "Leave app for X" step.
- **Test cases.** `pageOrigin` reaches `planTestCase` and the exporter unchanged. `src/testcase/pages.ts:87` skips page checks for `pageOrigin` steps. `src/elements/link.ts:149` keys shared elements by `pageOrigin ?? session.origin`.

## How replay and export treat other origins today
- One code path: companion replay (`server/scan/replay.ts`), regression spec (`src/regression/spec.ts`) and CI export (`src/regression/ciExport.ts`) all use `buildPlaywrightSpec` in `src/services/exportService.ts`. One exporter change covers all three.
- Uncaused navigation: `page.goto(`${BASE_URL}${route}`)` with no origin. A step recorded on site B would open BASE_URL + B's path (wrong).
- Caused navigation: `waitForURL(urlMatcher(route))` checks the path only.
- `returning = !!prev.pageOrigin || ...` treats any step with `pageOrigin` as a provider and waits 60 s.
- Passwords: `typesOwnPassword` and `ciEnv.testCaseSecrets` treat any `pageOrigin` as a provider.
- Clicks on another site already replay (locators are frame-relative, Playwright follows the page).
- Locators: the exact frame-origin match (commit 7d86539) only concerns cross-origin iframes. No change needed.
- Companion gate `originError` (`server/scan/companion.ts`) checks only the start origin.

## Goals and non-goals
Goals:
- During a recording, the session tab (and its popups) keeps recording on any http(s) origin it reaches.
- Replay, regression and CI start on A, go to B and run B's steps. A single-origin recording exports byte-for-byte as today.
- The user sees which other sites are recorded, can stop any one, and can turn the behaviour off.

Non-goals: tabs the session did not open; saved logins for other sites; the 5xx safety net for other sites; a block list of sensitive sites.

## Constraints and assumptions
- All new state lives in the existing `bhramastra:liveCapture` binding (storage), written through one serialised `updateBinding(fn)` chain.
- No new permissions (host permissions already cover http/https).
- Assumption: on by default (open question 1). Popups opened from the session tab count (`registerChildTab`).

## Chosen approach: "followed sites"
Widen the sign-in/payment follow mechanism to ordinary sites with a third kind, `'site'`.

1. New pure module `src/shared/followOrigins.ts`: `MAX_FOLLOWED_ORIGINS = 20`; `isCaptureOrigin` (moved out of background); `decideFollow({url, origin, binding, recordOtherSites, flowOf})` returning `{follow: 'sign-in'|'payment'|'site'}` or `{follow: null, reason: 'off'|'skipped'|'limit'}`; `withFollowed`; `pageKeyOf(origin, allowedOrigin, route)`. Providers always followed, followed stay followed, `skipOrigins` never followed, when full the result is `limit` and nothing is evicted.
2. `classifyNavigation` takes `captureOrigins` and `tabTopIsApp`: frames of the app or followed sites are ignored; third-party frames are reported only while the tab's top page is the app.
3. `handleNav`: on a main-frame commit to another origin, read prefs from storage, call `decideFollow`. For `'site'`: update binding on first follow and queue `external` with `followed: 'site'`; run the captured-page branch (navigation action with `pageOrigin`, `pageFlow: 'site'`, label `Navigate to <host><route>`); call `ensureContentScriptAndState`. New `tabOrigins[tabId]`; `onActivated` uses `isCaptureOrigin`; `lastNavRecord` moves into the binding as `lastNav`. When the decision is off/skipped/limit: today's `external` event plus a reason.
4. Content actions: no change; `pageFlow` becomes `'site'` through `followKinds`.
5. Drain: for `external` with `followed`, one gap per origin ("Also recording on X (another site). Its steps replay there."), `externalOrigin` on the causing step, never a "Leave app" step. For unfollowed `external`, today's text plus the reason (for `off`: "Turn on Keep recording on other sites in Record settings.").
6. Exporter: helpers `isProviderPage(a) = !!a.pageOrigin && a.pageFlow !== 'site'`, `pageOriginOf`, `safeOrigin`. Navigation with `pageOrigin` becomes `page.goto(origin + route)`. `waitForURL` adds an origin check only when the step's origin differs from the previous step's. `returning` and `signInBlocks` use `isProviderPage`. A navigation followed within 3 s by another with no user step between becomes a comment. Steps on a followed site get a "Runs on X, another site" warning. A password typed on a followed site turns `trace: 'off'`, reads `PARAM_n` only, never `BH_STEP_PASS`. `ciEnv` uses `!isProviderPage(a)`.
7. Panel: new `src/features/overview/FollowedSitesStrip.tsx` (live phase only) listing followed sites, each with "Stop recording there" (message `BHRAMASTRA_UNFOLLOW_ORIGIN` through `LiveSessionService.unfollowOrigin`; applies to `'site'` only). `ExternalOriginBanner` lists only non-followed gaps. `RecordSettings` gets a second `Switch`, "Keep recording when the tab goes to another site" (`recordOtherSites`). All UI from `@bhramastra/ui`, existing tokens.

## Alternatives rejected
| Option | Why not |
| --- | --- |
| Only a clearer warning | Does not solve the report. Kept as the behaviour when the setting is off, with better text. |
| Consent prompt for every new site | Appears after the click; clicks before the answer are lost; friction for no real protection. |
| Per-environment allowlist | Setup before recording; fails on the unplanned hop. Could be a team policy later. |
| Treat every origin as the app | Breaks provider logic, safety net, page checks, element keys. |
| New top-level `origin` on `ActionItem` | Duplicates `pageOrigin`; every consumer needs a migration. |

## Data and interfaces (no Supabase or schema change)
- `ActionItem.pageFlow?: 'sign-in' | 'payment' | 'site'` (and on `LiveCapturedActionPayload`).
- `LiveCaptureBinding`: `followKinds` gains `'site'`; new optional `skipOrigins`, `tabOrigins`, `lastNav`. Same storage key; missing fields mean today's behaviour.
- `PendingLiveEvent` `external`: plus `followed?` and `reason?`.
- `CaptureGap`: plus `followed?: boolean`.
- `RecorderPrefs`: plus `recordOtherSites?: boolean` (`!== false` is on). `saveRecorderPrefs` currently overwrites the whole object; it must merge with the stored value, and `parseRecorderPrefs` must read both keys.
- New message `BHRAMASTRA_UNFOLLOW_ORIGIN {recordingId, origin}`: accepted only from the panel (no `sender.tab`) and only for the binding's `recordingId`.
- Old recordings export the same; a binding written by the old version keeps working mid-recording.

## Failure modes
- Worker restart: all state in the binding; an in-flight write is lost as any write is today.
- Recorder asks before the follow is saved: `ensureContentScriptAndState` runs after the write and pushes `SET_RECORDING`.
- Rapid origin hopping: serialised `updateBinding`; 20 slots, no eviction; when full the next site gets a warning; redirect hops become comments in replay.
- Popups and new tabs: `registerChildTab`; exporter's `sourceTabId` mapping already switches pages.
- iframes inside B are recorded; third-party frame notices only on app pages.
- Redirect back to A: shows as a "Navigate to /x" step; caused returns wait with an origin check, uncaused open BASE_URL.
- Pause, resume, stop: unchanged.
- Malformed synced `pageOrigin`: `safeOrigin` rejects it, warning comment; values only enter the spec through `JSON.stringify`.
- Bot-guarded hosts: already handled by `isBotGuardedHost`.

## Security and privacy
- Recorded: only the session tab and its popups, only while recording, only after the user went there, only http(s). Passwords never stored; typed values go through `sanitizeDiagnosticText` and secret classification; routes through `formatNavigationRoute`; same upload redaction.
- Nothing new is read (no cookies or credentials).
- Origins and routes of other sites now appear in synced recordings. `docs/privacy-policy.md` must say so.
- Companion gate stays on the start origin.

## Testing
Unit: `followOrigins.test.ts` (providers always, sites on/off, `skipOrigins`, 21st gives `limit`, `pageKeyOf`, `isCaptureOrigin`); `classifyNavigation.test.ts`; `recorderPrefs.test.ts` (both keys, merge on save); `liveFollowedSite.test.ts`; `exportSites.test.ts` (single-origin golden unchanged, `goto(origin + route)`, `waitForURL` origin check, return to app, no 60 s wait after a site step, `signInBlocks`, malformed origin, hop collapse, site password); `ciEnv.test.ts` site-password case. Components: `FollowedSitesStrip`, `ExternalOriginBanner`, `RecordSettings`.
E2E: extend `e2e/external-origin-capture.spec.ts` (app on 127.0.0.1, site on localhost, a third origin): goto site, click, check `pageOrigin`/`pageFlow:'site'`; with `recordOtherSites:false` only `external`; replay journey in the style of `failure-scenarios.spec.ts`.
Manual: the Wikipedia repro, the strip, Stop there, a companion replay.

## Slices and rollback
1. Exporter and CI read `'site'` steps (synthetic data, no user-visible change).
2. Recording on other sites, off by default, no UI (`followOrigins.ts`, `classifyNavigation`, `handleNav`, drain gaps, prefs merge fix, capture E2E).
3. Panel and default on (strip, unfollow message, switch, `ActionRow` badge, banner split, privacy policy and docs).
4. Redirect-hop collapse, quieter third-party frame notices, replay E2E.
5. Optional: per-site environment overrides in CI export.

Rollback: set the default back to off (one line) or revert slices 3 and 2. Do not revert slice 1 once recordings with `'site'` exist.

## Open decisions
1. Default on or off? Recommended: on.
2. With CI BASE_URL on another environment, should other sites follow? Recommended: no, they stay at the recorded address.
3. Should the companion require other sites on the allowed list? Recommended: no.
4. Block sensitive sites by default? Recommended: no deny list in this version.

Known limitation to document: a password typed on another site is supplied as `PARAM_n`, which has no input in the companion today.

## What was built differently
Checked against the code and reviewed after building:
- The brief assumed a serialised `updateBinding`. It did not exist; it was added in `background.ts`, and every write to the live-capture binding on the recording path now goes through it.
- The follow state is `followOrigins`, `followKinds` and `skipOrigins` in the binding. `tabOrigins` was not added: Stop asks `chrome.tabs.get` for each session tab. `lastNavRecord` stays a module variable, so its duplicate-navigation guard is lost when the worker restarts (the same as before this change).
- The step that caused a move to a followed site does not get `externalOrigin`. That field means "left the app, not captured" and would add the wrong warnings; the navigation step on the site records the move instead.
- A followed site's stopped state is a structured field on the gap (`stoppedOrigin`), not its wording.
- Frames: third-party frames are reported only while the tab is on the app; a followed site's own frames are ignored.
- Other sites' load-time metrics are not recorded, so they do not mix into the app's performance summary.
- Stopping a site is allowed only from the extension's own pages, for the running recording, and only for ordinary sites.

Not done (follow-ups):
- The text when a site is not followed does not yet say why (setting off, site limit reached, or stopped).
- Stop gives no feedback until the next refresh of the panel; the button stays clickable for a moment.
- `OverviewTab` calls `liveSessionService` directly; in mock mode (no `chrome`) Stop would reject.
- A password typed on another site is supplied as `PARAM_n`, which the companion has no input for.

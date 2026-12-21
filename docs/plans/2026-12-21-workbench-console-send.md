# Console Send for the API Workbench

Size L (extension messaging, a security boundary). Decided 2026-12-21. Context: [API Workbench](../Workbench/README.md).

## Problem

Members can draft and preview a request in the Console but cannot send it. They need to send it through their own
extension, which reaches localhost, VPN and staging hosts, and see the response. No Bhramastra server is in the path.

## Goals and non-goals

- Send from the Console runs the draft in the extension's browser runner. The Console shows status, headers and a
  redacted body preview, or an outcome-specific error.
- The first send to a new origin waits for approval in the extension's own window. A compromised Console cannot approve.
- Cancel works, and so does closing the tab. A worker restart never leaves the Console waiting forever.
- Not in this change: secrets or auth other than `none`, redirect following, cookies, multipart or file bodies, saved
  requests, history, cloud or companion runners, timing phases.

## Decisions

1. **Protocol.** One streaming port per execution (`runtime.connect`), not a one-shot message. A port carries the
   approval wait, several events, cancel, keep-alive pings and disconnect detection. Messages share protocol
   version 1 (the hello bridge has not shipped). All schemas are `strictObject`; each side ignores other `executionId`s.
   - Console to extension: `EXECUTE` (executionId, userId, workspaceId, definition, variables), `CANCEL`, `PING` every 10 s.
   - Extension to Console: `STATE` (`approval_required` / `approved`, origin), `EVENT` (a runner event), `REFUSED` (reason).
2. **Destination approval** lives in the extension, per account and origin, kept until removed.
   - Store: `chrome.storage.local`, key `bhramastra:workbench:destinations`, origins only (never a path or query),
     at most 500 items, only the worker writes. Malformed data counts as empty.
   - Prompt: one pending slot in `chrome.storage.session`, an extension popup page (not web accessible), 120 s timeout.
     Closing the window is a denial. A second prompt gets `approval_busy`. The decision message must come from the
     approval page's own URL.
   - Approval runs before `execute`, so the human wait does not count against the request deadline.
3. **Checks at dispatch.** Sender origin, top frame and active document; version; schema; then same user, membership
   with sign-in allowed, Workbench switch on, user again. Checked again after any approval wait. The approval lookup
   uses the extension session's user, never the Console's claim. If the checks cannot run, Send fails closed
   (`check_failed`).
4. **What crosses.** A narrowed definition: `auth` is `none`; body is `none`, `raw` or `urlencoded`; URL at most
   8 KiB; at most 100 query and 100 header rows; keys at most 256 and values at most 8 KiB characters; at most 100
   variables of at most 64 KiB; body text at most 2 MiB; timeouts capped at connect 10 s, headers 60 s, total 120 s.
   No secret, credential or cookie crosses. Back to the Console only redacted runner events (at most 2 MiB).
5. **Lifetime.** The Console's ping keeps the MV3 worker alive. The worker holds at most 4 executions in memory (a
   deliberate exception to "state in storage": they die with their ports). A disconnect before the final event shows
   as interrupted and is never resent. The Console has a watchdog of 120 s + total timeout + 10 s.
6. **Console UI.** `Send` next to `Validate request`; `Cancel` while sending; progress states; a response viewer
   with status, time, size, warnings, ordered headers and the body as text (never rendered HTML).

## Alternatives rejected

- One-shot `sendMessage` returning the whole result: no cancel, no progress, no keep-alive.
- Approval inside `checkDestination`: the total deadline would cover the human wait.
- Approval in the Console: Console XSS could approve (ADR-002).
- Approval in the side panel: `sidePanel.open` needs a user gesture.

## Failure modes

| Case | Result |
| --- | --- |
| Worker restarts mid-request | "The extension stopped before the request finished. It may have reached the API." A given approval is kept. |
| Console tab closed or reloaded | Port disconnects, request aborted, pending approval cleared |
| Extension missing or too old | `unavailable`, or "update the extension" |
| Signed out, other account, switch off | `REFUSED` with the hello statuses |
| Supabase unreachable | `check_failed` |
| Redirect | `response_unavailable opaque_redirect`, explained |
| Two tabs need approval | The second gets `approval_busy` |

## Security

A script running in the Console (XSS) can send to origins already approved, with any method and body. This is accepted
as in ADR-002 and reduced by the strict CSP, per-origin approval and `credentials: 'omit'`. A credential typed into a
header is the person's choice; the runner redacts it wherever it reappears in the response. Update `docs/store/permissions.md`
and the privacy policy.

## Testing

Unit tests for every slice (contract limits, approvals store, prompt, `executeBridge` branches, Console client, reducer,
editor and viewer), plus a canary test that an echoed `Authorization` value never reaches a posted message. No database
change. Manual in Chrome with `WXT_WORKBENCH_BRIDGE=1`: approval window and its close, persistence across restart,
stopping the worker during approval and a slow response, a 90 s endpoint, localhost and LAN targets, reload mid-send.

## Rollout and rollback

Send shows only when the extension is configured and the workspace switch is on; the extension handlers register only
in bridge builds. Rollback: revert the Console slices; the extension handler and stored approvals are inert.

## Slices

1. Bridge messages for sending a request (contracts)
2. Share the extension's sender and access checks
3. Remember approved destinations per account
4. Ask in an extension window before a new destination
5. Run Console requests in the extension
6. Console client for sending through the extension
7. Send from the editor with progress and cancel
8. Show the response in the Console
9. Review and remove approved destinations in the extension

# 02 Debugger attach broker (C1)

Size: L. Release: P1. Branch: `feature/platform-debugger-broker`. Needs spike SP6. Security review required.

## What exists

- `src/agent/diagnosticsSession.ts` (AI Tester) and `src/scan/browserCdpTelemetry.ts` (in-Chrome Deep scan) each call
  `chrome.debugger.attach`; a second attach to the same tab fails.
- `src/scan/cdp/transport.ts` defines `CdpTransport` and `createChromeDebuggerTransport`.

## Goal

One attach per tab shared by every feature. Features ask the broker for a **lease**; the broker attaches on the first
and detaches on the last release, and tells every lease when it was lost.

## Non-goals

Capture (plan 03), a UI for debugging, any feature behaviour change.

## Design (from the platform document §4)

```ts
// src/shared/cdp/broker.ts
interface DebuggerBroker { acquire(tabId: number, client: ClientId, opts?: { durable?: boolean }): Promise<CdpLease> }
interface CdpLease {
  transport: CdpTransport;
  release(): Promise<void>;
  onLost(cb: (reason: 'tab_closed' | 'user_cancelled' | 'replaced' | 'worker_restart') => void): void;
}
type ClientId = 'ai_tester' | 'deep_scan' | 'capture' | 'security' | string;
```

Decisions to follow:

1. The first `acquire` attaches (protocol `1.3`), later ones share the attachment; the last `release` detaches.
2. **Domain counting:** each client enables the domains it needs through its lease; the broker counts enables and
   sends `X.disable` only when no client needs it. Domains that cannot be shared (found in SP6) are exclusive:
   a second client gets a clear `DomainBusy` error naming the first client, not silent breakage.
3. **Event fan-out:** the broker listens once to `chrome.debugger.onEvent`, routes by `tabId` and sessionId, and gives
   each lease only events of domains it enabled.
4. **Lost leases:** `chrome.debugger.onDetach` (tab closed or the user pressed Cancel on the bar) notifies every
   lease with the reason. Release after loss is a no-op.
5. **Durable leases** are written to `chrome.storage.session` (tab id, client, domains). On worker start the broker
   re-attaches them and calls `onLost('worker_restart')` first so a capture can mark a gap. Non-durable leases are
   simply gone.
6. A failing attach (`chrome://`, Web Store, another extension's debugger) is a typed error `AttachFailed` with a
   human message, never a thrown crash. No module-level state: the lease table lives in storage-backed state restored
   at start.
7. Keep `createChromeDebuggerTransport`; the broker hands one per lease.

## Slices (one feature moves at a time)

1. Broker core with a fake `chrome.debugger` (`src/shared/cdp/fakeChromeDebugger.ts` for tests). Tests: two clients on
   one tab, release order both ways, domain counting, exclusive domain refusal, user detach, worker restart with a
   durable lease, attach failure.
2. Move **in-Chrome Deep scan** to the broker. Its existing tests pass unchanged; add one that runs it while a second
   lease holds `Network`.
3. Move the **AI Tester** diagnostics to the broker, same rule.
4. A guard test (`src/shared/cdp/noDirectAttach.test.ts`) that fails if any file outside `src/shared/cdp/` calls
   `chrome.debugger.attach`.
5. Docs: short section in [architecture.md](../../architecture.md) and `docs/BrowserPlatform/README.md` status.

## Done when

AI Tester and in-Chrome Deep scan both use the broker, on the same tab at the same time, with all their existing tests
green, and the guard test exists.

# Decision log

Short architecture decision records. A decision changes only by a new record that replaces it. Workbench decisions
(ADR-001 to ADR-012 in the [Workbench log](../Workbench/09-decision-log.md)) apply here too.

| ADR | Decision | Status |
| --- | --- | --- |
| SEC-ADR-001 | Security is a layer on the Workbench engine, not a second engine | Proposed |
| SEC-ADR-002 | Runtime testing only; no source or dependency scanning | Proposed |
| SEC-ADR-003 | Capture traffic with CDP in the browser, not with an intercepting proxy | Proposed, spike SP1 |
| SEC-ADR-004 | Safety classes decide what a check may send | Proposed |
| SEC-ADR-005 | Verified targets and signed tickets for anything above `observe` | Proposed, spike SP5 |
| SEC-ADR-006 | "Confirmed" needs a differential proof; precision before recall | Proposed, spike SP3 |
| SEC-ADR-007 | Raw exchanges stay on the computer; only redacted excerpts are shared | Proposed |
| SEC-ADR-008 | One finding format with a stable fingerprint for every source | Proposed |
| SEC-ADR-009 | A fixed finding becomes a Workbench regression check | Proposed |
| SEC-ADR-010 | Probes, stress and engines run in Node, not in the extension | Proposed |
| SEC-ADR-011 | External engines are optional companion plugins | Proposed, spike SP4 |
| SEC-ADR-012 | Fix prompts come from templates; AI polish only on the device | Proposed |
| SEC-ADR-013 | Enabled per workspace and per person, checked on the server | Proposed |
| SEC-ADR-014 | Users are QA teams and AI-assisted developers, not pentesters | Proposed |
| SEC-ADR-015 | Client probes run only in a controlled browser that replays the journey, confirmed by inert markers | Proposed, spikes SP7, SP8 |
| SEC-ADR-016 | Foundations first: security phases start only behind gates F1–F3 | Accepted (21 Dec 2026) |

## SEC-ADR-001: A layer on the Workbench engine

**Context.** Security checks send HTTP requests with auth, secrets, redirects and limits, which the Workbench
engine already does in every runner.
**Decision.** Every security request goes through `packages/api-core` via one `send()` function in `sec-core`. The
Workbench leaves room for this with the asks W1–W10.
**Consequences.** Secrets, the destination guard, redaction, capabilities and the four runners come for free.
Security depends on the Workbench's release order. A Workbench change to `ExecuteInput` or the assertion registry
needs a security review.

## SEC-ADR-002: Runtime only

**Context.** Code and dependency scanners are mature and many teams have them. Bhramastra's knowledge of journeys,
accounts and APIs helps only at runtime.
**Decision.** Test the running application. Do not scan repositories.
**Consequences.** Works on any stack and any code author. Hallucinated packages and secrets in Git are out of scope;
SARIF import may bring other tools' results in later.

## SEC-ADR-003: CDP capture

**Context.** An intercepting proxy needs a trusted root certificate on the tester's computer and changes how the
browser connects. The extension already holds the `debugger` permission and Deep scan already uses CDP.
**Decision.** Capture with `chrome.debugger` in the recorded tabs, opt-in per recording. Proxies are used only by
engines inside the companion.
**Consequences.** No certificates, real HTTPS, bodies available. Chrome shows its debugging bar while capture runs.
Only Chromium browsers.

## SEC-ADR-004: Safety classes

**Context.** The same tool must be safe on production and thorough on a throwaway environment.
**Decision.** Every check declares one of `observe`, `replay_read`, `replay_write`, `probe`, `stress`. The environment
kind sets the highest class allowed; production allows `observe` and `replay_read`.
**Consequences.** Users choose a preset, not a list of risky options. A new check cannot run until it declares its
class, and the scope guard enforces it.

## SEC-ADR-005: Verified targets and tickets

**Context.** A tool that replays and probes can be pointed at someone else's site.
**Decision.** Hosts are verified by DNS TXT or a well-known file (loopback is verified; private addresses need an
admin's acknowledgement). A customer who cannot change DNS or files gets an admin allowlist entry with a reason and a
one-year expiry, logged (decided 21 December 2026). Runs above `observe` hold a 15-minute ticket signed by the backend, refreshed while running.
**Consequences.** One more setup step per target. Pause works within minutes. Local enforcement stops mistakes, not a
determined user; the cloud enforces fully.

## SEC-ADR-006: Differential proof

**Context.** Teams without security staff stop trusting a tool after a few wrong findings. A 200 response is not a
leak: many apps answer 200 with "not found".
**Decision.** A finding is `confirmed` only when two responses prove it (for example, another identity's response
holds the owner's markers with the same structure), or a reproduction passes. Anything weaker is `likely` or
`suspected`, and suspected stays in a review queue.
**Consequences.** Some real bugs show only as suspected. The precision gate runs on every merge.

## SEC-ADR-007: Raw exchanges stay local

**Context.** Exchanges hold session tokens and personal data.
**Decision.** Exchanges live in Dexie on the tester's computer with a 14-day expiry. Findings carry redacted excerpts
of at most 4 KB, plus the hash of the full evidence.
**Consequences.** A teammate cannot open the full exchange from the console; they re-run the reproduction. Privacy
policy wording changes before S1.

## SEC-ADR-008: One finding format

**Decision.** Native checks, Deep scan, engines, manual entries and imports all produce `FindingDraft`, merged by a
fingerprint built from the check, the endpoint template, the location and the role pair.
**Consequences.** Duplicates collapse; history follows a weakness across runs and tools.

## SEC-ADR-009: Findings become regression checks

**Context.** The most common security regression is a fixed bug that comes back, and AI-assisted code makes that
more likely.
**Decision.** A confirmed finding can become a Workbench suite step that sends as the right identity and asserts the
secure behaviour, approved like any suite and run in CI.
**Consequences.** Security regressions use the Workbench's runs, approval and CLI. The Workbench needs identity per
step (W5) and open assertions (W4).

## SEC-ADR-010: Heavy work in Node

**Context.** The MV3 service worker can stop at any moment, and the browser cannot set some headers or send many
requests at once.
**Decision.** The extension does capture, `observe` and `replay_read`. `replay_write`, `probe`, `stress` and engines run
in the companion, the cloud worker or the CLI.
**Consequences.** The full preset needs the companion or the cloud. The extension stays small, and store review sees
no attack tooling in it.

## SEC-ADR-011: Optional engines

**Decision.** ZAP and Nuclei run behind an `EngineAdapter` in the companion, with pinned versions and checksums,
never required.
**Consequences.** Breadth for known vulnerabilities without writing a scanner. Engine findings start as `likely` or
`suspected` until Bhramastra's own reproduction confirms them.

## SEC-ADR-012: Fix prompts from templates

**Decision.** Each check has a fix template with four parts: what happens, what should happen, where to change it,
how to check. Optional rewording uses Chrome's built-in AI on the device, from the template output only.
**Consequences.** No evidence goes to an outside AI. Prompts are predictable and testable.

## SEC-ADR-013: Server-side enablement

**Decision.** `workspace_settings.security_testing` and the feature-access entry `security`, both checked in every RPC
and route, plus `security_paused` for an instant stop.
**Consequences.** As Workbench ADR-012: turning it off stops all calls, not only the page.

## SEC-ADR-014: Who it is for

**Context.** Pentesters already have Burp Suite and Caido. Teams that ship AI-written code every week often have
no security engineer and test nothing between yearly pentests.
**Decision.** Build for QA engineers and developers on AI-assisted teams: presets, plain findings, fix prompts,
regression checks, CI. Pentesters are served by import, so their findings become regression checks.
**Consequences.** No manual proxy, fuzzer or plugin system. Every screen must make sense to someone who is not a
security expert.

## SEC-ADR-015: Client probes in a controlled browser

**Context.** Observing the tester's tab can only suspect a DOM weakness. Proof needs a page opened with data the
attacker controls. Doing that in the tester's own browser would put their session and data at risk.
**Decision.** Client probes run only in a fresh Playwright context in the companion, one per identity, which replays
the recorded journey to the step and opens it with a random inert marker. A marker found in a sink, the DOM, a frame
or a navigation confirms the finding. The extension contains no probe code.
**Consequences.** Probes reach the exact state a crawler cannot, as each identity. They need the companion and the
step-level journey driver (C3). No working exploit is ever sent.

## SEC-ADR-016: Foundations first

**Context.** Security needs pieces of the Workbench engine (W1–W10) and of the browser platform (C1–C5: debugger
broker, capture core, hook library, journey driver, session export). Building them inside the security module would
create a second engine and a second CDP layer, and the recorder, Deep scan, the AI Tester and the Workbench would not
benefit.
**Decision.** The W pieces are built by the Workbench (WB-EXT-01 to 10, Workbench ADR-013) and the C pieces by a
platform workstream in its own plan, [Browser platform](../BrowserPlatform/README.md), developed in parallel with the
Workbench, in shared code. S1 starts after gate F1, S2 after F2, S3 after F3
([roadmap §2](./04-roadmap-and-work-plan.md#2-build-first-what-the-security-module-needs)). A C piece counts only
when a non-security feature uses it.
**Consequences.** Security starts later, on finished foundations. The capture core also unblocks Workbench R3
(step → API operation), and the broker ends today's attach collisions between the AI Tester and Deep scan.

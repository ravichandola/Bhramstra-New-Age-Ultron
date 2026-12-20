# Security testing

Bhramastra checks the security of a running web application and its APIs, starting from the journeys a tester
already records. It finds the mistakes that fast, AI-assisted development ships most often, shows the evidence,
gives a fix prompt the team can hand to its coding assistant, and keeps each fixed bug as a regression check.

**Status:** design (21 December 2026). Nothing in this folder is built. It builds on the
[API Workbench](../Workbench/README.md) and on shared browser-platform pieces, which come first: each phase starts only
behind its gate ([build first](./04-roadmap-and-work-plan.md#2-build-first-what-the-security-module-needs)).

**Decided so far:** target hosts are verified by DNS or file, or allowlisted by an admin with a reason; findings are
visible to reviewers and admins by default; the Workbench records the extension points security needs (WB-EXT-01 to 10,
ADR-013); a separate platform track builds the shared browser pieces C1–C5; endpoints found only in bundles are
tried on production only when a safe-read filter shows nothing can change.

## The idea in one line

> The code assistant writes the code. Bhramastra checks what the running app really does.

A code review says "this code looks wrong". Bhramastra says "user B opened user A's invoice: here is the request,
here is the response, here is how to fix it, and here is the check that will catch it if it comes back".

## The plan in one view

```mermaid
flowchart LR
  Rec["Recorder<br/>(journeys)"] --> Cap["Security capture<br/>(CDP traffic, client signals)"]
  WB["Workbench<br/>(API requests, OpenAPI)"] --> Inv
  Cap --> Inv["Inventory<br/>(endpoints, params, identities)"]
  Inv --> Checks["Checks<br/>observe → replay → probe"]
  Checks --> F["Findings<br/>(evidence, severity, confidence)"]
  F --> Fix["Fix prompt"]
  F --> Reg["Regression check<br/>(Workbench suite)"]
  Reg --> CI["CI gate (SARIF, JUnit)"]
  Gov["Scope, verified targets,<br/>tickets, budgets"] -.-> Checks
```

- **One engine.** Every request a security check sends goes through the Workbench engine (`packages/api-core`) and its
  runners. Secrets, the destination guard, redaction and capabilities come with it.
- **Runtime only.** Bhramastra tests behaviour from outside the code. It does not scan source code or dependencies.
- **Browser and API together.** The tester's tab is only watched. Client probes run in a controlled browser that
  replays the journey, and bundles tell the API checks which hidden endpoints and UI-only guards to test.
- **Safe by default.** Checks have safety classes. Anything that sends a crafted or repeated request needs a verified
  target and a signed ticket, and production allows only observation and read replays.
- **Few, solid findings.** A finding is "confirmed" only with a proof that compares two responses. Guesses go to a
  review queue, not to the issue list.
- **Bugs stay fixed.** A confirmed finding becomes an approved Workbench suite step that runs in CI.

## Documents

| #   | Document                                                 | Read it for                                                                  |
| --- | -------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 01  | [Requirements](./01-requirements.md)                     | Problem, users, numbered requirements, NFRs, out of scope, open questions    |
| 02  | [High-level design](./02-architecture-hld.md)            | Blocks, how it sits on the Workbench, flows, safety model, threat model      |
| 03  | [Low-level design](./03-design-lld.md)                   | Packages, contracts, ports, pipelines, findings, database, CLI               |
| 04  | [Roadmap and work plan](./04-roadmap-and-work-plan.md)   | Phases S0–S5 against Workbench releases, exit gates, workstreams, waves      |
| 05  | [Test strategy](./05-test-strategy.md)                   | Planted-bug fixture, precision gates, benchmarks, safety and canary tests    |
| 06  | [Decision log](./06-decision-log.md)                     | SEC-ADR-001 to SEC-ADR-016                                                   |
| 07  | [Client-side testing](./07-client-side.md)               | Testing the web app in the browser: hooks, bundles, controlled browser, probes |

**Reading order:** builders read 01 → 02 → 03 → 07 → 04. Testers read 01 → 05. The Workbench team reads
[What the Workbench must leave room for](./02-architecture-hld.md#3-what-the-workbench-must-leave-room-for) before R1
is built, and whoever builds the browser platform reads
[Build first](./04-roadmap-and-work-plan.md#2-build-first-what-the-security-module-needs).

## Words used here

| Word | Meaning |
| --- | --- |
| Target | An application under test: its hosts, environments and how critical it is |
| Verified target | A host the workspace has proven it controls (DNS record or well-known file), or a local address |
| Identity | A test account with a role, used to send requests as that user. Its password is a secret reference |
| Exchange | One captured request and its response, from a recording or a Workbench send |
| Endpoint | A method and a path template, such as `GET /api/invoices/{id}`, with its parameters |
| Check | One rule that looks for one kind of weakness. It declares its safety class |
| Safety class | What a check may do: `observe`, `replay_read`, `replay_write`, `probe` or `stress` |
| Ticket | A short-lived signed permission for one run: which hosts, which safety classes, which budget |
| Finding | A weakness with evidence, severity, confidence, status and a stable fingerprint |
| Regression check | A Workbench suite step that proves a fixed finding stays fixed |
| Fix prompt | Plain instructions, built from a finding, to paste into a coding assistant |

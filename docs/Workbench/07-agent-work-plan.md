# Agent work plan

How to split the Workbench across several agents (AI or human) so that they can work at the same time without
editing the same files, and so that their pieces fit together.

## 1. The rules that make parallel work possible

1. **Contracts before code.** Types, events, RPC signatures and protocol messages are fixed in
   `packages/api-contracts` and in migrations first. Agents build against them. Only the architect changes a
   contract, through its own pull request.
2. **Every path has one owner.** An agent edits only the paths its workstream owns (§2). If it needs a change
   elsewhere, it asks the owner, or the architect, in a handoff note.
3. **One branch and one worktree per agent and task:** `wb/<workstream>/<topic>`. Rebase on `main` at least daily.
4. **Fakes at every port.** Each port in [LLD §4](./04-design-lld.md#4-ports-in-api-core) has an in-memory fake in
   `packages/api-testing`, so the UI can be built before the runners and the runners before the UI.
5. **Done means [definition of done](./05-sdlc.md#5-definition-of-done)**, including the runner contract suite
   where it applies.

## 2. Workstreams, agents and ownership of paths

| Agent | Workstream | Owns (may edit) | Must not edit |
| --- | --- | --- | --- |
| **A0** | Architect and integrator | `packages/api-contracts/`, `docs/Workbench/`, root `package.json` and `pnpm-workspace.yaml`, merge order | Feature code of others |
| **A1** | Engine | `packages/api-core/` (except `testing/`) | Transports, UI, database |
| **A2** | Node transport and safety | `packages/api-node/` (undici transport, destination guard, cookie jar, timing, keyring) | Engine internals |
| **A3** | Importers and exporters | `packages/api-core/src/import/`, `packages/api-core/src/export/` | The rest of `api-core` |
| **A4** | Data | `supabase/migrations/*api*`, `supabase/tests/api*`, `web/src/infrastructure/supabase/workbench*` | UI components |
| **A5** | Hosted services and CLI | `server/api/` (gateway, worker, cli), `server/tsconfig.json` entries | Companion routes |
| **A6** | Local runners | `src/apiWorkbench/` (browser runner, bridge), `wxt.config.ts` (`externally_connectable` only), `server/scan/apiRoutes.ts` | Existing scan and recorder code |
| **A7** | Workbench UI | `web/src/features/api-workbench/`, `web/src/application/workbench*`, `web/src/infrastructure/extensionBridge.ts`, `web/src/infrastructure/gatewayClient.ts`, `web/src/app/pages.ts` (one entry), `web/csp.ts` | Engine, database |
| **A8** | QA infrastructure | `packages/api-testing/` (fixture server, corpus, runner contract suite, fakes, canaries), `e2e-backend/workbench*` | Production code |
| **A9** | Security review | Threat model in `03-architecture-hld.md` §6, `packages/api-testing/src/ssrf/` | Everything else: reviews only |
| **A10** | DevOps and observability | `infra/`, `compose.yaml`, `.github/workflows/` (new jobs), Dockerfiles | Application code |

`packages/api-core/src/import/` belongs to A3 even though it sits inside A1's package. A1 and A3 meet only through
`ImportPlan` and `RequestDefinition` in the contracts.

## 3. Dependency graph

```mermaid
flowchart LR
  A0C["A0: contracts v1"] --> A1E["A1: engine"]
  A0C --> A3I["A3: importers"]
  A0C --> A7U["A7: UI on fakes"]
  A8F["A8: fixture server, fakes, contract suite"] --> A1E
  A8F --> A2T
  A8F --> A6R
  A1E --> A2T["A2: Node transport + guard"]
  A1E --> A6R["A6: browser runner + bridge + companion routes"]
  A2T --> A5G["A5: gateway sends"]
  A4D["A4: schema + RPCs"] --> A7W["A7: UI on real data"]
  A4D --> A5W["A5: worker + queue"]
  A5G --> A7W
  A6R --> A7W
  A1E --> A1S["A1: assertions, extraction, suite runner"] --> A5W --> A5C["A5: CLI + JUnit"]
  A9["A9: reviews"] -.-> A2T
  A9 -.-> A6R
  A9 -.-> A4D
```

## 4. Waves

### Wave 0: foundation and spikes (R0)

| Task | Agent | Output |
| --- | --- | --- |
| Packages, workspace config, dependency-rule test | A0 | `packages/*` build and test in CI |
| Contracts v1: definitions, compiled request, capabilities, events, results, import plan, protocol messages | A0 | Zod schemas and types, reviewed |
| Flag column and RPC guard helper | A4 | Migration plus PGlite test |
| Fixture server, port fakes, runner contract suite skeleton, secret canary helper | A8 | `packages/api-testing` |
| New CI jobs (§7 of SDLC) as no-ops that pass | A10 | Workflow changes |
| **S1** Bridge: console page ↔ extension through `externally_connectable`; sender origin; user match; streaming chunks over a port; does the MV3 service worker stay alive for a 2-minute stream? | A6 | Spike report and throwaway code |
| **S2** Browser fetch fidelity: forbidden headers, `redirect: 'manual'`, streamed body, what Resource Timing gives | A6 | Spike report feeding the capability table |
| **S3** Cookie jar in the browser runner: can `declarativeNetRequest` set `Cookie` on the extension's own requests? | A6 | Yes or no, with evidence |
| **S4** Undici: pinned-address `connect`, phase timing through `diagnostics_channel`, `allowH2` | A2 | Spike report |
| **S5** Companion keyring library on macOS, Windows and Linux | A2 | Choice and its licence |
| **S6** OpenAPI parser with refused external refs and the 3.1 dialect; size of `postman-collection` in a browser bundle | A3 | Choice and size numbers |

The wave ends when the spike reports are in `docs/Workbench/spikes/` and A0 has updated the contracts and ADRs
from them.

### Wave 1: engine, data and UI shell (R1, part 1)

| Task | Agent | Requirement IDs |
| --- | --- | --- |
| Variable resolution (both profiles), dynamic variables, compile, redaction | A1 | WB-REQ-02, WB-ENV-02 |
| Auth strategies: API key, Bearer, Basic, OAuth client credentials, password, code + PKCE | A1 | WB-EXE-05 |
| Undici transport, destination guard, redirect policy, cookie jar, deadlines, caps | A2 | WB-EXE-02/03/04/08 |
| Postman and OpenAPI importers, cURL import and export, Postman export, re-import plan | A3 | WB-IMP-01–05 |
| Tables and RPCs for collections, requests and revisions, environments, secret references | A4 | WB-REQ-01/03/04, WB-ENV-01 |
| Route, collection tree, request editor, environment editor, all against fakes | A7 | WB-REQ-01/02/05 |

### Wave 2: runners and sends (R1, part 2)

| Task | Agent | Requirement IDs |
| --- | --- | --- |
| Browser runner and bridge; destination approval in the extension's UI | A6 | WB-EXE-01/02 |
| Companion `/v1/api/*` routes using `api-node` | A6 | WB-EXE-01 |
| Gateway: cloud sends, cancel, quotas, usage records | A5 | WB-EXE-08, WB-ADM-04 |
| Response viewer, runner picker with capabilities, import preview, history | A7 | WB-RES-*, WB-IMP-02, WB-EXE-01 |
| Wire the UI to the real repositories, bridge and gateway | A7 | — |
| Review of guard, bridge and RLS | A9 | NFR-SEC-* |
| End-to-end: import → send through each runner | A8 | — |

### Wave 3: regression and CI (R2)

| Task | Agent |
| --- | --- |
| Assertions, extraction, data rows, suite runner, outcome unknown | A1 |
| Runs, steps, events, jobs, approval, usage and retention tables | A4 |
| Worker with claim, lease and fencing; schedules; run event stream | A5 |
| CLI, Git pack, JUnit and JSON, Azure DevOps and GitHub Actions templates | A5 |
| Hosted secrets through Supabase Vault | A4 + A5 |
| Suites, approval, runs and comparison screens | A7 |
| Parity suite with Newman; resilience tests; staging deployment | A8, A10 |

### Wave 4: evidence (R3), then parity (R4)

Evidence links and candidate matching (A1 matching logic, A6 the recorder side, A7 screens, A4 tables). R4 items
are planned again after the pilot, with a new wave plan.

## 5. Brief for each agent

Give each agent this brief, filled in. Keep it short; the documents carry the detail.

```
You are agent <A#> on the Bhramastra API Workbench.
Read: docs/Workbench/README.md, 02-requirements.md (your IDs), 04-design-lld.md (§<n>), 07-agent-work-plan.md.
Task: <one task from the wave table>.
Requirements: <IDs>.
You own: <paths>. Do not edit anything else. If you need to, stop and write a handoff note.
Contracts you use: <files in packages/api-contracts>. Do not change them; ask A0.
Branch: wb/<workstream>/<topic>, from main.
Done when: the definition of done in 05-sdlc.md §5 holds, and these tests pass: <list>.
Hand back: a pull request plus a handoff note (below).
```

### Handoff note (attached to every pull request)

```
Agent / task:
Requirement IDs covered:
What changed (paths):
Contracts used, and any contract change asked of A0:
Tests added (level, file):
Not done or not verified, and why:
Follow-ups for other agents (agent: request):
```

## 6. Integration

- A0 merges in wave order. Within a wave, contracts and migrations first, then packages, then services, then UI.
- After each merge, CI runs the whole suite. A red `main` stops merging until fixed.
- At the end of each wave, A8 runs the end-to-end flows of that wave, and A0 writes a short wave report: what is
  done, what slipped, contract changes for the next wave.
- Conflicts on a shared file (`pages.ts`, `wxt.config.ts`, `web/csp.ts`, `package.json`): the owning agent makes
  the change; others ask for it in their handoff note.

## 7. Practical limits

- Run no more than about five agents at once. Beyond that, A0 spends its time resolving overlaps.
- An agent that has not produced a pull request for its task within its time box reports why. Do not let it work on
  regardless.
- Security-sensitive pull requests (guard, secrets, bridge, RLS, sandbox) wait for A9 even when CI is green.
- Agents do not apply migrations to the hosted Supabase project, push tags or publish the extension. A person does.

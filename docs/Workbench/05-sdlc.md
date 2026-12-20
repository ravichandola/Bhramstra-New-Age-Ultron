# Development lifecycle (SDLC)

## 1. From idea to production

```mermaid
flowchart LR
  R["Requirement<br/>(ID in 02)"] --> D["Design note or ADR"] --> C["Contract<br/>(api-contracts PR)"] --> I["Build + tests"]
  I --> V["Review<br/>(code + security)"] --> M["Merge to main<br/>(flag off)"] --> S["Staging"] --> P["Pilot workspaces"] --> G["Everyone"]
```

- **Contract first.** A change to a type, event, RPC or protocol message lands in `packages/api-contracts` (or a
  migration) on its own before anything uses it. Parallel work then builds against a fixed shape.
- **Behind the flag.** Everything merges to `main` with `workspace_settings.api_workbench` off. No long-lived
  feature branches.

## 2. Branches and commits

- Short-lived branches from `main`: `wb/<workstream>/<topic>`, for example `wb/engine/variables`.
- One pull request per coherent change, ideally under 600 changed lines excluding fixtures.
- Commit messages as in the repo: what changed, in plain words.
- Migrations get a timestamp prefix after the newest one on `main`. If two branches pick the same, the later merge
  renames its file.

## 3. Releases

| Release | Content | Exit gate |
| --- | --- | --- |
| **R0 Foundation** | Packages and dependency rule, contracts v1, settings flag, fixture server, runner contract suite, spikes S1–S6, CI jobs | Existing tests all green; spike reports written; contracts reviewed |
| **R1 Client** | Collections, editor, environments, secrets (local), Browser and Companion runners, Cloud runner for public hosts with guard and limits, Postman and OpenAPI import with preview, Postman export, history | R1 requirements pass; SSRF corpus clean; runner contract green for all three runners; accessibility check |
| **R2 Regression** | Assertions, extraction, suites, data rows, approval, runs with queue and leases, schedules, CLI, Git pack, JUnit, CI templates, hosted secrets, usage metering, retention | Same pack gives the same verdicts on cloud, companion and CLI; chaos test of leases; secret canaries clean |
| **R3 Evidence** | Recorder step → operation candidates, draft from candidate, side-by-side timing, coverage | Pilot with one real QA suite; triage time measured |
| **R4 Parity** | Script sandbox and `pm.*` subset, more auth (Digest, SigV4, mTLS, CA, proxy), mocks and docs, other protocols, self-hosted runners | Per-feature parity matrix, each with observed results |

## 4. Definition of ready

A work item can start when:
- it names the requirement IDs it covers;
- the contracts it needs exist on `main`, or are part of the same item;
- its acceptance tests are written down (Given/When/Then is enough);
- the paths it changes are owned by its workstream ([agent plan](./07-agent-work-plan.md#2-workstreams-agents-and-ownership-of-paths));
- open questions that block it have an answer.

## 5. Definition of done

- Code, tests and docs are merged; the flag is still off unless the item turns it on for pilots.
- `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm admin:build`, `pnpm build:server` and `pnpm lint:design` pass.
- New behaviour has tests at the lowest level that can show it, plus the runner contract suite where a runner
  changed.
- No secret, token or response body appears in logs, events or stored rows (canary test).
- UI: keyboard pass, labels, and the [UX rules](../ux-rules.md); screenshots in the pull request.
- Migrations: tested in PGlite; RLS and role checks have a test; a note says whether it is safe to run again.
- Docs in `docs/Workbench/` updated where behaviour or design changed.

## 6. Review checklist

| Area | Question |
| --- | --- |
| Design | Does the engine still import only ports? Is a new behaviour a new registered strategy rather than a new branch in old code? |
| Security | Can this send to a private address from the cloud? Can it log a secret? Does every RPC check role and the flag? Does an imported file influence network or file access? |
| Data | Is the migration additive? Is there an index for every new query? |
| Errors | Is a tool failure kept apart from an API failure? Can anything be reported as passed without being checked? |
| UX | Does the user see what runs where, and what was not checked? |

Pull requests that touch the guard, secrets, auth strategies, the bridge, RLS or the sandbox need a second reviewer
from the security workstream.

## 7. CI

Existing `.github/workflows/ci.yml` gains:

1. Architecture test for the packages.
2. Runner contract suite with the fixture server (browser runner through Playwright; companion and cloud in Node).
3. SSRF corpus against the cloud runner.
4. Database tests in PGlite for new migrations.
5. Bundle-size check for the Workbench chunk.
6. On release branches only: parity suite against Newman for the import corpus.

## 8. Database changes

- Additive only within a release: new tables and columns, new RPCs, never a changed signature. Replace a function by
  adding a new name, then remove the old one a release later.
- Every migration runs in PGlite in CI and in the local Supabase for end-to-end tests.
- The hosted project is changed only by a person, with the migration file from `main`, after staging.

## 9. Rollout and rollback

| Step | Who sees it | Back out by |
| --- | --- | --- |
| Merged, flag off | Nobody | Revert |
| Staging, flag on | Team | Turn off |
| Pilot workspaces | Chosen customers | Turn the flag off for them |
| General availability | Everyone who turns it on | Turn the flag off; migrations stay (additive) |

Extension and companion releases go through the existing [releasing](../releasing.md) process. They must work with
the console one version back and one version ahead, through the protocol range in [LLD §12](./04-design-lld.md#12-versions-and-compatibility).

## 10. Risks

| Risk | Likelihood | Impact | Mitigation | Owner |
| --- | --- | --- | --- | --- |
| Cloud runner abused for SSRF or to flood third parties | Medium | High | Guard, egress firewall, rate limits, domain proof, terms | Security |
| Postman parity lower than users expect | High | Medium | Public matrix; import report per item; Newman parity tests | Importers |
| Extension runner limits surprise users | Medium | Medium | Capability check before Send, with a runner that can do it | UI |
| Scope grows into "all of Postman" before R2 | High | High | Releases and gates above; R4 items are not started early | Architect |
| Secrets leak through a new log line | Medium | High | Redaction at the sink; canary tests in CI | Engine |
| Console bundle grows | Medium | Low | Separate chunk and size check | UI |
| Several agents change the same file | Medium | Medium | Path ownership, contracts first, merge order | Architect |
| `externally_connectable` origins differ per deployment | Medium | Medium | Build-time setting like the Supabase address; documented in Q1 | Extension |

## 11. Roles

| Activity | Architect / integrator | Workstream agent | Security reviewer | Product owner (you) |
| --- | --- | --- | --- | --- |
| Requirements and priorities | Consulted | Informed | Consulted | Accountable |
| Contracts and ADRs | Accountable | Consulted | Consulted | Informed |
| Build within a workstream | Consulted | Accountable | Informed | Informed |
| Security-sensitive review | Consulted | Informed | Accountable | Informed |
| Merge order and releases | Accountable | Informed | Consulted | Consulted |
| Hosted migrations and turning on pilots | Consulted | — | Consulted | Accountable |

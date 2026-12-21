# Browser platform: plans for what is not built yet

Five shared pieces that let Bhramastra watch, hook and replay a browser properly, plus the spikes that de-risk them.
One plan per piece; each can be given to any AI (or a person) on its own. The design is in the
[Browser platform document](../../BrowserPlatform/README.md); read its section for the piece you build.
The [security module](../../Security/README.md) waits for these pieces; the [Workbench](../workbench/README.md)
uses them (evidence, session export).

**Status as of 21 December 2026.** Nothing here is built. Today `diagnosticsSession.ts` and `browserCdpTelemetry.ts`
each attach `chrome.debugger` on their own, the network tracker only counts requests in flight, the page hooks and the
tracker are separate scripts, replay turns a recording into one Playwright spec, and saved logins exist only for
companion suites.

## The plans

| # | Plan | Piece | Size | Release | Needs first |
| --- | --- | --- | --- | --- | --- |
| 01 | [Spikes SP1, SP6, SP7, SP8](./01-spikes.md) | all | M | P0 | none |
| 02 | [Debugger attach broker](./02-debugger-broker.md) | C1 | L | P1 | SP6 |
| 03 | [Capture core](./03-capture-core.md) | C2 | L | P1 | 02, SP1 |
| 04 | [Page hook library](./04-page-hook-library.md) | C4 | M | P1 | SP8 |
| 05 | [Step-level journey driver](./05-journey-driver.md) | C3 | XL | P2 | SP7 |
| 06 | [Session export](./06-session-export.md) | C5 | M | P2 | none (Workbench uses it later) |

**Order:** 01 first (the four spikes are independent and can be four small pull requests). Then **02 and 04 in
parallel**, then 03. 05 and 06 are P2 and independent of each other.

**A piece is done only when a feature other than security uses it.** Each plan names that feature and the proof.

## How to hand a plan to an AI

```
Work in the Bhramastra repo (read CLAUDE.md and AGENTS.md first).
Build the piece in docs/plans/browser-platform/<file>. Follow the repo's feature workflow
(.claude/skills/feature-workflow/SKILL.md): confirm the "What exists" section against the code, then build the
slices in order, test first, one commit per slice.
Branch from a fresh main: feature/platform-<slug>.
Never read .env files, never merge the pull request. The change touches tokens and page data, so the pull request
waits for a security review even when CI is green.
Finish with `pnpm verify --full`, the docs update named in the plan, and a pull request using the handoff note below.
```

## Rules that apply to every plan

1. **MV3 service worker** can stop at any moment: keep state in storage (`chrome.storage.session` or Dexie), not in
   module variables.
2. **Off by default, local only.** Captured data never leaves the computer; there is no upload code. Readers apply
   their own redaction. A canary test per plan.
3. **Never break existing features.** The recorder's e2e suite (`pnpm test:e2e`), the AI Tester and in-Chrome Deep
   scan tests must pass unchanged. Move one feature at a time.
4. **Keep the permissions.** Do not add manifest permissions without asking a person (`wxt.config.ts` is a shared
   file; the owner of the piece changes it, others ask).
5. Tests next to code; Node-only tests start with `// @vitest-environment node`. Colours only from tokens, docs short
   and plain.
6. Paths owned by this workstream (PF): `src/shared/cdp/`, `src/shared/pagehooks/`, `server/scan/journey/`, the
   action-plan split of `src/services/exportService.ts`, session export in the extension and companion.

## Handoff note (put in every pull request)

```
Plan: docs/plans/browser-platform/<file>
Piece (C1 to C5) or spike:
What changed (paths):
Feature (not security) that now uses it, and the test that proves it:
Existing suites run unchanged (recorder e2e, AI Tester, Deep scan): yes/no, output summary
Overhead measured (if the plan asks):
Differences from the plan, and why:
Not done or not verified, and why:
Needs a security review of: (list)
```

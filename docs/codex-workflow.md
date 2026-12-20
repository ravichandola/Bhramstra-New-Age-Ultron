# Bhramastra workflow in Codex

Codex uses `AGENTS.md` for repository guidance and `.agents/skills/bhramastra-feature-workflow/SKILL.md` for code-change stages. The existing Claude instructions and reference templates remain the source for Bhramastra-specific conventions. Product architecture is in `docs/architecture.md`; `docs/agentic-workflow.md` describes the original Claude workflow.

## Role handoffs

| Stage | Codex role | Handoff |
| --- | --- | --- |
| Architecture for M/L changes | `architect` | Request, size, source context and constraints → design, alternatives, risks, tests and rollback. |
| Substantial unit coverage | `test_engineer` | Changed files and intended behavior → tests, commands, results and gaps. |
| Review before shipping | `code_reviewer` | Request, plan, base and diff → verified findings by severity and a verdict. |

The role files are in `.codex/agents/`. They omit model overrides so they can inherit the session's model and reasoning settings. Subagent availability and delegation depend on the client, current instructions and permissions. If an independent role cannot run, the lead performs the relevant work, labels self-review as such and reports the limitation.

## Differences and limitations

- The Claude skill's stages, test and verification expectations are retained, but user instructions, session rules and sandbox policy control whether to ask for approval or perform Git and external actions. Invoking a skill does not by itself bypass those controls.
- Claude's `Read`, `Grep`, `Glob`, `Bash`, `Edit` and `Write` tool lists are not Codex permission enforcement. Read-only and test-only role boundaries in the TOML files are instructions; agents inherit the parent session's effective permissions. Use an appropriate sandbox when hard isolation is required.
- `.claude/settings.json` permissions and Claude plugins do not automatically apply to Codex. Keep secrets out of logs, honor the repository's `.env` and Git restrictions, and configure any needed Codex capability separately.
- Claude's `/security-review`, `frontend-design` and `superpowers` are not assumed to exist in Codex. Use an available equivalent when appropriate, or perform a scoped review and report the limitation. No plugin is silently installed.
- The original workflow's Claude attribution and model names do not describe Codex execution. Do not copy that attribution or assume an Opus/Sonnet mapping.
- Project-scoped custom agents and skills are loaded by supported Codex clients; project trust and client/version capabilities affect discovery. Restart or begin a new session if new definitions are not visible. Do not claim an agent ran unless its result was actually received.

## Verify a change

Use `pnpm verify --dry-run` and `pnpm verify`; M/L work should also use `pnpm verify --full` when feasible. Run the targeted tests and browser or database checks the change actually needs. Document any checks not run, unexplained failures, or changed source without an adjacent test. Preserve unrelated work and obtain authorization for publishing operations.

`pnpm lint:workflow` also checks the Codex files: `.codex/agents/*.toml`, `.agents/skills/*/SKILL.md` and the links in `AGENTS.md`. CI fails if a role has no name, description or instructions, or points at a `.claude/` file that does not exist.

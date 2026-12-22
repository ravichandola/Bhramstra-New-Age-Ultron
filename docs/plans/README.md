# Design briefs

Design briefs for large changes, written in the Architecture stage of the [agentic workflow](../agentic-workflow.md)
and shipped in the same pull request as the code.

- Name: `<yyyy-mm-dd>-<slug>.md`, for example `2027-01-10-duplicate-test-case.md`.
- Template: [design brief](../../.claude/skills/feature-workflow/references/design-brief.md).
- A brief records the decision when it was made. When a later change replaces it, add a line at the top that links
  the newer brief rather than rewriting history.

Larger programmes with several documents get their own folder, as the [API Workbench](../Workbench/README.md) does.

Feature plans for work that is not built yet, written so any AI or person can pick one up:

- [API Workbench plans](./workbench/README.md)
- [Browser platform plans](./browser-platform/README.md)
- [API Autopilot plans](./api-autopilot/README.md): from a Swagger/OpenAPI spec to dependencies, scenarios, data, checks and coverage, asking people instead of guessing business rules

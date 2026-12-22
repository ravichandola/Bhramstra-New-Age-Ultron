# CLI, Git packs and CI

`bhramastra-api` runs an approved API suite in CI from a **pack**: a folder of files in your repository.
Plan: [13](../plans/workbench/13-cli-git-pack-ci.md). Decision: [ADR-023](./09-decision-log.md).

## The pack

```
bhramastra-api/
  pack.json              what the pack holds, and manifestVersion (this CLI reads 1)
  requests/<id>.json     one saved request each; sorted keys, so a diff shows only real changes
  suites/<id>.json       steps pinned to request revisions, and the revision a reviewer approved
  environments/<id>.json variables and secret names (never values)
  data/<suite id>.csv    one run per row
```

There are no secret values in a pack. `bhramastra-api pack check bhramastra-api` fails and names the file and key of
anything that looks like a credential (a bearer token, a JWT, a variable called `api_token` with a value).

## Run it

```
bhramastra-api run bhramastra-api --junit reports/junit.xml --json reports/report.json
```

| Exit code | Meaning |
| --- | --- |
| 0 | Every step and check passed (checks that could not run are reported as skipped) |
| 1 | A test failed, a request failed, or the outcome of a request is unknown |
| 2 | Configuration: bad arguments, bad pack, a missing secret, a suite not approved |
| 3 | Tool error (or a failed `--publish` when the tests passed) |

**Secrets** come only from environment variables `BHRAMASTRA_SECRET_<NAME>` (the secret name in upper case). A missing
one stops the run before any request is sent, and the message names it. No secret value is written to the reports or the log.

**Approval.** The CLI refuses a suite unless a reviewer approved the revision in the pack. `--allow-unapproved` runs it
anyway and prints a warning. Do not use it on a protected branch.

**A lost request.** A request is sent once. If the connection drops after a non-idempotent request (POST, PATCH) may
have left, its result is "unknown" (an error in JUnit, exit 1) and it is never sent again.

## Reports

JUnit has one testcase per step and per check. A check that could not run is a skipped testcase with its reason.
The JSON report has a version (`reportVersion`) and a schema in `packages/api-contracts/src/pack.ts`.

## Publish the result to the workspace

Add `--publish`, with `BHRAMASTRA_CI_TOKEN` (a CI token from the Admin Console) and `BHRAMASTRA_API_URL` (your Supabase
project URL) set in the job. The token is never an argument. Only totals and the names of failing steps are sent.
Needs the `ci-api-publish` Edge Function and migration `20270108090000_api_ci_publish.sql`.

## CI templates

[GitHub Actions](./ci/github-actions.yml) and [Azure Pipelines](./ci/azure-pipelines.yml). Map each secret the pack
names to `BHRAMASTRA_SECRET_<NAME>` in the job's `env`, and keep the reports as artifacts even when tests fail.

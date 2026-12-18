# Nightly regression with a CI project

You can run tests recorded in the extension on a cloud runner, a company server or another CI system. Today, the extension's **Download as a CI project** action exports an approved suite as a standalone Playwright project. Put that project in a private repository and let CI run it on a schedule. The extension and local companion can be offline during the run.

This guide covers the current export and how to adapt it for multiple machines. See the [scheduled pipeline design](./scheduled-regression-pipelines.md) for the proposed Admin Console setup that removes repeat exports.

```mermaid
flowchart LR
  E["Record and approve tests"] --> X["Export Playwright project"]
  X --> G["Review and commit a snapshot"]
  G --> S["Nightly CI schedule"]
  S --> A["Runner: shard 1"]
  S --> B["Runner: shard 2"]
  S --> C["Runner: shard N"]
  A & B & C --> R["Merge shard reports"]
```

## What is available today

| Capability | Current behavior |
| --- | --- |
| CI project | A suite export contains generated specs, data files, config, a GitHub Actions workflow and a README. Re-export and commit to pick up later suite changes. |
| Schedule | The exported GitHub workflow runs on demand and is scheduled for 03:00 UTC, or 08:30 IST. |
| Parallel execution | The exported config uses two Playwright workers in one CI job. Add a job matrix to use multiple machines. |
| Credentials | The export README lists the required secrets and variables. Login state is supplied separately. Review generated CSV files for recorded test values before committing. |
| Fetch approved cases | The `ci-suites` endpoint returns suite data and short-lived recording links. A client still needs to prepare and generate runnable specs. |
| Results | The export saves Playwright and JUnit artifacts in CI. Publishing CI results to the Bhramastra report view requires a separate integration. |

See [CI export code](../../src/regression/ciExport.ts), [workflow generator](../../src/regression/ciWorkflow.ts), [regression suite guide](../regression-suite.md) and [CI token setup](../admin-console.md).

## Shards and workers

A **shard** is a group of tests assigned to one CI job. A **worker** is a Playwright process that runs tests inside one job. With 10 shards and 2 workers per shard, up to 20 tests can run at a time if the provider has 10 available job slots. Five thousand executions of similar duration would give roughly 500 per shard. A case can produce multiple executions when it uses several data rows.

At 30 seconds per test and 20 active workers, the ideal test time is about 125 minutes. Queues, startup, sign-in, retries and an uneven mix of tests add time. Playwright splits by file by default. With `fullyParallel`, it can split at the individual test level. Use it only when tests and data rows can run independently. See [Playwright sharding](https://playwright.dev/docs/test-sharding).

## Set up a nightly GitHub Actions run

1. Open an approved automation suite in the extension and choose **Download as a CI project**. Check which cases and data files were exported.
2. Extract the project at the root of a private Git repository. Review the generated specs, recorded values and URLs. Keep credentials and `auth.json` out of Git.
3. Run `npm install` once and commit the reviewed lockfile. CI uses `npm ci` so each shard uses the same dependency versions.
4. Set the `BASE_URL` repository variable to the intended QA environment. Add the variables and secrets listed by the export. The sample shows one login secret. Copy additional environment mappings and secret checks from the generated workflow.
5. If the suite needs login, supply a test session through the `AUTH_STATE` secret. The export explains how to save login state. Plan for session expiry and use separate accounts or data for tests that would interfere with each other.
6. Adapt the exported `.github/workflows/regression.yml` using the example below. Start with a short suite and a small matrix using the manual trigger. After checking the reports and staging load, increase the number of shards as needed.

The example runs at **02:00 IST**, which is 20:30 UTC on the previous calendar day. It uses 10 shards, 2 workers each and a shared login state. For a public test app with no login, remove the login step and the `AUTH_STATE_PATH` setting. GitHub runs scheduled workflows from the default branch, and scheduled jobs can be delayed. See [GitHub scheduled events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule).

```yaml
name: Nightly regression
on:
  workflow_dispatch:
  schedule:
    - cron: '30 20 * * *'

permissions:
  contents: read

concurrency:
  group: nightly-regression
  cancel-in-progress: false

jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 180
    strategy:
      fail-fast: false
      max-parallel: 10
      matrix:
        shard: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npx playwright install --with-deps chromium
      - name: Restore test login
        env:
          AUTH_STATE: ${{ secrets.AUTH_STATE }}
        run: |
          test -n "$AUTH_STATE" || { echo "AUTH_STATE is missing"; exit 1; }
          umask 077
          printf '%s' "$AUTH_STATE" > "$RUNNER_TEMP/bhramastra-auth.json"
      - name: Run shard
        env:
          BASE_URL: ${{ vars.BASE_URL }}
          AUTH_STATE_PATH: ${{ runner.temp }}/bhramastra-auth.json
          # Add the other variables and secrets listed by the export.
        run: |
          test -n "$BASE_URL" || { echo "BASE_URL is missing"; exit 1; }
          npx playwright test --shard=${{ matrix.shard }}/10 --workers=2 --reporter=blob
      - name: Upload shard report
        if: ${{ !cancelled() }}
        uses: actions/upload-artifact@v4
        with:
          name: blob-report-${{ matrix.shard }}
          path: blob-report/
          if-no-files-found: warn
          retention-days: 7

  merge:
    if: ${{ !cancelled() }}
    needs: [test]
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - uses: actions/download-artifact@v4
        with:
          pattern: blob-report-*
          path: all-blob-reports
          merge-multiple: true
      - name: Check that all shard reports arrived
        run: |
          count=$(find all-blob-reports -name '*.zip' | wc -l | tr -d ' ')
          test "$count" -eq 10 || { echo "Expected 10 reports, received $count"; exit 1; }
      - run: npx playwright merge-reports --reporter html ./all-blob-reports
      - uses: actions/upload-artifact@v4
        with:
          name: merged-playwright-report
          path: playwright-report/
          retention-days: 14
```

A failed test fails its shard. The remaining shards continue because `fail-fast` is disabled. The merge job runs after failed shards and requires all ten report files. Compare the executed test count against the suite inventory as well. A report file can exist even when a shard finishes only part of its work. Keep blob and HTML artifacts private because they can include traces and screenshots. This workflow is an example and was not executed against a live CI account for this guide. See [Playwright report merging](https://playwright.dev/docs/test-sharding#merging-reports-from-multiple-shards).

## Use another CI system or a private server

Azure DevOps Pipelines, Jenkins, a VM scheduler or Kubernetes can run the same project. Use the same Git commit, lockfile and environment for every shard. Install Playwright and run one shard per job.

```sh
npm ci
npx playwright install --with-deps chromium
npx playwright test --shard=1/10 --workers=2 --reporter=blob
```

Launch jobs for `1/10` through `10/10`. Keep each blob report in its own artifact location before downloading them into one folder. Run `npx playwright merge-reports --reporter html ./all-blob-reports` using the same Playwright version. Track nonzero exits, timeouts and missing reports. Provide the job with the required environment and test secrets. For private apps, choose agents with approved access to the application network and DNS.

## Operate a suite of 5,000 tests

- **Count executions.** Track selected, approved, generated and skipped cases. Count each enabled data row's execution. Compare expected and finished test IDs.
- **Protect shared data.** Give tests unique accounts, records or namespaces. Keep dependent workflows and shared configuration changes in a serial lane.
- **Measure capacity.** Start with 2–4 shards and 1–2 workers. Watch the slowest shard, app and database load, rate limits, runner resources, cost and flaky rate before increasing concurrency.
- **Keep secrets current.** Refresh expiring sessions, limit access to the QA environment and use scoped test accounts. A shared session works only if the app allows concurrent use and tests can safely share it.
- **Keep enough evidence.** Record the snapshot or commit, shard IDs, results and failure evidence. Mark incomplete runs when shards crash or fail to upload. Apply retention to traces and screenshots.
- **Balance slow shards.** If a few shards consistently finish much later than the rest, use historical durations when planning future shard assignments.

## Automate suite updates

The current CI token lets a job read approved suites. To remove repeat exports, a service must fetch and resolve approved recordings, run the shared test preparation and generator, and create one immutable snapshot before jobs start. Every shard must use that snapshot. A separate result upload API is needed to show CI execution in the Bhramastra Console. The [scheduled pipeline architecture](./scheduled-regression-pipelines.md) covers those services, the provider setup and how reports come back.


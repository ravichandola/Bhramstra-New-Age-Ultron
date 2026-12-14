# Bhramastra

Bhramastra is a Chrome extension for recording and reviewing manual web testing sessions. It runs in the Chrome side panel and captures actions, route changes, checkpoints, and coverage gaps as you test. You can review the session, turn it into test cases, run regression suites, audit pages, and export test steps or a Playwright script.

Everything works on one computer without an account. A team can also sign in and share test cases, suites, runs, scans and settings through Supabase, managed from the web-based Admin Console.

```mermaid
flowchart LR
  Record["Record a browser session"] --> Review["Review actions and checkpoints"]
  Review --> Export["Export test steps and session data"]
```

## Install

Once the extension is published on the Chrome Web Store, testers add it from there and, to run test suites, paste one command that the panel shows. No Node.js needed: [Install guide](./docs/install.md).

```mermaid
flowchart LR
  Store["Add the extension"] --> Use["Record, review, export, scan"]
  Store --> Companion["One command:<br/>install the companion"] --> Run["Run test suites"]
```

## Build from source

You need Node.js, pnpm and Google Chrome (versions in the [testing guide](./docs/testing-and-deployment.md)).

```bash
pnpm install --frozen-lockfile
pnpm build
```

1. In Chrome, open `chrome://extensions` and turn on **Developer mode**.
2. Select **Load unpacked**, then choose `.output/chrome-mv3` (also copied to `dist`).
3. Open the web app you want to test and click the **Bhramastra** toolbar icon.
4. Click **Start recording**, use the app, then **Stop**. Review the test case or use **Export** (Playwright, Markdown, JSON, CSV).

For an on-demand QA audit, open **Scan**. **Quick audit** checks the active page. **Deep scan** inspects approved routes, inside Chrome or through the companion. [Exploratory Scan guide](./docs/exploratory-scan-implementation.md)

## Work as a team

Sign in from the side panel, then create or join a workspace from the ⋮ menu. Submitted test cases are reviewed by real accounts, and everyone sees runs, scans and metrics and can run suites in the [Admin Console](./docs/admin-console.md), where owners and admins also manage members, rules and CI tokens. To use your own Supabase project, see [Sign-in](./docs/sign-in.md) and [Set up the database](./docs/admin-console.md#set-up-the-database-and-functions).

## Run everything locally

With Docker Desktop installed, one command starts Docker, the local Supabase database, the extension in a development Chrome window and the Admin Console (http://localhost:5174):

```bash
pnpm install   # first time only
pnpm start
```

The local database is separate from the hosted one. Create an account in the side panel with any email address; the 6-digit code arrives at http://127.0.0.1:54324. Google, Microsoft and GitHub sign-in do not work locally. Ctrl+C stops the extension and console; `pnpm db:stop` stops the database. `pnpm start --cloud` runs against the hosted project in `.env` without Docker.

## Develop and verify

```bash
pnpm dev
pnpm typecheck
pnpm test
```

The [testing and deployment guide](./docs/testing-and-deployment.md) covers the browser test, build outputs, and loading changes into Chrome.

## Documentation

Start at the [documentation index](./docs/README.md).

| Document | What it covers |
| --- | --- |
| [Install](./docs/install.md) | Extension and companion, for testers |
| [Side panel guide](./docs/sidepanel-ui.md) | Recording, reviewing, suites, export |
| [API import](./docs/api-import.md) | Test cases from Postman, Swagger or OpenAPI files |
| [API suites](./docs/api-automation-design.md) | Automated runs, flows, baselines and CI |
| [Feature access](./docs/feature-access.md) | Features on or off per person |
| [System architecture](./docs/architecture.md) | How the parts fit together |
| [Companion and installer](./docs/companion.md) | Native messaging, packaging, security |
| [Releasing](./docs/releasing.md) | Versions, companion release, Chrome Web Store |
| [Privacy policy](./docs/privacy-policy.md) | What is handled and where it goes |

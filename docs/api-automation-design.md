# Automated API suites

Import a Postman, Swagger or OpenAPI file, press **Create automated suite**, answer only what the file cannot,
and run. This builds on [API import](./api-import.md).

## Use it

1. **Review → Import API**, choose the file, press **Create automated suite**. Nothing is sent yet.
2. Press **Set up and run the suite**. Setup shows the base URL, the sign-in the file declares, and the values
   it does not give.
3. Press **Run suite**. Reads (`GET`, `HEAD`, `OPTIONS`) run by default. To run `POST`, `PUT`, `PATCH` and
   `DELETE` too, tick the box and confirm: **use a test environment**, these change real data.
4. Read the results. Open one to see the request, the response and each check. Press **Accept as expected**
   where the file did not say what should happen, or edit the checks (status, maximum time, response fields).

Suites are under **Test repository → API suites**.

```mermaid
flowchart LR
  F["API file"] --> S["Create automated suite"]
  S --> A["Base URL, sign-in, missing values"]
  A --> R["Run"]
  R --> P["Passed"]
  R --> X["Failed"]
  R --> N["Needs review"] -->|"Accept as expected"| R
```

## What gets sent

A write body carries every field the file lets you write. Values are made from the field's name, type, format
and limits (`email`, dates, numbers inside the range); names that must be new each time get the run number
(`user{{$run}}@example.com`). Ids are never invented: they come from a create in the same run, or for a read
from the matching list. Under **Test data** you can replace any body with your own.

## Depth

Chosen before **Create automated suite**.

| Depth | Cases per operation |
| --- | --- |
| Quick | Valid request and missing required values |
| Normal | Also wrong types and values, boundaries, sign-in, unknown id |
| Deep | Also pairwise combinations and odd input: null, empty, very long, extra fields, special characters |

## Checks on large responses

You do not write a check per field. The first successful run records a **baseline**: every field path of the
response with a rule. A read is asked twice, so a value that changes by itself is not compared exactly.

| Rule | The field must |
| --- | --- |
| exact | have the same value |
| echo | equal what was sent |
| oneOf | be one of the values listed |
| format | keep the format (date, UUID, email...) |
| type | keep the type |
| exists | be there |
| ignore | (not checked) |

Later runs report differences only. Change any rule under a result.

```mermaid
flowchart LR
  A["1st run"] --> B["Baseline: path → rule"] --> C["You edit rules"] --> D["Next runs: differences only"]
```

**Business rules** say what a file cannot: `total == sum(items[*].price * items[*].qty)` or
`request.qty <= stock`. Add them in the suite (on-device AI can suggest some from field names). They are parsed
by the extension, never run as code.

## Flows

For a `POST /things` that has a matching `GET`, `PUT` or `PATCH` and `DELETE` on `/things/{id}`:

```mermaid
flowchart LR
  C["Create"] --> R["Read: sent fields come back"] --> O["Second user cannot read it"] --> A2["Create again: no crash"] --> U["Update, read again"] --> D["Delete"] --> G["Read answers 404"]
```

Flows need writes to be allowed. The second-user step needs a second account in setup. Sign-in cases also
send no credential and a wrong one. Records a flow created are removed even when a step fails, if the file
has a delete.

## Expired tokens

Nothing can force a token to expire, so the suite uses a real one that has. The first run keeps its bearer token
in memory when the token says when it expires (a JWT). A later run, after that time, sends it on each secured
**read** and expects 401 or 403. Writes never carry it. You can also paste an expired token in setup.

## Running from the Admin Console

**API suites → Run on my computer.** Your open side panel picks the request up within seconds.

```mermaid
sequenceDiagram
  actor T as Tester
  participant C as Admin Console
  participant DB as Supabase
  participant P as Your side panel
  participant API
  T->>C: Run on my computer
  C->>DB: request_api_run (ids only)
  P->>DB: claim_run_request
  P->>P: load your own copy of the suite and your sign-in
  P->>API: requests
  P->>DB: record_api_run, finish_run_request
  C-->>T: Finished, with the counts
```

- The panel runs **your own copy** of the suite, never the one stored in the workspace: otherwise someone who
  replaced a shared suite could point your password at another address.
- The suite must be on your computer and, for a sign-in with a secret, entered once since Chrome started.
- Writes are sent only when you tick the box and confirm.
- Needs migration `20261222090000_api_run_requests.sql`.

## Team and CI

- **Share with team** (on a suite) stores the suite in the workspace, without secrets. **Get team suites**
  brings it to another computer. Later runs add a summary (title, verdict, status, time) to its history.
- **Admin Console → API suites** shows each shared suite, its pass trend, the last failures and the CI files.
- **CI:** download `suite.json` and the GitHub Actions workflow. Build `api-run.mjs` with `pnpm build:server`,
  and give secrets as `BHRAMASTRA_SECRET_<NAME>`. It runs every night and on demand.
  `BHRAMASTRA_ALLOW_WRITES=true` also sends writes.
- **Jira:** a failed result has the Jira button (needs a connected workspace). Query values and response
  bodies are not sent.

## Sign-in

| Choice | Asked for |
| --- | --- |
| API key | Header or query name, key |
| Bearer token | Token |
| Basic | Username, password |
| Login request, then token | Login path, field names, username, password; the token field is found or named |
| OAuth 2.0 client credentials | Token URL, client id, client secret, scopes |
| OAuth 2.0 password | As above with username and password |
| OAuth 2.0 sign-in window | Authorization URL, token URL, client id. Authorization code with PKCE; register the redirect URL the panel shows |

The choice is picked from the file's security schemes, or from a `POST .../login` with a password field.
Secrets are held in `chrome.storage.session`: in memory, gone when Chrome closes, never in a suite, run,
test case or export.

## How a run works

```mermaid
sequenceDiagram
  actor T as Tester
  participant P as SuiteDetail
  participant R as runner
  participant Au as AuthStrategy
  participant API
  T->>P: Run suite
  P->>R: suite, secrets, allow writes
  R->>Au: signIn
  Au->>API: token or login request
  API-->>Au: token
  loop each case (POST, then reads, updates, DELETE)
    R->>API: signed request
    API-->>R: response
    R->>R: checks, remember a new id
  end
  R-->>P: results, saved as a run
```

- **Order:** creates first, deletes last. An `id` returned by `POST /payments` fills `{paymentId}`.
- **Checks:** status, content type, schema types and required fields, response headers, maximum time, field
  values. Postman assertions that [import can read](./api-import.md#limits) become checks.
- **Unknown is not guessed:** with no documented status the result is *Needs review*. A 5xx always fails.
- **Skipped:** a write that is switched off, or a value nobody supplied. The result says which.

## Design

```mermaid
classDiagram
  class HttpClient { <<interface>> send(request, signal) }
  class AuthStrategy { <<interface>> label fields signIn(context) Signer }
  class Evaluator { <<interface>> evaluate(expect, response, json) }
  class SecretStore { <<interface>> read(id) write(id, secrets) }
  runSuite --> HttpClient
  runSuite --> AuthStrategy
  runSuite --> Evaluator
  SuiteDetail --> runSuite
  SuiteDetail --> SecretStore
  HttpClient <|.. fetchClient
  SecretStore <|.. sessionSecrets
```

`src/apiRun` has no storage and no browser APIs apart from `fetch` in `http.ts`. A new sign-in method is one
entry in `AUTH_STRATEGIES` (the form is drawn from its `fields`); a new check is one `Evaluator`.

| Path | Holds |
| --- | --- |
| `src/apiRun/` | Runner, auth, checks, id capture, suite building |
| `src/features/apiSuite/` | Suite list, setup, run and results |
| `src/store/useApiSuiteStore.ts` | Suites and the last 10 runs of each (`apiSuites`, `apiRuns`) |
| `server/apiRun/` | The same runner as a command for CI |
| `src/backend/apiSuiteSync.ts` | Sharing through the workspace (migration `20261221090000`) |

## Decisions

- **The panel calls the API itself.** The extension already may reach any http(s) host, so a run needs no
  companion and no server. Only sharing uses the workspace.
- **A suite stands alone** and holds its own requests. Editing a test case's text does not change what runs;
  edit the checks in the suite.
- **Cookies of the browser are not sent and redirects are not followed**, so a run cannot act as the signed-in
  browser user or carry a key to another host.

## Limits

- A run needs the side panel open, or CI. A run asked for in the console waits for your panel.
- The expired-token check needs a JWT bearer token from an earlier run, or one you paste. Opaque tokens, API
  keys and Basic sign-in have no such check.
- Cookie-session logins, mutual TLS, request signing (such as AWS SigV4), file uploads and GraphQL are not
  supported. The browser does not let a page set `Cookie` or `Origin`.
- Response excerpts are kept locally with credential-like fields masked. They can still hold personal data.
  A shared suite holds request bodies and baseline values: share suites made against test data.
- Data made by create cases is removed only if the file has a matching delete.

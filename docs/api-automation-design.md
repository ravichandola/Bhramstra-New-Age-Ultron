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

## Decisions

- **The panel calls the API itself.** The extension already may reach any http(s) host, so there is no CORS,
  no companion and no server, and no database migration.
- **A suite stands alone** and holds its own requests. Editing a test case's text does not change what runs;
  edit the checks in the suite.
- **Cookies of the browser are not sent and redirects are not followed**, so a run cannot act as the signed-in
  browser user or carry a key to another host.

## Limits and next

- The run needs the side panel open. No CI, schedule or Admin Console run yet, and suites stay on this
  computer: they are not shared with the workspace.
- Cookie-session logins, mutual TLS, request signing (such as AWS SigV4), file uploads and GraphQL are not
  supported. The browser does not let a page set `Cookie` or `Origin`.
- Response excerpts are kept locally with credential-like fields masked. They can still hold personal data.
- Data made by create cases is removed only if the suite has a matching delete case.

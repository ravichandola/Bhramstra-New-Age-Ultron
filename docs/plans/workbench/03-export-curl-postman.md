# 03 Export: copy as cURL and Postman v2.1

Size: S. Requirements: WB-REQ-06 (copy as cURL), WB-IMP-05 (Postman export). Release: R1.
Branch: `feature/workbench-export`.

## What exists

- Importers in `packages/api-core/src/import/`? Check where the cURL, OpenAPI and Postman importers live today
  (look under `packages/api-core/src` and `web/src/features/api-workbench/ImportModal.tsx`); there is no exporter.
- The response viewer already shows "the request as sent with secrets masked".

## Goal

- **Copy as cURL** for the open request (resolved with the current profile, secrets as `$NAME` placeholders).
- **Export to Postman v2.1** for a collection or folder (a JSON download), so a team can leave or share without lock-in.

## Non-goals

Git pack (plan 13), OpenAPI export, exporting history.

## Design decisions

1. Pure functions in `packages/api-core/src/export/`: `toCurl(compiled, { shell: 'posix' | 'powershell' | 'cmd' })` and
   `toPostmanCollection(items)`. They take the compiled or saved shape, never a secret value.
2. **Secrets as placeholders:** the cURL has `-H "Authorization: Bearer $TOKEN"` and a leading comment line telling the
   person which variables to set. Postman export writes `{{token}}` variables with empty values and a collection
   variable list. Never write a resolved secret, even if the Console has one (it does not).
3. Quote correctly per shell; test with hostile values (quotes, newlines, `$()`, backticks, unicode).
4. Round trip: export, import again, expect the same request (names, order, repeated headers, bodies).
5. Multipart/binary bodies (plan 01) export as `-F name=value` / `--data-binary @file`.
6. UI: **Copy as cURL** in the request's More menu and the Command Palette; **Export…** in the collection menu with a
   format choice (only Postman for now). Downloads use a `Blob` and `<a download>`.

## Slices

1. `toCurl` with table-driven tests for every body kind, auth type, repeated header and quoting case.
2. `toPostmanCollection` with a schema check against Postman's v2.1 JSON schema (vendor the schema in test fixtures
   only) and a round-trip test with the existing importer.
3. Console: menu items, toast on copy, file download, Testing Library tests.
4. Docs.

## Acceptance

- Given a request with a Bearer secret named `token`, when Copy as cURL runs, then the text has `$TOKEN`, never a value.
- Given a collection with folders, when exported and imported again into an empty collection, then the tree and
  requests are equal.

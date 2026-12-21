# 01 Request bodies: multipart and binary

Size: M. Requirement: WB-REQ-02. Release: R1. Branch: `feature/workbench-bodies`.

## What exists

- `RequestDefinition.body` in `packages/api-contracts/src/request.ts` (and the saved form in `savedRequest.ts`) allows
  `none`, `raw` and `urlencoded`. The database check `private.api_checked_content` refuses any other `body.kind`
  ("no body, a text body or a form body").
- `packages/api-core/src/compile.ts` turns the body into the compiled request; `browserRunner.ts` and
  `browserTransport.ts` send it with Fetch.
- The Console `RequestEditor.tsx` has a body section for these three kinds.
- The OpenAPI and Postman importers drop or flag multipart and binary bodies as "needs manual work".

## Goal

A tester can send a **multipart/form-data** body (text parts and file parts) and a **binary** body (one file) from the
Workbench, save the request, and import it from OpenAPI and Postman.

## Non-goals

Streaming large uploads, resumable uploads, a file library shared with the team (files are never saved to Supabase),
GraphQL file uploads.

## Design decisions

1. **Files are never saved.** A saved request keeps the part's *name, field name and content type*, not file bytes.
   The file is picked again by each person at Send (like a secret value: kept per person). Chosen because storing
   files would put customer data in Supabase and breaks the 256 KiB request limit.
2. Contract: `body: { kind: 'multipart'; parts: Part[] }` where
   `Part = { name: string; enabled: boolean } & ({ kind: 'text'; value: string; contentType?: string } | { kind: 'file'; fileName: string; contentType: string })`;
   `body: { kind: 'binary'; fileName: string; contentType: string }`. Text values accept `{{var}}`; the credential-name
   rule from `credentialNames.ts` applies to part names that carry a value.
3. The Console keeps picked files **in page memory** (`File` objects), up to 25 MB in total, and passes them to the
   extension as `ArrayBuffer`/`Blob` on the existing execute port. The bridge message gets an optional
   `attachments` array keyed by part index (a new optional field, the bridge `protocol` stays 1).
4. The browser runner builds `FormData`/`Blob` and lets Fetch set the boundary. It never sets `Content-Type` for
   multipart itself. The "request as sent" view shows the boundary and each part's name, type and size, not bytes.
5. A saved multipart request opened by a teammate shows each file part as "Choose file…" with the saved file name as a
   hint. Send stops with a clear message when a required file part has no file.

## Slices (test first, one commit each)

1. **Contracts:** extend `body` in `request.ts`, `savedRequest.ts` and `workbenchBridge.ts` (optional `attachments`).
   Tests: schema accepts and refuses; saved content refuses file bytes and any extra key.
2. **Migration:** `<timestamp>_api_saved_request_bodies.sql` replaces `private.api_checked_content` to allow
   `multipart` and `binary` with an exact key set (no `value` on a file part, no size over 1024 characters for a
   name). Tests in `supabase/tests/` for allowed and refused shapes.
3. **Engine:** `compile.ts` resolves variables in text parts and part names, keeps order and repeated names, and
   returns a `BodySource` that lists parts. Tests: order, repeats, disabled parts skipped, secret canary.
4. **Runner:** `browserTransport.ts` builds the Fetch body from parts and attachments; size cap and the error
   `body_too_large` as a configuration error, not an API response. Tests against the fixture server (add an echo
   route for multipart in `packages/api-testing/src/fixtureServer.ts`).
5. **Console:** body kind picker gets Multipart and Binary; a parts table (name, type text/file, value or file picker,
   content type, on/off). Draft state in `draftRequest.ts`, saved state in `draftContent.ts`. Tests with Testing
   Library: add part, pick file, remove, keyboard.
6. **Importers:** OpenAPI `multipart/form-data` and `application/octet-stream` request bodies and Postman
   `formdata` and `file` modes import as these kinds (file parts empty, values of sensitive-looking fields cleared).
7. **Docs:** one paragraph in `docs/Workbench/README.md`.

## Acceptance

- Given a request `POST /upload` with a text part and a file part, when Send runs against the fixture, then the
  fixture saw a multipart body with both parts and the Console shows the part list in "request as sent".
- Given a saved request with a file part opened by someone else, when they press Send without choosing a file, then
  nothing is sent and the message names the part.
- Given a file larger than the cap, then the result is a configuration error naming the cap.

## Security

File bytes appear in no log, history row or saved revision. Test with a canary string inside a file.

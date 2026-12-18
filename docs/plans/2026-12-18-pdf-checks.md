# PDF checks: design

Size: L · Author: Claude (architect) · Status: approved and implemented. When approved, save as `docs/plans/2026-12-18-pdf-checks.md`.

## Problem
When a page shows a PDF, testers today get a capture gap (`src/content/gaps.ts` `PDF_GAP`; `background.ts:490` only spots URLs ending in `.pdf`). Flows that produce invoices, reports or exports can't check the document they produce. What testers need to check is what the PDF contains, not clicks inside the viewer.

## Feasibility (what I could establish)
- **Chrome's built-in viewer: not achievable.** It runs in a frame owned by another extension (`mhjfbmdgcfjbbpaeojofohoefgiehjai`), and the page content is drawn by PDFium, not the DOM. Content scripts can't go in. The host page gets no events from the `<embed>`. `chrome.debugger` can't attach to another extension's pages, it would show the "is debugging" bar, and even raw input would carry no element to point at. Headless Playwright has no viewer at all, so nothing recorded there can be replayed. Filling PDF forms in Chrome's viewer stays out of reach.
- **pdf.js-style viewers (react-pdf, ngx-extended-pdf-viewer, an app's own `viewer.html`) are already DOM.** The content script runs in every frame (`allFrames: true`, `content.ts:79`). Toolbar buttons, form fields and link annotations record as normal steps, and a click on the page canvas records as a canvas click at a point. `showsPdf` does not fire for them. A viewer iframe's `src` ends in `viewer.html?file=…`, and the selectors only match `.pdf` or `type=application/pdf`. Not yet confirmed by a test: field ids built from PDF object numbers (`…13R`) and pages that are only drawn when scrolled to. Slice 8 settles this.

## Goals and non-goals
- Goal: a new **`pdf` checkpoint kind** checks a PDF that the flow downloaded or opened. It can check that the text contains, does not contain or matches a value, the page count, and the file name. It works the same in the side panel's live check, in exported Playwright, in companion replay and in suite or CI runs.
- Goal: the PDF gap message says "add a PDF check to test its content".
- Non-goals: interacting inside Chrome's viewer, reading text from scanned images (OCR), password-protected PDFs, visual comparison, values typed into PDF form fields.

## Constraints and assumptions
- The MV3 worker is not involved: parsing runs in the panel, the spec process or the companion.
- Works in local and team mode, and offline (local files, local parsing).
- Existing records are untouched because `pdf` is an optional field.
- Assumption: "flows involving PDFs" means checking the document the flow produces.

## Approach
1. **Model** (`src/pdf/`), following `src/tables/`. The spec travels as JSON data, never as code.
2. **Pure core.**
   - `extractPdfFacts(bytes, pdfjs)` returns `{ fileName, pageCount, text, byteLength }`.
     - It first checks the `%PDF-` header. A file without it fails with "The file is not a PDF (starts with `<!DOCTYPE`)", which is what an expired session looks like.
     - Limits: 25 MB, 500 pages, 1M characters. Text is NFKC-normalised with whitespace collapsed, and it passes `isEvalSupported: false` to pdf.js.
   - `evaluatePdfCheck(facts, spec)` returns `{ status, message }`. It is pure and has no imports, so its `toString()` can be inlined like `tableRuntime`.
3. **Exported spec** (`src/pdf/playwright.ts`). These lines are added only when the spec has a PDF check:
   - `trackPdfs(context)` listens on every page for `download` events and for `response` events with content type `application/pdf`. It keeps `{ at, name, url, read }`, where `read` is `download.path()`+`readFile` or `response.body()`.
   - Nothing is fetched twice. Cookies, POST exports and one-time tokens work, and so do `blob:` downloads, because the browser already did the work. A headless PDF navigation becomes a download, so it is caught too.
   - `checkPdf(spec, timeout = 15000)` polls for the newest entry with that origin (and `name` pattern), then dynamically imports `pdfjs-dist/legacy/build/pdf.mjs`.
4. **Live check in the panel** (`liveSessionService.addPdfCheckpoint`).
   - Opened in a tab: the panel fetches the bound tab's URL with `credentials: 'include'` (host permissions already granted) and parses it in a lazily loaded pdf.js chunk.
   - Downloaded, a `blob:` URL, or a fetch that failed: the form shows **Choose the downloaded file** (`<input type=file>`, read locally). The panel never downloads it a second time.
5. **Companion:**
   - `pdfjs-dist` goes into the installer payload (`scripts/installer/payload.mjs`).
   - `/v1/health` reports `pdf-checks` only when the import resolves.
   - `extensionWorker` refuses to send a run to a companion that lacks it, like the table checks do (`tables/capability.ts`, made generic).
6. **Edge Functions:** `ci-suites` passes steps through untouched. No parser goes into the bundle.

## Alternatives considered
| Option | Why not |
| --- | --- |
| (c) CDP through the `debugger` permission | Can't attach to another extension's frame. The input is plugin input with no element. The infobar shows. Headless can't replay it. |
| (d) Clicks as coordinates over the embed | The host page never receives the events, and headless has no viewer to click. |
| Download the URL again in the spec | Breaks POST exports, one-time links and `blob:` URLs, and sends a second request. Watching responses and downloads avoids all of it. |
| `pdf-parse` | v1 is unmaintained (pdf.js 1.10 from 2018, with a debug read on import). v2 is a wrapper around pdfjs-dist. Use the source package. |
| Our own small text extractor inlined in the spec | Font encodings (ToUnicode, CID/Identity-H) make it wrong on real invoices. |

## Data and interfaces
```ts
// src/pdf/types.ts
export interface PdfSpec {
  version: 1;
  from: 'download' | 'opened';
  name?: string; // file-name pattern (safePattern), picks among several PDFs
  check:
    | { type: 'text'; op: 'contains' | 'notContains' | 'matches'; value: string; ignoreCase?: boolean }
    | { type: 'pageCount'; op: 'equals' | 'atLeast' | 'atMost'; value: number }
    | { type: 'fileName'; op: 'equals' | 'matches'; value: string };
}
```
- `CheckpointKind` gains `'pdf'`.
  - `CheckpointItem.pdf?` and `TestCaseStep.pdf?` are added. `selector` is `'body'`.
  - `ELEMENT_CHECKPOINT_KINDS` leaves out `pdf`. `selectableKinds` and `withAssertion` drop `pdf` details when the kind changes.
  - `isAutomatedCheck` is true only when `validatePdfSpec` passes. A value is at most 2,000 characters and the whole payload at most 4,000.
- `actualValue` stores facts only, for example "found on page 2", or "not found in invoice.pdf (3 pages, 4,210 characters)". **It never stores the PDF's text.**
- Database: a new migration (after `20261224090000`) redefines `private.validate_case_for_submit` to accept `'pdf'` when `pdf.check.type` is in (`text`, `pageCount`, `fileName`) and the payload is at most 4,000 characters. No table or RLS changes.
- `server/scan/suite/validate.ts` `validKind` accepts `pdf` only with a valid, bounded spec.
- **What works without the migration:** the panel, exports, companion replay of recordings and local suites. Only "submit for review" of a case with a PDF check needs it; until then the database rejects it with "Unsupported assertion kind: pdf."

## Failure modes
- **PDF behind sign-in:** the spec uses the browser's own response. The panel fetch includes cookies. If the login page comes back instead, the check fails with the "not a PDF" message.
- **`blob:` URLs:** caught as downloads in the spec. In the panel the tester chooses the file.
- **Over 25 MB:** "The PDF is 40 MB; the limit is 25 MB."
- **Encrypted:** "The PDF is password protected."
- **No text:** "No text found (a scanned image?)".
- **No PDF within the time limit:** "No PDF was downloaded after this step (0 seen)."
- **Exported spec without the dependency:** "PDF checks need `pdfjs-dist`: npm i -D pdfjs-dist@x.y" (the same line is in the header comment).
- **Old companion:** refused with "Update the companion to run PDF checks."
- **Old extension or companion receiving a synced `pdf` case:** both fail closed. The export throws for unknown kinds, and the validator rejects the suite.
- **Worker restart:** no effect, because no worker state is involved.

## Security and privacy
- PDF text is user data. It is parsed on the computer and never stored or uploaded, and is never sent to AI descriptions.
- Team upload: `src/pdf/redact.ts` runs the expected value, the `name` pattern and the file-name value through `redactTableText`. The summary is rebuilt from the redacted spec, like `uploadTable`.
- `matches` patterns go through `src/tables/safePattern.ts`.
- No new permissions.
- The privacy policy gets a line: "PDF checks read the PDF on this computer; only the expected values are shared."

## Testing
- **Unit tests:**
  - `src/pdf/__tests__/`: `validate` (limits, unknown types), `evaluate` (every operation, normalisation, ignoreCase, refusing a risky pattern), `extract` (node environment, real pdfjs, fixture PDFs: two pages, ToUnicode, encrypted, an HTML file, oversize), `playwright` (helpers emitted only when needed, the spec stays JSON, the inlined evaluator compiles and agrees), `redact`.
  - `exportPdf.test.ts`; `server/scan/suite` validate; `testcase` checks/validate; `PdfCheckForm`; the live service with fetch and file mocked; the console editor.
- **Database:** a PGlite test that `validate_case_for_submit` accepts a valid `pdf` payload and rejects a missing, wrong-type or oversized one.
- **E2E (needs live Chromium):**
  - `e2e/pdf-checks-live.spec.ts`. The fixture server provides: an inline PDF at a URL that doesn't end in `.pdf`, behind a cookie; a download with an attachment header; a client-side `blob:` download; and an HTML "session expired" response. It checks that the exported helper and the panel evaluator agree.
  - `e2e/pdf-viewer-recording.spec.ts` records a pdf.js viewer.

## Rollout and rollback
1. Merge the extension and companion slices. They work locally with no migration.
2. Apply the migration before merging the database slice, and say so in the PR.
3. Ship the companion installer.

To undo, hide `pdf` in the composer, and add a follow-up migration that drops the kind. Don't edit the merged one.

---

**Files**
- Add:
  - `src/pdf/{types,validate,describe,evaluate,extract,playwright,redact,capability}.ts` and their tests.
  - `src/features/overview/PdfCheckForm.tsx`.
  - `supabase/migrations/2026122xxxxxxx_pdf_checks.sql` and `supabase/tests/pdf_checks.test.ts`.
  - `web/src/domain/pdfChecks.ts`.
  - E2E fixtures under `e2e/fixtures/pdf/`.
- Change:
  - `src/types/session.ts`, `src/testcase/types.ts`: the kind and the field.
  - `src/shared/checkpointKinds.ts`: label and selectable kinds.
  - `src/testcase/{checks,validate}.ts`: carry and validate the spec.
  - `src/services/exportService.ts` (~`:306`, `:996`): helper and call.
  - `src/services/{liveSessionService,mockSessionService,sessionService}.ts`: the live check.
  - `src/features/overview/CheckpointComposer.tsx`: the entry point.
  - `src/backend/redactForUpload.ts`: redaction.
  - `server/scan/suite/validate.ts`, `server/scan/companion.ts`, `src/scan/extensionWorker.ts`: accept the kind and gate on capability.
  - `scripts/installer/payload.mjs`, `package.json`: the dependency.
  - `web/src/features/test-cases/StepInspector.tsx`: the editor.
  - `src/content/gaps.ts`: gap text.
  - Docs: `docs/recorder-capture-and-replay.md`, `privacy-policy.md`, `test-cases.md`, `testing.md`, `automation-failure-scenarios.md`.

**Suggested slices** (each 50–200 lines with its tests)
1. `PDF checks: the model (kind, spec, validation, summary)`: types, validate, describe, checkpointKinds, testcase checks/validate.
2. `PDF checks: read a PDF and evaluate a check`: evaluate, extract, `pdfjs-dist` pinned, fixture PDFs.
3. `PDF checks: export them to Playwright`: tracker, `checkPdf`, exportService wiring, self-containment test.
4. `PDF checks: the companion runs them and reports the capability`: payload, health, suite validate, worker gate.
5. `PDF checks: add one from the side panel`: form, live service (tab fetch or file chooser), mock service.
6. `PDF checks: redact them on team upload`.
7. `PDF checks: the database accepts them`: migration and PGlite test (to be applied before merge).
8. `PDF checks: review and edit them in the Admin Console`.
9. `Recorder: the PDF gap points to PDF checks; pdf.js viewers recorded as pages`: gap text, plus a locator rule that ranks object-number ids low if the spike shows it is needed.
10. `PDF checks: end-to-end tests and docs`.

**Risks**
- pdf.js adds about 2–3 MB to the extension, as a lazy chunk.
- Extracted text can split words in some PDFs. The fix is to normalise and to prefer short `contains` values.
- How Chrome sends SameSite cookies on an extension fetch must be confirmed by the e2e test. The file chooser is the fallback.
- I could not confirm a user-visible "attach refused" message from Chrome for the PDF viewer frame in this repo. The rejection of option (c) rests on Chrome's documented rule against attaching to other extensions' pages.

**Decisions for the user**
1. **Ship pdf.js in the extension** for the live check (about 2–3 MB, loaded only when a PDF check is opened), or check PDFs only at run time? Recommendation: ship it. Testers see pass or fail when they add the check.
2. **Exported specs need `pdfjs-dist`** in the user's own Playwright project. The companion and CI runs bundle it. Recommendation: accept this, with a header comment and a clear error message. The parser is too large to inline.
3. **Downloads in the live check:** the tester chooses the downloaded file, rather than the extension downloading it again. Recommendation: choose the file, because downloading again breaks one-time links and POST exports.
4. **Scope:** text, page count and file name only, with no OCR, password-protected PDFs or form-field values. Recommendation: yes. Password PDFs can come later through an environment variable.
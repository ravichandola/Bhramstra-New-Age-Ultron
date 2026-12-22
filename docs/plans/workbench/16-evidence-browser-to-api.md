# 16 Evidence: from a browser step to an API call

Size: L. Requirements: WB-EVD-01, 02, 03, WB-EXT-10. Release: R3. Branch: `feature/workbench-evidence`.
Needs plan 11 (suites) and **Browser platform C2 capture core** ([plan 03](../browser-platform/03-capture-core.md)).

**Status: partly built (branch `feature/workbench-evidence`).** Slices 1, 2, 4 and 5 are built against a fake exchange
source; slice 3 is built on the Console side only. What is left is the extension side, see "What remains" at the end.

## What exists

- Recorder steps (`src/collector/`, recording sessions in Dexie). The network tracker only counts requests in flight;
  nothing keeps requests (hence C2).
- The OpenAPI importer keeps operations in memory; no `api_operations` table.

## Goal

From a recorded browser step, show **candidate API operations** (with a confidence score and the reason), create a
**draft request** from one with the person's chosen test data, and show browser-step timing next to API timing,
labelled as separate measurements. Coverage: which operations of a spec have a test.

## Non-goals

Automatic creation of tests without review, using recorded values (tokens, ids) as test data, ML matching.

## Design decisions

1. **Operations table** (`api_spec_revisions`, `api_operations`: method, path template, operationId, tags) filled when
   a spec is imported with "Keep for matching" (default on); files are hashed so a re-import is one revision.
2. **Matching is rule-based and explainable** (pure function, `packages/api-core/src/evidence/match.ts`): method and
   path-template match, host match against the environment, time window of the step, request body keys vs schema,
   status family. Output `{ operationId, confidence 0..1, reasons: string[] }`. Table-driven tests with fixture
   recordings; thresholds are constants with tests, not magic.
3. **Candidates come from C2 exchanges** linked to a step (`stepRef`). The Console asks the extension for the
   candidates of a step (new bridge message `EVIDENCE_CANDIDATES`; the extension answers with redacted exchanges:
   method, URL with query values masked, status, content type, timing, **no bodies, no cookies, no authorization**).
4. **Draft creation (WB-EVD-02):** from the operation's spec (examples), never from recorded values; the person
   picks test data (variables or literals); the draft is unsaved until they Save.
5. **Evidence links** `api_evidence_links` (reviewed link: step, operation, request, run, source, confidence, reason,
   reviewed_by). Only a person creates or confirms a link. Other features' `security definer` RPCs may read
   operations and links in the same workspace (WB-EXT-10): write one example RPC with a test.
6. **Timing side by side:** two labelled panels ("Browser step" and "API request"), never a combined number.
7. **Coverage view:** per spec, operations with at least one reviewed link or suite step; a table with a filter.

## Slices

1. Migration for operations and links; PGlite tests.
2. Matcher with fixtures; the confidence rules written in the doc.
3. Bridge message and extension side (depends on C2 reader API).
4. Console: Evidence panel on a recorded step page, candidate list, create draft, link review.
5. Coverage page.
6. Pilot notes: measure the triage time before and after (success measure of the programme).

## Acceptance

- Given a recording whose step called `POST /orders`, then the matching operation is the top candidate with the
  reasons shown.
- Given a draft created from a candidate, then it contains no recorded token, id or cookie (canary).
- Given a low-confidence candidate, then it is listed but not pre-selected.

## Built, and how matching scores (slice 2)

Method and path are required: an operation with another method, or whose path template does not fit, is never listed.
The rest adds to a score that is exactly 1 in the best case (`CONFIDENCE` in `packages/api-core/src/evidence/match.ts`).

| Part | Points | When |
| --- | --- | --- |
| Method and path template match | 0.40 | always (required) |
| Fixed path text | up to 0.10 | share of path segments that are literal: `/orders/latest` beats `/orders/{id}` |
| Host is an environment host | +0.15 | hosts given; a host that is not one takes 0.20 off |
| Inside the step time window | +0.15 | window given, with 1 s slack either side |
| Body field names fit the schema | up to 0.10 | share of sent field names the spec declares |
| Status documented | +0.10 | exact code or family (`2xx`) |

Listed from 0.40. The top candidate is pre-selected only at 0.75 or more **and** at least 0.10 ahead of the next one;
everything else is listed but not selected. Every point has a reason string shown to the person.

## What remains (needs Browser platform C2)

Built and tested here: the migration `20270104090000_api_evidence.sql` (kept specs, operations, reviewed links,
read RPC for other features), the matcher, the `EvidenceExchangeSource` port with an in-memory fake, the
`EVIDENCE_CANDIDATES` bridge message schemas (an optional new message; the bridge stays at protocol 1), drafts from
spec examples only, and the Console Evidence panel and Coverage view. Without a connected source the panel says
"Needs capture".

Not built:

- **Extension side of `EVIDENCE_CANDIDATES`:** read the exchanges of a step from the C2 read API
  (`listExchanges({ captureId, stepRef })`), reduce each to a `RedactedExchange` (mask every query value with `***`,
  drop bodies, headers and cookies, keep only JSON body field names) and answer through the bridge. The Console then
  passes a real source into `Services.evidenceSource`.
- **Keep for matching on import:** the OpenAPI importer does not yet call `api_keep_spec` (hash the file, extract
  operations with `bodyKeys`, `statuses` and examples). Until then operations only exist when kept some other way.
- **Open the draft in the editor:** the Evidence panel shows the unsaved draft; handing it to the Workbench editor tab
  is not wired.
- **Step picker and time window:** the Console asks for a step reference by text and does not yet pass the step's
  time window; both come with the recording link.
- Slice 6 (pilot notes) and coverage from suite steps (needs plan 11).

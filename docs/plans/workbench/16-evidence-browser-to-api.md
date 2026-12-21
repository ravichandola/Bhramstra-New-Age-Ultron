# 16 Evidence: from a browser step to an API call

Size: L. Requirements: WB-EVD-01, 02, 03, WB-EXT-10. Release: R3. Branch: `feature/workbench-evidence`.
Needs plan 11 (suites) and **Browser platform C2 capture core** ([plan 03](../browser-platform/03-capture-core.md)).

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

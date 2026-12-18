# Test cases: review, web editor and revisions

A finished recording becomes a draft test case. It is reviewed in the side panel, can be edited on the web, and once authorized it can run in suites.

```mermaid
flowchart LR
  Rec["Recording"] --> Draft
  Draft -->|"Share draft (team)"| Web["Web editor"]
  Draft --> Submit["Submitted"]
  Web --> Submit
  Submit --> Approved
  Submit --> Rejected
  Rejected --> Draft
  Approved --> Suites["Manual and automation suites, CI"]
  Approved -->|"Edit: new revision"| Draft
```

## Status

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> submitted: submit
  submitted --> approved: enough approvals
  submitted --> rejected: reject
  submitted --> draft: send back or withdraw
  rejected --> submitted: resubmit
  approved --> draft: edit (new revision)
```

On one computer without an account, review uses a typed tester name and the submitter cannot authorize their own case. In a workspace, accounts are real and the database enforces who may review, the number of approvals (0 to 2) and self-approval ([Supabase backend](./supabase-backend.md)).

## Bulk authorize

**Review → Bulk authorize** submits drafts, or authorizes submitted cases, many at a time. It calls the same
store actions as a single card, so the rules above still apply: on one computer the person who submitted
cannot authorize, and in a workspace the role, approval and self-approval rules are enforced per case. Cases
that are refused are listed with the reason.

```mermaid
flowchart LR
  L["Pending cases"] --> Q{"Can go in bulk?"}
  Q -- "no: blocker or 'Needs review'" --> One["Open one by one"]
  Q -- yes --> S["Select and confirm<br/>against the spec"]
  S --> A["submit / decide for each"] --> R["Result, with reasons for refusals"]
```

The one confirmation covers every selected case, so changing the selection clears it. A case whose expected
result still says "Needs review" is never included. Eligibility is in `src/testcase/bulkReview.ts`; the screen
is `src/features/review/BulkReviewPanel.tsx`.

In the **Admin Console**, reviewers, admins and the owner get **Test cases → Bulk approve** for the cases
waiting for review. Each approval is the same database call as on one case, with the revision shown in the
list, so self-approval, the number of approvals and later changes are enforced per case. The rule is in
`web/src/domain/bulkApproval.ts`; the screen is `web/src/features/test-cases/BulkApprovePanel.tsx`.

## Web editor

The Admin Console's **Test cases** page is open to every workspace member; other pages stay for owners and admins. From Review in the panel, **Share draft and open** (local draft) or **Open in web editor** (shared case) goes straight to the case. This needs `WXT_ADMIN_URL` at build time.

- The list searches by title or step and filters by status.
- A case shows as a step list or as a full-screen flow diagram. Both edit the same draft.
- Steps can be added, edited, reordered, copied, removed or taken from the step library (approved steps and saved flows).
- Saving uses a revision number: if someone else saved first, your edits stay on screen with a reload option.
- Validation separates problems that block review (no title, no included step, no expected result or check, broken references) from gaps in automation (a step with no recorded action). The database checks the first group again on submit.

### Table checks in the editor

A step with a table check shows its check in the step list. Select the step to change the check, the row, the column and the expected values, in the same fields as the side panel. A check that cannot run (an empty column name, a pattern that does not compile or that repeats a repeated group) blocks review and says why. A table check that arrived incomplete (from an older version or a broken sync) shows a note instead of the fields; remove the step and add the check again.

**Add table check** appears above the steps when the draft already has a table step. It adds a check on a table the recording captured, and the new step runs in its place in the order without needing a recorded action. The console cannot read a live page, so adding a check for a table that was never recorded as a table check is not possible: record one table check in the side panel first. See [Table and grid checks](./recorder-capture-and-replay.md#table-and-grid-checks).

### PDF checks in the editor

A step with a PDF check shows its check in the step list. Select the step to change what to look for (text, number of pages, file name), whether the PDF is downloaded or open in a tab, and an optional name pattern. A check that cannot run (empty text, a pattern that does not compile or that repeats a repeated group) blocks review and says why. **Add PDF check** is always there: the console needs no recording for it, because the PDF is only read when the test runs. See [PDF checks](./recorder-capture-and-replay.md#pdf-checks).

## Revisions

Editing an approved case starts a new revision under the same id. The approved version is kept as a snapshot, so suites, the companion and CI keep running it until the new revision is approved (`resolveApprovedTestCase` in `src/testcase/published.ts`).

```mermaid
sequenceDiagram
  actor Author
  actor Reviewer
  participant DB as Database
  participant Suite
  Author->>DB: edit_approved_test_case
  DB->>DB: keep published snapshot, revision + 1
  Suite->>DB: run
  DB-->>Suite: snapshot (old approved version)
  Author->>DB: submit_web_test_case
  Reviewer->>DB: review_test_case (approve)
  DB->>DB: replace snapshot
```

## Step features

| Feature | Behaviour |
| --- | --- |
| **If / Else** | An If step checks a condition without failing the test and chooses which steps run. Built in the web editor; the panel shows it and can move or remove it. |
| **Wait** | Per step: a longer time limit for a slow page, or a fixed pause before the step (up to 600 seconds). |
| **Optional step** | Done when its element appears, skipped otherwise. |
| **Data rows, shared elements, reusable blocks, self-healing** | [Test maintenance](./test-maintenance.md) |
| **Page warnings** | A step that would run on another page than it was recorded on is flagged, with a one-click fix. |

## Code

| Area | Source |
| --- | --- |
| Model, generation, validation, branching, waits, published revision | `src/testcase/` |
| Panel review | `src/features/review/` |
| Web editor | `web/src/features/test-cases/`, `web/src/domain/` |
| Server rules | `supabase/migrations/2026121609…` to `2026121611…` |

## Not built

Loops and general integrations in a case. The database has a `tcm_enabled` workspace switch and `record_tcm_event` counters, but no screen or client code uses them yet.

# Epic: Test Case Management on the web

**Status** — Proposed  
**Primary users** — Testers who maintain recorded journeys and reviewers who authorize changes  
**Outcome** — A tester can record a journey in Chrome, open that exact case in a web editor, change its execution order and checks, submit it for review, and run the approved version through the existing automation suite.

## Product scope

Add **Test Case Management** to the extension’s Repository header. A case-level **Open in web editor** action in Review opens the exact case. The web workspace provides a searchable case list and a full-page editor. Show an ordered Steps view by default and a connected Flow view for the same sequence. Both views edit the same draft and make the execution order explicit.

Keep recording, element picking and local replay in the extension. The first release supports recorded actions, existing Blocks, optional steps and data sets. General branching, loops, arbitrary code and hosted execution are outside the first release. Bhramastra owns the editor and uses its existing Playwright execution path.

## What the repository already provides

| Area | Existing behavior | Implication for this epic |
| --- | --- | --- |
| Capture and review | Finished recordings become drafts. Test steps refer to recorded actions. Review supports reordering and copying or moving steps between cases. | Preserve stable step identity, recording and locator references, and test data mappings when editing. A label edit does not change the browser action. [Generator](../src/testcase/generate.ts), [transfer](../src/testcase/transfer.ts), [review store](../src/store/useTestCaseStore.ts) |
| Test maintenance | Blocks, shared Elements, assertions, optional steps and data sets already exist. The current worktree also contains in-progress page context and navigation diagnostics. | Reuse the existing model. Treat the page diagnostics as a possible validator input once landed. [Maintenance design](./test-maintenance-design.md), [case model](../src/testcase/types.ts), [preparer](../src/features/regression/preparer.ts) |
| Web app | A shared case deep link opens a read-only page. The current console limits entry to owners and admins. | Add a workspace member area and preserve the admin gate for administrative screens. Share the existing web app shell and auth. [Web app](../web/src/app/App.tsx), [case screen](../web/src/features/test-cases/TestCaseDetailPage.tsx) |
| Storage and review | New drafts are local until shared. Supabase enforces review roles and workspace membership. Its submit function rejects changes to already approved cases. Recording attachments are configurable by workspace. | Add explicit draft sharing and revision submission. Keep the approved version available while a replacement is reviewed. [Sync](../src/backend/testCaseSync.ts), [review migration](../supabase/migrations/20261211090000_test_case_review.sql), [backend guide](./supabase-backend-plan.md) |
| Execution and results | The companion and CI ZIP generate Playwright specs. A separate CI endpoint serves approved suites. Manual and automation suites reference case IDs. Step evidence currently joins on the generated step title. | Preserve suite membership, audit all three execution paths, and connect evidence to the revision and step that actually ran. [Run request](../src/regression/runModel.ts), [runner](../server/scan/suite/runner.ts), [CI export](../src/regression/ciExport.ts), [CI endpoint](../supabase/functions/_shared/ciSuites.ts), [step detail](../src/regression/stepDetail.ts) |

## Stories

### TCM-01 — Open Test Case Management from the extension · P0

As a tester, I want to move from the case I’m reviewing to its web editor without searching for it again.

- Repository opens the workspace case list. Review opens the exact shared case, including after web sign-in.
- Testers and reviewers can enter their workspace; admin-only routes retain their current role checks. A nonmember cannot read case data or attachments.
- The list supports title search and status filters, with clear loading, empty, missing-case and access states. Existing shared case links still work.
- A guest, offline user or user without a configured web destination can continue local Review. A local case gets an explicit **Share draft and open** action once TCM-02 is available.

### TCM-02 — Share and save a workspace draft · P0

As a tester, I want to continue a local draft on the web and resume it later.

- Sharing creates one workspace draft under the same case identity. Retrying after a timeout does not create a duplicate or submit the case for review.
- The draft has server-checked edit permissions and a revision token. A stale save keeps the user's edits available and offers a reload or conflict recovery. It does not silently overwrite a teammate's save.
- Use the existing workspace recording policy and redaction before upload. Raw passwords, cookies and local login state stay off the web. If there is no permitted recording attachment, the editor shows which edits are text-only and which need a recording.
- Extension sync receives web changes without discarding unsynced local edits. The UI shows saving, saved and failed states.

### TCM-03 — Edit a recorded sequence on the web · P0

As a tester, I want to see and change which steps run and in what order.

- Steps and Flow show the same ordered draft. Reorder via drag or keyboard controls. Select a card to edit action description, expected result, automated check, and included or optional state where supported.
- Copy, remove and reorder operations preserve existing action, tab, frame and data set references. Copying a step gives it its own step ID. Existing cross-case transfer remains available in the extension. Equivalent web transfer can follow after sequence editing ships.
- Show reusable Blocks as expandable cards with the steps they will execute. Opening a case and saving without changes preserves legacy step semantics and unknown fields.
- The user can distinguish a recorded action, an executable assertion and a manual-only instruction. Changing descriptive text does not change the captured click or typed input.

### TCM-04 — Validate before review or replay · P0

As a tester, I want to find and fix problems at the affected step before someone else tries to run the case.

- Report missing title, no included steps, missing expected results, invalid assertion inputs, unresolved required action or Block references, and broken data set references. Link each error to the relevant field or card.
- Separate review blockers from automation readiness. A valid manual-only case can still be reviewed. An automation case with missing execution data explains what to record or repair.
- Surface page context mismatches as warnings when supported by the recorded context. Suggest inspecting the referenced page before changing the sequence.
- Reuse shared validation where practical. Server mutations enforce required invariants, even if the browser skips its checks.

### TCM-05 — Review a revision while the approved case stays runnable · P0

As a reviewer, I want to see what changed and approve exactly that revision.

- Editing an approved case creates a new revision under the same case identity. Existing manual and automation suites continue to reference the last approved revision during draft and review.
- Review shows changes to execution order, assertions, optional steps and Block references. Existing approval counts, self-approval rules and reviewer roles apply to the submitted revision.
- Approval promotes the reviewed revision atomically. A stale approval is rejected. Sending back or rejecting a revision preserves the prior approval and suite membership.
- Existing approved cases work as their first revision without rerecording. Resolve and record the Block/Element versions used for a published revision before enabling the new publishing flow, so a dependency edit cannot silently change approved execution. Decide how accepted locator repairs become a new revision or an audited override before rollout.

### TCM-06 — Run the approved revision and inspect results · P0

As a tester, I want the suite to run the approved workflow and show me where it failed.

- The web case exposes **Open in extension to run** or clear instructions to resume the existing Repository run path. It shows the workspace and case identity so the user can confirm what will run.
- Companion replay, CI ZIP and the shared CI suite feed resolve the same approved revision and dependencies. Contract checks cover Block expansion, Elements and data set variants. Legacy cases remain runnable.
- Record the revision ID with new runs and map available step evidence to stable step IDs, including repeated Block steps and data variants. Old reports still open. Results state when per-step evidence is unavailable.
- Keep credentials in the existing local companion and CI secret flows. Verify a signed-in fixture and a test with a failing assertion through the normal run entry points.

### TCM-07 — Verify rollout and protect existing work · P0

As a workspace owner, I want to introduce the web editor without disrupting offline recording or existing test suites.

- Gate the feature by workspace until the editor, revision migration and execution checks pass together. Existing clients must continue to read and run supported cases. Define behavior for old clients before enabling a schema they cannot execute.
- Run a two-account end-to-end test from extension recording to web edit, review, approval, companion replay and result display. Verify guest/offline, recording attachments disabled, wrong workspace, concurrent saves and rejection with an older approved revision.
- Test role rules in the database, editor keyboard navigation in browser tests, and published revision parity with representative Playwright and CI fixtures. Add a rollout check for failed handoffs, failed saves and publish failures using counts that exclude step content and secrets.

### TCM-08 — Add one conditional path · P1, separate release

As a tester, I want to express a real alternate journey when an optional step or data set is insufficient.

- Start with a supported condition using an existing check, such as **If the consent banner is visible, dismiss it; otherwise continue**. Use a fixture where both paths are observable. Display the chosen and skipped paths in results.
- Define a versioned workflow format with one start, validated paths, allowed node types and deterministic execution. Reject disconnected nodes, incomplete branches and cycles before approval. The Playwright runner and CI must agree on the same workflow version.
- Keep loops and general integrations as separate proposals. Advance this story only after observing recurring cases that need a true branch.

## Delivery order and release gate

1. **Web entry and drafts** — TCM-01 and TCM-02. Release the handoff pilot when a recorded draft can reach the correct workspace and survive a round trip.
2. **Editing and review** — TCM-03 through TCM-05. Enable editing approved cases after revision behavior is available and tested.
3. **Execution and rollout** — TCM-06 and TCM-07. Release the epic when a real edited journey can be approved and replayed with evidence tied to that version.
4. **Conditional execution** — TCM-08, after the linear editor and suite parity are in use.

Suggested pilot measures are handoff completion, time from recording to submitted revision, save conflict rate and the share of edited cases that replay successfully. Establish a baseline during the pilot before setting targets.

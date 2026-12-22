# 12 Acceptance and review

Use this after the last phase, and as the reviewer's checklist on every phase PR.

## End-to-end acceptance (with the fixture spec)

1. Spec Hub → import `fixtures/shop.openapi.json` → **Plan tests with Autopilot** → plan created.
2. Overview: 11 operations in the order from phase 2; one ambiguous input, one unresolved.
3. Header: 26 ready, 24 waiting for answers, 6 open questions.
4. Answer: producer `POST /products`, sku `ABC-1234`, storeCode `BLR-01`, both validation questions `400`, 409 rule
   (yes, expect 409). Header: 0 open questions, nothing waiting.
5. Accept all ready. Generate → folder `Autopilot/Autopilot Shop/<group>`, 4 suites, the `Orders` suite with 16 steps
   in the phase 7 order.
6. Generate again → everything `unchanged`. Edit one generated request by hand, generate again → it is listed under
   "kept your edits" and its suite pins your revision.
7. Run the `Orders` suite against a fake server (a mock server from the existing Mock Servers page is enough) →
   Report shows the three Orders operations with their verdicts and the rest as not run.
8. With Chrome built-in AI ready in the extension (and no cloud key): **Suggest business questions with AI** adds
   questions labelled *Suggested by AI*; answering one with a rule adds a scenario; skipping one adds nothing.
9. With neither Chrome AI nor a cloud key: the AI button is replaced by the note; steps 1 to 7 still work.

A 100-operation spec (generate one with a script in the test, not by hand): plan builds in under 1 second, Generate
shows progress, no suite over 100 steps.

## Review focus

The inputs most likely to break this for a real user, though no single phase's happy path exercises them. Each has a
test in the phase named.

| Input or condition | Expected behaviour | Test in |
| --- | --- | --- |
| A spec with no `400`/`422`/`401` anywhere (very common) | Negatives and unauthorized scenarios are `blocked` with one question per operation and subject, never a default status | phase 5 (`POST /orders` validation) |
| The spec changes after answers were given | Answers whose question still exists keep working; the rest are listed as old answers; nothing crashes | phase 5 (`staleAnswerIds`), phase 8 (new revision note) |
| A person edits a generated request, then regenerates | Their edit stays; the suite uses their revision | phase 7 (`keptEdits`) |
| Generate fails halfway (network) | The mapping of what was created is saved; the next run updates instead of duplicating | phase 7 (failure on 5th create) |
| A credential in an answer, a body field or AI input | Refused in the answer form and schema; credential fields become secrets in the environment; never sent to AI | phase 1, phase 3, phase 8, phase 10 |

## Reviewer checklist

- [ ] No expected status, value or rule appears that the spec or a person's answer does not give. Grep the new code
      for literal `400`, `401`, `422` outside tests and the trigger tables: each must come from the spec or an answer.
- [ ] No path from AI output to a scenario except `buildTestPlan` handling a person's `rule` answer.
- [ ] Engine output is stable: no `Date.now()`, `Math.random()` or unordered `Object.keys` in `packages/api-core/src/autopilot/`.
- [ ] Every limit is from `AUTOPILOT_LIMITS` or an existing `*_LIMITS` constant.
- [ ] Layer rules hold (`web/src/__tests__/architecture.test.ts`); colours from tokens (`pnpm lint:design`); shared UI
      pieces from `@bhramastra/ui`.
- [ ] The migration has RLS, private tables, `security definer` functions with `set search_path = ''`, PGlite tests,
      and the PR says it must be applied before merging.
- [ ] Docs: `docs/api-autopilot.md` matches what was built; the status line at the top of
      [README](./README.md) is updated (which phases are built).

## Definition of done for the whole programme

All ten phases merged, the end-to-end acceptance passes, `pnpm verify --full` is green on `main`, and the README of
this folder says **Status: built** with a list of what was left out and why.

# Voice driving and exploratory testing

Two ways for Vaayu to act, both built on the **AI Tester** that is already in the extension:

- **Tell mode:** the tester says a step, Bhramastra does it on the page, and it is recorded.
- **Explore mode:** Bhramastra walks the app on its own, looks at each new screen, and reports what seems wrong.

Both act only inside the AI Tester's own test window, through the DOM. Neither watches or controls the computer's
screen ([ADR-V02](./06-decision-log.md#adr-v02-vaayu-is-not-a-screen-agent) still holds).

## 1. What already exists

| Capability | Today | Missing for Vaayu |
| --- | --- | --- |
| Act on a page from an instruction | AI Tester: click, type, select, press, scroll, navigate (`src/agent/`) | One goal per run. No step-by-step conversation. |
| Record what it did | A run records the actions and leaves a draft test case in Review | A session that stays open across commands |
| Explore and report bugs | `report_bug` with severity, a page-by-page budget, browser diagnostics as evidence | No look at the rendered screen. No business rules to judge against. |
| Sign in without speaking secrets | `{{username}}` and `{{password}}`; the model never sees the values | — |
| Ask before risky actions | Approval prompt (`safety.ts`) | — |
| Replay a known flow without AI | Reusable blocks and saved logins | Choosing one by voice |

## 2. Tell mode

```mermaid
sequenceDiagram
  actor T as Tester
  participant P as Side panel
  participant S as Speech
  participant B as Block matcher
  participant A as AI Tester
  participant W as Test window
  participant R as Recorder

  T->>P: hold shortcut and say "login karo"
  P->>S: short audio clip
  S-->>P: text
  P->>B: match a saved block or login
  alt saved block
    B->>W: replay its steps (no model call)
  else new step
    P->>A: instruction, small step budget
    A->>W: act through the DOM
  end
  W->>R: real page events
  R-->>P: steps appear on the timeline
  T->>P: "check karo ki duplicate naam pe error aaye"
  P->>R: checkpoint + candidate rule
  T->>P: "ho gaya"
  P->>P: draft test case in Review
```

| Rule | Detail |
| --- | --- |
| Push to talk | A keyboard shortcut or mic button. No always-on listening and no wake word. |
| Steps come from the page | The test case is built from the events the recorder saw, never from the agent's claim that it acted. |
| Saved flows first | A command that names a reusable block or saved login replays it. If two match, ask. |
| Correcting | "Nahi, woh wala button" removes the last step from the draft and tries again. The page is not undone, and the panel says so. |
| Taking over | If the agent is stuck, the tester clicks and types in the test window. Those actions are recorded too. |
| Stop | "Stop" or "ruko" as the whole utterance stops the run (`is_stop` in the reused code, with Hindi words added). |
| Approval | By click only, never by voice: a misheard approval is hard to notice. |

**Speech for commands.** Batch transcription after Stop is too slow here. `vaayu-speech` gets one authenticated HTTPS
endpoint that takes a clip of at most 30 seconds and returns text, using the reused adapters and the workspace's
`stt_policy`. Target: the action starts within 3 seconds of releasing the key (p90), measured by spike S8.

## 3. Explore mode

Three layers of judgment, cheapest and most certain first:

| Layer | Judges | Certainty | Needs |
| --- | --- | --- | --- |
| 1. Browser signals (exists) | Console errors, failed requests, 4xx/5xx, security headers | High | — |
| 2. Approved rules | "Name longer than 64 was accepted", "a viewer could delete" | High, because a person approved the expectation | Phase 1 and 3 rules |
| 3. Looking at the screen (new) | Overlapping or cut-off text, broken images, empty states, unreadable contrast, a message that does not fit what just happened | Low: **suspected** only | Screenshot and a vision-capable model |

```mermaid
flowchart LR
  Start["Start: address, account,<br/>optional goal (typed or spoken)"] --> Obs["Observe page"]
  Obs --> Act["Choose next action<br/>(unvisited first, then rule edge cases)"]
  Act --> Sig["Browser signals"]
  Act --> Rule["Compare with approved rules"]
  Act --> New{"New screen state?"}
  New -- yes --> Look["Screenshot, mask inputs, ask vision model"]
  Sig --> F["Finding with evidence"]
  Rule --> F
  Look --> F2["Suspected finding"]
  F --> H["Human: confirm or dismiss"]
  F2 --> H
  H -->|confirm| Out["Jira issue and/or draft test case"]
  Act --> Obs
```

- **Screenshots** come from the test window only (the debugger is already attached there). One per new screen
  state, not one per step: each costs about 1,000–1,800 input tokens.
- **Masking:** password, email, phone, one-time-code and card inputs are masked before the image leaves the computer.
  Text that the page itself prints cannot be masked, so Explore mode is for test environments with test data.
- **A visual finding never fails a test.** It waits for a person. Only deterministic checks fail a replay.
- **Dismissed findings are remembered** per app, so the same one is not reported again.
- The on-device model is not relied on for visual checks. They need a vision-capable model.

## 4. Requirements

| ID | Requirement | Priority | Phase |
| --- | --- | --- | --- |
| VY-TEL-01 | A push-to-talk command runs as one instruction in a test window that stays open, with recording on, until the tester ends the session | Must | T |
| VY-TEL-02 | A command that names a saved block or login replays it with no model call | Must | T |
| VY-TEL-03 | "Check that …" adds a checkpoint; the sentence is kept as a candidate rule | Must | T |
| VY-TEL-04 | Ending the session produces a draft test case in the existing Review | Must | T |
| VY-TEL-05 | Risky actions still ask for confirmation by click | Must | T |
| VY-EXP-01 | Visual check of each new screen state, inputs masked, findings marked *suspected* | Must | E1 |
| VY-EXP-02 | Findings list with evidence; confirm or dismiss; confirmed ones become a Jira issue or a draft test case | Must | E1 |
| VY-EXP-03 | Exploration uses approved rules as expectations and tries their boundaries and denied roles | Should | E2 |
| VY-GEN-07 | Generated negative and role tests are run before review, and the reviewer sees pass or fail with a screenshot. A test without a run is marked "not run". | Should | 3 |

## 5. Use cases and acceptance

| ID | Use case | Accepted when |
| --- | --- | --- |
| UC-13 | Build a test case by speaking | In E2E with a fake audio file, three spoken commands on a fixture app produce a draft whose steps replay green |
| UC-14 | "Explore the folders screen" | Seeded defects (cut-off label, broken image, failing request) are found, and the visual ones are marked suspected |
| UC-15 | Run negatives, then approve | Each generated draft shows its run result before the approve button is used |

## 6. Delivery

| Phase | Content | Estimate | Gate |
| --- | --- | --- | --- |
| **T: Tell mode** | Persistent AI Tester session, command endpoint in `vaayu-speech`, block matching, checkpoints by voice | 4–5 weeks | ≥ 80% of spoken commands on 3 real apps do the intended step without a manual fix |
| **E1: Visual checks** | Screenshot, masking, vision check, findings list | 2–3 weeks | At least half of suspected findings are confirmed by testers |
| **E2: Rule-guided exploration** | Approved rules as expectations | 3 weeks, after Phase 3 | Finds seeded rule violations |

**Order:** 0 → **T** → **E1** → 1 → 2 → 3 → **E2** → 4. Tell mode comes first because most of what it needs already
exists and it shows value without the rule store. Until Phase 1, "check that …" sentences are stored but not reviewed
as rules.

**Spikes added to Phase 0:** S8, command latency and Hinglish accuracy on short clips (Web Speech against the server
endpoint). S9, precision of the visual check on 30 seeded and real screens.

## 7. Open decision

**Whose model key drives Tell and Explore mode?** The AI Tester today uses the person's own key, or Chrome's
on-device model. Extraction and generation use Bhramastra's keys
([ADR-V11](./06-decision-log.md#adr-v11-vaayu-needs-a-workspace-bhramastra-holds-the-vendor-keys)). Using the person's
key ships sooner and costs us nothing, but each tester has to add a key. Recommendation: start with the existing
connection in the dogfood phase, and add a workspace-key proxy before the closed beta.

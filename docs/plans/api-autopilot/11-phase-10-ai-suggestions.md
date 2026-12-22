# Phase 10: AI suggestions (optional)

Branch: `feature/api-autopilot-ai`. Size: M. Needs: phase 8.

**Goal:** AI reads the shape of the spec and suggests **business-rule questions** the team should answer, for
example "Can an order be cancelled after it is paid?". AI never writes a test, an expected status, a value or a check.
A suggestion becomes a test only when a person answers it with a rule (phase 5). Without AI configured, nothing else
changes.

## Providers, in order (decision D10)

1. **Chrome built-in AI** (Gemini Nano) through the extension: free, no key, nothing leaves the machine. Task 10.2.
2. **Cloud fallback**: Edge Function `autopilot-suggest` with the operator's `ANTHROPIC_API_KEY`. Task 10.3.
3. Neither available → a note in the UI; everything else works.

The Console picks the first provider whose `availability()` is `ready`. The person can switch to the other in a small
select when both are ready ("On this computer (Chrome AI)" / "Cloud AI"), default Chrome AI.

Before writing the cloud model call, load the `claude-api` skill and follow it for the current request format, model ids
and structured output. The rules below are the product rules; the skill is the API reference.

## How the rule "AI does not assume" is enforced in code

1. The output schema (`aiSuggestionsSchema`, phase 1) only has `operation`, `title`, `question`, `why`. A strict
   object: an extra key fails parsing and the whole suggestion is dropped.
2. `acceptAiSuggestions` turns each suggestion into a `Question` with `kind: 'business_rule'`, `answerType: 'rule'`,
   `origin: 'ai'`. There is no code path from a suggestion to a scenario.
3. The prompt tells the model to ask, not decide (exact text below), and the Console labels these questions
   *Suggested by AI*.

## Interface

```ts
// packages/api-core/src/autopilot/aiInput.ts
export interface AiOperationSummary {
  operation: OperationKey; summary?: string; tags: string[];
  params: { name: string; in: string; required: boolean; type: string; enumValues?: string[] }[];
  bodyFields: { name: string; type: string; required: boolean; enumValues?: string[] }[]; // top level + one nested level as "parent.child"
  responses: { status: string; description?: string }[];
}
export interface AiRequestChunk { specTitle: string; operations: AiOperationSummary[]; existingQuestions: string[] }
export interface AiBudget { maxOperations: number; maxBytes: number }
export const AI_BUDGETS = { onDevice: { maxOperations: 5, maxBytes: 6_000 }, cloud: { maxOperations: 25, maxBytes: 100_000 } } as const;
export function summarizeForAi(snapshot: SpecSnapshot, plan: TestPlan, budget: AiBudget): AiRequestChunk[];
export const AI_SYSTEM_PROMPT: string;            // the exact system prompt below, shared by both providers
export function aiUserMessage(chunk: AiRequestChunk): string;
export function aiSuggestionsJsonSchema(max: number): Record<string, unknown>; // JSON Schema of { suggestions }
export function acceptAiSuggestions(raw: unknown, snapshot: SpecSnapshot, plan: TestPlan): Question[];

// web/src/application/ports.ts
export type AiSuggestOutcome =
  | { status: 'ok'; suggestions: unknown }   // parsed by acceptAiSuggestions, never trusted
  | { status: 'not_configured' }
  | { status: 'error'; message: string };
export type AiProviderState = 'ready' | 'needs_download' | 'unavailable' | 'not_configured';
export interface AutopilotAiPort {
  readonly kind: 'on_device' | 'cloud';
  readonly budget: AiBudget;
  availability(workspaceId: string): Promise<AiProviderState>;
  suggest(workspaceId: string, chunk: AiRequestChunk, signal?: AbortSignal): Promise<AiSuggestOutcome>;
}
// services: autopilotAi?: AutopilotAiPort[]   // in provider order: on-device first
```

**`summarizeForAi`:** follows the `budget` (chunks of at most `maxOperations` operations and `maxBytes` of JSON; an
operation that alone exceeds `maxBytes` is sent with `bodyFields` cut until it fits). No examples, no servers, no security scheme details, nothing from answers or runs.
Descriptions and summaries cut to 300 characters. Credential-named params and fields are left out. Chunks in plan order. `existingQuestions` = prompts of the plan's
`business_rule` questions for the chunk's operations (so the model does not repeat them).

**`acceptAiSuggestions`:** parse with `aiSuggestionsSchema` (failure → `[]`); drop suggestions whose `operation` is not
in the snapshot; drop near-duplicates (same operation and same `question` after lower-casing and collapsing spaces,
also against existing questions); id `q:ai:<stableHash(operation + '\n' + normalised question)>`; `subject` = that
hash; `prompt` = `question`; `hint` = `why` cut to 300; at most `AUTOPILOT_LIMITS.aiSuggestionsPerCall`. Sorted by id.

## Chrome built-in AI through the extension

New optional bridge message pair in `packages/api-contracts/src/workbenchBridge.ts`, the same way
`EVIDENCE_CANDIDATES` was added (`packages/api-contracts/src/evidence.ts`): `BHRAMASTRA_WORKBENCH_AI_SUGGEST` with
`{ version, workspaceId, system, user, schema, probeOnly }` (`user` at most 8 KB, `schema` at most 4 KB) and
`BHRAMASTRA_WORKBENCH_AI_SUGGEST_RESULT` with `status: 'ok' | 'needs_download' | 'unavailable' | 'check_failed' |
'incompatible'` and `output?: unknown`. `probeOnly: true` only reports availability.

Extension side: where the other bridge messages are handled (search `BHRAMASTRA_WORKBENCH_EVIDENCE_CANDIDATES` under
`src/`), add a handler that checks the sender is an allowed Console origin exactly as the other handlers do, then
calls `chromePromptProvider.availability()`: `available` → `generateJson({ system, prompt: user, schema })` and
return `ok` with the output; `downloadable`/`downloading` → `needs_download` (the model download needs a user gesture
inside the extension, so the Console tells the person to open **side panel → Scan → AI tester** once); anything else
→ `unavailable`. Parse errors from the small model → `check_failed`. Feature switch: the existing **AI tester**
feature off → `unavailable`.

Console side: `web/src/infrastructure/workbench/chromeAiAdapter.ts` implements `AutopilotAiPort` with
`kind: 'on_device'`, `budget: AI_BUDGETS.onDevice`, sending `AI_SYSTEM_PROMPT`, `aiUserMessage(chunk)` and
`aiSuggestionsJsonSchema(10)` through the existing bridge connection (`chromeConnection.ts`). Ten suggestions per
chunk keeps the small model's output short.

## Cloud fallback: Edge Function `autopilot-suggest`

`supabase/functions/autopilot-suggest/index.ts` (thin, Deno) and `supabase/functions/_shared/autopilotSuggest.ts` (the
logic, tested with Vitest, no imports from `packages/`: the shared folder is plain TypeScript, see
`securityChallenge.ts` for the style and the dependency-injection shape).

```ts
export interface AutopilotSuggestDeps {
  apiKeyConfigured: boolean;
  isMember(authorization: string, workspaceId: string): Promise<boolean>; // checks the caller's Supabase JWT
  callModel(input: { system: string; user: string; maxSuggestions: number }): Promise<unknown>;
  log(event: { workspaceId: string; operations: number; suggestions: number; ms: number }): void; // no content
}
export async function handleAutopilotSuggest(req: Request, deps: AutopilotSuggestDeps): Promise<Response>;
```

Behaviour:

- `POST` only (else 405); `OPTIONS` answers CORS the way other functions do.
- No `ANTHROPIC_API_KEY` → `200 { status: 'not_configured' }`.
- Missing or bad `Authorization`, or not a member → `401` / `403`.
- Body over 120 KB, more than 25 operations, or a malformed shape (check by hand: arrays, strings, lengths) → `400`.
- Model call fails or times out (30 s) → `502 { status: 'error', message: 'The AI service did not answer. Try again later.' }`.
- Success → `200 { status: 'ok', suggestions: <model output> }`. The function does a first shape filter (drop items
  without the four string fields, cap at 40); the Console parses again with the real schema.
- Never log the spec, the prompt or the output; only the counts in `log`.

Model call (in `index.ts`, through the Anthropic Messages API): model from env `AUTOPILOT_AI_MODEL`, default
`claude-opus-5-5`; one tool `suggest_business_questions` whose `input_schema` is the JSON Schema of
`{ suggestions: AiSuggestion[] }` (max 40 items, the character limits as `maxLength`), `tool_choice` forced to that
tool; return the tool input. `max_tokens` 4000.

System prompt (exact):

```text
You help a QA team test an HTTP API from its OpenAPI description. You will get a list of operations with their
parameters, body fields and declared responses. Your only job is to point out business rules the description does
not state but that a tester would need to know, and to phrase each one as a question for the team.

Rules:
- Ask, never decide. Do not state what the API does or should do. Do not propose expected status codes, values or
  checks.
- One question per suggestion, about one operation, answerable by someone who knows the product.
- Prefer rules about state, limits, permissions, ordering, money, time and uniqueness (for example: "Can an order be
  cancelled after it is paid?").
- Do not ask about things the description already states (required fields, types, enums, formats, declared statuses).
- Do not repeat any question listed under "Already asked".
- At most 40 suggestions. Fewer good questions beat many weak ones.
```

User message: `Spec: <specTitle>\n\nOperations (JSON):\n<operations>\n\nAlready asked:\n- <question>...`.

Deploy notes go in `docs/api-autopilot.md`: `supabase secrets set ANTHROPIC_API_KEY=...` (operator, once),
optional `AUTOPILOT_AI_MODEL`, `supabase functions deploy autopilot-suggest`. The key is never in the browser, the
repository or a log.

## Console

`web/src/infrastructure/supabase/autopilotAiGateway.ts` (`kind: 'cloud'`, `budget: AI_BUDGETS.cloud`; availability:
a call with an empty operations list answers `not_configured` or `ok`) calls the function with the user's session (the way other
Edge Function calls in `web/src/infrastructure/supabase/` do) and maps the outcomes. In the Questions tab, a button
**Suggest business questions with AI** runs the chunks in order with a progress line and a **Stop** button (abort
signal), appends accepted questions to `state.extraQuestions` (respecting `AUTOPILOT_LIMITS.extraQuestions`; above it,
show "The plan already has the maximum number of extra questions") and saves. No provider ready → the button is
replaced by a note: "AI suggestions need Chrome's built-in AI (open the Bhramastra side panel → Scan → AI tester once
to download it) or cloud AI set up on this server. Everything else works without them."

A short line under the button, always visible: "AI only suggests questions. Nothing is tested until someone on your
team answers."

## Tasks

### Task 10.1 `summarizeForAi` and `acceptAiSuggestions`

- [ ] Failing tests in `aiInput.test.ts`: with `AI_BUDGETS.cloud` the fixture gives one chunk of 11 operations and with `AI_BUDGETS.onDevice` three chunks (5, 5, 1); no `example` text (`BLR-01`)
  and no server URL appear anywhere in `JSON.stringify(chunks)`; a 600-character description is cut to 300; a
  generated 60-operation spec gives 3 chunks with the cloud budget; no chunk's JSON exceeds its budget's `maxBytes`; `acceptAiSuggestions` keeps a valid suggestion as a `business_rule`
  question with origin `ai`, drops one for `GET /nope`, drops one with an extra `expectedStatus` key, drops a duplicate
  that differs only in case and spaces, and returns `[]` for `"not json"`.
- [ ] Implement, pass, commit `API Autopilot: safe AI input and suggestion filter`.

### Task 10.2 Chrome built-in AI

- [ ] Failing tests: the bridge schemas accept a valid request and refuse a 9 KB `user`; the extension handler with a
  fake provider returns `ok` with the output when available, `needs_download` when downloadable, `unavailable` when
  unsupported or when the AI tester feature is off, `check_failed` when `generateJson` throws, and refuses a sender
  that is not an allowed Console origin; `chromeAiAdapter` maps each result to `AiProviderState` / `AiSuggestOutcome`
  and uses chunks of at most 5 operations.
- [ ] Implement, pass, commit `Extension: on-device AI suggestions for API Autopilot`.

### Task 10.3 Edge Function (cloud fallback)

- [ ] Failing tests in `supabase/functions/_shared/autopilotSuggest.test.ts`: not configured → `not_configured`;
  no auth → 401; not a member → 403; 26 operations → 400; model throws → 502 with the fixed message; success returns
  the suggestions and calls `log` with counts only (assert the logged object has exactly the four keys); an item
  missing `question` is filtered out; 45 items are capped at 40.
- [ ] Implement handler and `index.ts`, pass, commit `Edge Function: AI question suggestions for Autopilot`.

### Task 10.4 Console

- [ ] Failing component tests with fake ports: on-device `ready` is used first; on-device `needs_download` shows the
  side-panel hint and, if cloud is `ready`, offers it; neither ready shows the note; `ok` appends questions labelled
  *Suggested by AI* and saves the state; Stop aborts after the current chunk; an AI question answered with a rule
  produces a scenario (through `buildTestPlan`), and one answered with Skip produces nothing.
- [ ] Implement, pass, update `docs/api-autopilot.md` (AI section with deploy notes), commit `Admin Console: AI
  question suggestions in Autopilot`.

## Done when

`pnpm verify --full` passes. With Chrome AI only (no cloud key) suggestions work; turning both off leaves every other Autopilot test green. A review confirms there is no
code path from AI output to a scenario other than a person's answer.

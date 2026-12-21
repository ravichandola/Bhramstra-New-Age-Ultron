# 04 Page hook library (C4)

Size: M. Release: P1. Branch: `feature/platform-page-hooks`. Needs spike SP8. Security review required (page-world code).

## What exists

- `src/collector/networkTracker.ts` and `src/collector/pageHooks.ts` are separate page-world scripts with their own
  loaders; the hooks have a switch `PAGE_HOOKS_SWITCH` and skip bot-guarded hosts (`src/shared/flowProviders.ts`).

## Goal

One page-world loader with **modules** (`network`, `dialogs` today; more later, such as security's sink hooks), each
off until a feature switches it on. The recorder's behaviour does not change.

## Non-goals

New hooks for other features, CDP-based injection beyond what the companion already does.

## Design (platform document §5)

```ts
// src/shared/pagehooks/  (page world, self-contained, never throws)
interface PageHookModule { id: string; install(ctx: HookContext): () => void }   // returns uninstall
interface HookContext { emit(type: string, payload: unknown): void; win: Window }
```

Decisions:

1. **Loader** injected at `document_start` in the page world by the existing main-world content script, and by CDP
   `Page.addScriptToEvaluateOnNewDocument` in browsers the companion drives. Both inject the same built file.
2. **Bundle:** one self-contained script built by esbuild (no imports at runtime, no dependencies on extension APIs,
   no `eval`, no inline handlers). Respect Trusted Types and CSP: the main-world content script injection path is
   used instead of inline `<script>` where possible (SP8 tells which pages need the fallback).
3. **Modules registered** by id; the extension tells the loader which to enable through a configuration the isolated
   world writes before the page script runs, or through a message after load; a module not enabled stays uninstalled
   and costs nothing.
4. **Never throw:** each module's `install` and each emit is wrapped; a throwing module is removed and the others keep
   working. Hooks keep the page's own behaviour exactly (preserve `toString`, property descriptors and `this`).
5. **Events to the extension** as a DOM `CustomEvent` with a name chosen per page load (random, handed to the content
   script through the injection config), so the page's listeners cannot predict it. Payload size capped.
6. Bot-guarded hosts get no hooks, unchanged.
7. Port `network` and `dialogs` first with their existing tests moved to run through the loader **unchanged**.

## Slices

1. Loader and module interface with tests in jsdom (plus one real-browser Playwright test for injection timing).
2. Port `dialogs`; existing hook tests pass unchanged.
3. Port `network`; existing tracker tests pass unchanged.
4. Switches: off by default for any new module; unit tests for "on only when switched on".
5. Overhead measurement script and numbers in the PR (SP8 target: under 5% load time).
6. Docs: `docs/recorder-capture-and-replay.md` section "page hook loader".

## Done when

The recorder loads its hooks through the loader, its existing tests and e2e suite pass unchanged, a throwing module
does not stop others, and the overhead numbers are recorded.

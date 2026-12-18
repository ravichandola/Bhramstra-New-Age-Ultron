# Recorder small gaps

Four small holes in what the recorder captures, each fixed on its own.

1. **Frames with no address.** `<iframe srcdoc>` and script-made `about:blank` frames got no recorder, so clicks inside were lost. The content script now sets `matchAboutBlank` and `matchOriginAsFallback`. Their frame path uses the frame's `id`, name or position (same origin, so the element is readable).
2. **Back, Forward, Reload.** `webNavigation` reports `forward_back` or type `reload`. The background keeps a short route trail per tab (`src/shared/historyNavigation.ts`) to tell Back from Forward. The step label is `Back → /b`, `Forward → /b` or `Reload`; the export reads the label, so older recordings are unchanged. Replay uses `goBack`, `goForward`, `reload`, and `waitForURL`, before the 5 second "caused by the previous click" rule.
3. **Browser sign-in dialog.** `webRequest.onAuthRequired` (observe only, no Chrome warning) adds the step `Sign in with browser dialog` once per origin. The export sets `httpCredentials` from `BASIC_AUTH_USER` and `BASIC_AUTH_PASS`. Nothing secret is recorded.
4. **`window.print()`** adds a gap note. **IME Enter** (`isComposing` or `keyCode 229`) is not recorded as a key.

Tests: unit tests next to each file; e2e for frames and Back/Forward/Reload in `e2e/recorder-capture-live.spec.ts`. The sign-in dialog has no e2e: Playwright cannot answer Chrome's native dialog.

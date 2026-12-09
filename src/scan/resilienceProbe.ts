/**
 * What the resilience check measures about a page, as counts only. No page text ever leaves the
 * browser, so a probe is safe to keep and compare.
 */
export interface ResilienceProbe {
  /** Length of the visible text of the page body. */
  textLength: number;
  /** Links, buttons and form controls present. */
  interactiveCount: number;
  /** Alerts, live regions and short error-sounding messages. */
  errorUiCount: number;
  /** Spinners, progress bars, busy regions and skeletons. */
  busyCount: number;
}

/**
 * Runs inside the page via `page.evaluate`, so it must stay self-contained: no imports or outer
 * variables. Cheap by design: element scans are capped.
 */
export function collectResilienceProbe(): ResilienceProbe {
  const MAX_SCANNED = 3000;
  const body = document.body;
  const textLength = Math.min((body?.innerText ?? '').trim().length, 1_000_000);

  const interactiveCount = document.querySelectorAll(
    'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"]'
  ).length;

  const isVisible = (el: Element): boolean => {
    const rect = (el as HTMLElement).getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  let errorUiCount = 0;
  for (const el of Array.from(document.querySelectorAll('[role="alert"], [aria-live]'))) {
    if ((el.textContent ?? '').trim().length > 0 && isVisible(el)) errorUiCount += 1;
  }
  const errorWords =
    /\b(error|failed|failure|try again|something went wrong|unable to|could not|couldn't|not available|unavailable|offline|no (?:internet )?connection|connection (?:lost|problem))\b/i;
  const leaves = Array.from(body ? body.querySelectorAll('*') : []).slice(0, MAX_SCANNED);
  for (const el of leaves) {
    if (el.children.length > 0) continue;
    const text = (el.textContent ?? '').trim();
    if (text.length > 0 && text.length <= 200 && errorWords.test(text) && isVisible(el)) {
      errorUiCount += 1;
    }
  }

  let busyCount = 0;
  for (const el of Array.from(
    document.querySelectorAll(
      '[aria-busy="true"], [role="progressbar"], .spinner, .loading, .loader, [class*="skeleton"]'
    )
  )) {
    if (isVisible(el)) busyCount += 1;
  }

  return { textLength, interactiveCount, errorUiCount, busyCount };
}

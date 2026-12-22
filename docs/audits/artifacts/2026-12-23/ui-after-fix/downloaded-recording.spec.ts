// Test case: Staging: / journey
// NOT AUTHORIZED (status: draft)
// Expected results were captured from the behavior seen while recording; they were reviewed by a person.
// No automated check for these steps; verify by hand:
//   Step 1: Field shows the entered value
//   Step 2: Message "Order saved" is shown

import { test, expect } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';

const BASE_URL = process.env.BASE_URL ?? "http://127.0.0.1:58494";

// Logged-in app? Save a session once, then pass it in:
//   npx playwright codegen --channel=chrome --save-storage=auth.json <url>   (log in, close the window)
//   Google and Microsoft may refuse a blank automated browser; --channel=chrome (installed Chrome) helps. Sign in yourself.
//   AUTH_STATE_PATH=auth.json npx playwright test
if (process.env.AUTH_STATE_PATH) test.use({ storageState: process.env.AUTH_STATE_PATH });

// Recorded in a 606x772 window, en-US, Asia/Calcutta. Layout and number/date formats depend on these; override with VIEWPORT_WIDTH, VIEWPORT_HEIGHT, LOCALE, TIMEZONE.
test.use({ viewport: { width: Number(process.env.VIEWPORT_WIDTH ?? 606), height: Number(process.env.VIEWPORT_HEIGHT ?? 772) }, locale: process.env.LOCALE ?? "en-US", timezoneId: process.env.TIMEZONE ?? "Asia/Calcutta" });

// Data-driven: one run per row of DATA_FILE (.csv or .json). Columns are field names; an empty cell keeps the
// recorded value. Without a file the test runs once with the recorded values.
const loadRows = (file: string | undefined): Record<string, string>[] => {
  if (!file || !existsSync(file)) return [{}];
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  if (/\.json$/i.test(file)) {
    const rows = JSON.parse(text) as Record<string, unknown>[];
    return Array.isArray(rows) && rows.length ? rows.map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null && v !== '').map(([k, v]) => [k.trim(), String(v)]))) : [{}];
  }
  const cells = (line: string) => {
    const out: string[] = []; let cur = ''; let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quoted) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; } else if (ch === '"') quoted = false; else cur += ch; }
      else if (ch === '"') quoted = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
    }
    return [...out, cur];
  };
  const [header, ...lines] = text.split(/\r?\n/).filter((l) => l.trim());
  if (!header) return [{}];
  const keys = cells(header).map((k) => k.trim());
  const rows = lines.map((l) => Object.fromEntries(cells(l).map((v, i) => [keys[i] ?? '', v] as const).filter(([k, v]) => k && v !== '')));
  return rows.length ? rows : [{}];
};
const DATA_ROWS = loadRows(process.env.DATA_FILE);
const pick = (row: Record<string, string>, column: string, recorded: string) => row[column] ?? recorded;

for (const [rowIndex, row] of DATA_ROWS.entries()) {
test(`Staging journey${DATA_ROWS.length > 1 ? ` (data row ${rowIndex + 1})` : ''}`, async ({ page }) => {
  // Cookie or consent banners appear on some runs only: accept one whenever it shows. Set KEEP_BANNERS=1 to turn this off.
  const dismissBanners = async (p: typeof page) => {
    if (process.env.KEEP_BANNERS === '1') return;
    const vendor = p.locator('#onetrust-accept-btn-handler, #CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll, #CybotCookiebotDialogBodyButtonAccept, #didomi-notice-agree-button, #truste-consent-button, .cc-allow, .cc-dismiss, .fc-cta-consent');
    const named = p.locator('[id*="cookie" i], [class*="cookie" i], [id*="consent" i], [class*="consent" i], [aria-label*="cookie" i], [aria-label*="consent" i]').getByRole('button', { name: /accept|allow|agree|got it|okay|\bok\b|i understand|continue/i });
    await p.addLocatorHandler(vendor.or(named).first(), async (banner) => { await banner.click({ timeout: 5000 }).catch(() => {}); }, { noWaitAfter: true }).catch(() => {});
  };
  await dismissBanners(page);
  page.context().on('page', (p) => void dismissBanners(p));

  await page.goto(`${BASE_URL}/`);

  await test.step("Step 1: Enter \"Audit Co\" in \"Customer\" text box", async () => {
    await page.getByRole("textbox", { name: "Customer", exact: true }).fill(pick(row, "Customer", "Audit Co"));
  });
  await test.step("Step 2: Click on \"Submit order\" button", async () => {
    await page.getByRole("button", { name: "Submit order", exact: true }).click();
  });
  await test.step("Step 3: Text equals: Order saved", async () => {
    await expect(page.locator("#outcome")).toHaveText("Order saved");
  });
  await test.step("Step 4: Enabled: Enabled", async () => {
    await expect(page.getByRole("button", { name: "Finish order", exact: true })).toBeEnabled();
  });
});
}
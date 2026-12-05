import type {
  ActionItem,
  CheckpointItem,
  RecordingSession,
} from '../types/session';

export interface ExportPayload {
  schemaVersion: number;
  exportedAt: string;
  session: RecordingSession;
  actions: ActionItem[];
  checkpoints: CheckpointItem[];
}

export function buildSessionJson(
  session: RecordingSession,
  actions: ActionItem[],
  checkpoints: CheckpointItem[]
): string {
  const payload: ExportPayload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    session,
    actions,
    checkpoints,
  };
  return JSON.stringify(payload, null, 2);
}

function escapeCsvCell(value: string | number | boolean): string {
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildSessionCsv(
  session: RecordingSession,
  actions: ActionItem[],
  checkpoints: CheckpointItem[]
): string {
  const header = [
    'recordType',
    'stepOrIndex',
    'kind',
    'labelOrExpected',
    'selector',
    'timestampIso',
    'durationMs',
    'resultOrStatus',
    'origin',
    'entryRoute',
  ].join(',');

  const actionRows = actions.map((action) =>
    [
      'action',
      action.step,
      action.kind,
      action.label,
      action.selector,
      new Date(action.timestamp).toISOString(),
      action.durationMs,
      action.result,
      session.origin,
      session.entryRoute,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  const checkpointRows = checkpoints.map((cp, index) =>
    [
      'checkpoint',
      index + 1,
      cp.kind,
      cp.expectedValue,
      cp.selector,
      new Date(cp.createdAt).toISOString(),
      0,
      `${cp.status} (${cp.actualValue})`,
      session.origin,
      session.entryRoute,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [header, ...actionRows, ...checkpointRows].join('\n');
}

function toPlaywrightLocator(selector: string): string {
  const testIdMatch = selector.match(/^\[data-testid="([^"]+)"\]$/);
  if (testIdMatch?.[1]) {
    return `page.getByTestId(${JSON.stringify(testIdMatch[1])})`;
  }
  return `page.locator(${JSON.stringify(selector)})`;
}

export function buildPlaywrightSpec(
  session: RecordingSession,
  actions: ActionItem[],
  checkpoints: CheckpointItem[]
): string {
  const baseOrigin = session.origin.startsWith('http')
    ? session.origin
    : session.origin.startsWith('localhost')
      ? `http://${session.origin}`
      : `https://${session.origin}`;

  const lines: string[] = [
    `import { test, expect } from '@playwright/test';`,
    '',
    `const BASE_URL = process.env.BASE_URL ?? ${JSON.stringify(baseOrigin)};`,
    '',
    `test(${JSON.stringify(`${session.targetLabel} journey`)}, async ({ page }) => {`,
    `  await page.goto(\`\${BASE_URL}${session.entryRoute}\`);`,
    '',
  ];

  let inputCounter = 0;
  for (const action of actions) {
    lines.push(`  await test.step(${JSON.stringify(`#${action.step} ${action.label}`)}, async () => {`);
    const loc = toPlaywrightLocator(action.selector);
    if (action.kind === 'click') {
      lines.push(`    await ${loc}.click();`);
    } else if (action.kind === 'input') {
      inputCounter += 1;
      lines.push(`    await ${loc}.fill(process.env.PARAM_${inputCounter} ?? '');`);
    } else if (action.kind === 'navigation') {
      const routeMatch = action.result.match(/→\s*(\/\S+)/);
      if (routeMatch?.[1]) {
        lines.push(`    await page.goto(\`\${BASE_URL}${routeMatch[1]}\`);`);
      } else {
        lines.push(`    await ${loc}.click();`);
      }
    } else if (action.kind === 'checkpoint') {
      lines.push(`    await expect(${loc}).toBeVisible();`);
    }
    lines.push(`  });`);
  }

  for (const cp of checkpoints) {
    const loc = toPlaywrightLocator(cp.selector);
    if (cp.kind === 'url_matches') {
      lines.push(`  await expect(page).toHaveURL(new RegExp(${JSON.stringify(cp.expectedValue)}));`);
    } else if (cp.kind === 'text_equals') {
      lines.push(`  await expect(${loc}).toHaveText(${JSON.stringify(cp.expectedValue)});`);
    } else {
      lines.push(`  await expect(${loc}).toBeVisible();`);
    }
  }

  lines.push(`});`);
  return lines.join('\n');
}

export async function downloadFile(
  filename: string,
  content: string,
  mimeType: string
): Promise<void> {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);

  if (
    typeof chrome !== 'undefined' &&
    typeof chrome.downloads !== 'undefined' &&
    typeof chrome.downloads.download === 'function'
  ) {
    try {
      await chrome.downloads.download({
        url,
        filename,
        saveAs: false,
      });
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      return;
    } catch {
      // Fall back to anchor download
    }
  }

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

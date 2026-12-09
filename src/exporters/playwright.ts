import {
  ActionRecord,
  CheckpointRecord,
  Recording,
  TestCaseRevision,
} from '../shared/types';

export interface PlaywrightExportResult {
  ok: boolean;
  code?: string;
  blockedReason?: string;
  warnings?: string[];
}

interface ResolvedLocator {
  expression: string;
  warning?: string;
}

function toPlaywrightLocator(
  action: ActionRecord,
  locatorOverride?: string
): ResolvedLocator | null {
  if (locatorOverride && locatorOverride.trim().length > 0) {
    return { expression: `page.locator(${JSON.stringify(locatorOverride.trim())})` };
  }
  const target = action.target;
  if (!target || target.candidates.length === 0) return null;

  const candidate =
    target.candidates.find((c) => c.unique) ?? target.candidates[0];
  if (!candidate) return null;

  let base: string | null = null;
  if (candidate.strategy === 'testId') {
    base = `page.getByTestId(${JSON.stringify(candidate.value)})`;
  } else if (candidate.strategy === 'scoped' && candidate.rowContext) {
    base = `page.locator(${JSON.stringify(`[data-row-id="${candidate.rowContext}"] button, [data-row-id="${candidate.rowContext}"] a`)})`;
  } else if (candidate.strategy === 'role') {
    const match = candidate.value.match(/^(\w+)\[name="(.+)"\]$/);
    if (match) {
      base = `page.getByRole(${JSON.stringify(match[1])}, { name: ${JSON.stringify(match[2])}, exact: true })`;
    }
  } else if (candidate.strategy === 'label') {
    base = `page.getByLabel(${JSON.stringify(candidate.value)})`;
  } else if (candidate.strategy === 'placeholder') {
    base = `page.getByPlaceholder(${JSON.stringify(candidate.value)})`;
  } else if (candidate.strategy === 'text') {
    base = `page.getByText(${JSON.stringify(candidate.value)}, { exact: true })`;
  } else if (candidate.strategy === 'css') {
    base = `page.locator(${JSON.stringify(candidate.value)})`;
  }

  if (!base) return null;
  if (target.ambiguous || !candidate.unique) {
    return {
      expression: `${base}.first()`,
      warning: 'locator matched multiple elements during recording; .first() was used. Review before relying on this step.',
    };
  }
  return { expression: base };
}

export function exportPlaywrightSpec(
  recording: Recording,
  revision: TestCaseRevision,
  actions: ActionRecord[],
  checkpoints: CheckpointRecord[]
): PlaywrightExportResult {
  const activeSteps = revision.steps.filter((s) => !s.excluded);

  const lines: string[] = [];
  const warnings: string[] = [];
  lines.push(`import { test, expect } from '@playwright/test';`);
  lines.push('');
  lines.push(`const BASE_URL = process.env.BASE_URL ?? ${JSON.stringify(recording.allowedOrigin)};`);
  lines.push(`const AUTH_STATE_PATH = process.env.AUTH_STATE_PATH;`);
  for (const param of Object.keys(revision.parameters)) {
    lines.push(`const ${param} = process.env.${param};`);
  }
  lines.push('');
  lines.push(`if (AUTH_STATE_PATH) {`);
  lines.push(`  test.use({ storageState: AUTH_STATE_PATH });`);
  lines.push(`}`);
  lines.push('');
  lines.push(`test(${JSON.stringify(revision.title)}, async ({ page }) => {`);
  for (const param of Object.keys(revision.parameters)) {
    lines.push(`  if (!${param}) {`);
    lines.push(`    throw new Error('Missing required runtime parameter: ${param}');`);
    lines.push(`  }`);
  }
  lines.push(`  await page.goto(\`\${BASE_URL}${recording.entryRoute}\`);`);
  lines.push('');

  for (const step of activeSteps) {
    const stepStart = lines.length;
    lines.push('');
    const stepWarnings: string[] = [];
    for (const actionId of step.actionIds) {
      const action = actions.find((a) => a.actionId === actionId);
      if (!action) continue;
      if (action.kind === 'navigation' && action.navigationOutcome) {
        lines.push(`    await page.goto(\`\${BASE_URL}${action.navigationOutcome}\`);`);
        continue;
      }
      const resolved = toPlaywrightLocator(action, step.locatorOverride);
      if (!resolved) {
        const message = `no locator recorded for action ${action.actionId} (${action.kind}); action skipped.`;
        stepWarnings.push(message);
        lines.push(`    // WARNING: ${message}`);
        continue;
      }
      if (resolved.warning) {
        stepWarnings.push(resolved.warning);
        lines.push(`    // WARNING: ${resolved.warning}`);
      }
      const loc = resolved.expression;

      if (action.kind === 'click') {
        lines.push(`    await ${loc}.click();`);
      } else if (action.kind === 'fill' && action.parameterRef) {
        lines.push(`    await ${loc}.fill(${action.parameterRef} ?? '');`);
      } else if (action.kind === 'check') {
        lines.push(`    await ${loc}.setChecked(${Boolean(action.checked)});`);
      } else if (action.kind === 'select' && action.parameterRef) {
        lines.push(`    await ${loc}.selectOption(${action.parameterRef} ?? '');`);
      } else if (action.kind === 'press' && action.key) {
        lines.push(`    await ${loc}.press(${JSON.stringify(action.key)});`);
      } else if (action.kind === 'hover') {
        lines.push(`    await ${loc}.hover();`);
      }
    }

    const approvedCheckpoints = checkpoints.filter(
      (c) =>
        step.checkpointIds.includes(c.checkpointId) &&
        c.approvalState === 'approved'
    );
    for (const cp of approvedCheckpoints) {
      if (cp.kind === 'url_matches') {
        lines.push(`    await expect(page).toHaveURL(new RegExp(${JSON.stringify(cp.expectedValue)}));`);
      } else if (cp.kind === 'visible') {
        const firstAction = actions.find((a) => a.actionId === step.actionIds[0]);
        const loc = firstAction ? toPlaywrightLocator(firstAction, step.locatorOverride)?.expression : null;
        if (loc) lines.push(`    await expect(${loc}).toBeVisible();`);
      } else if (cp.kind === 'text_matches') {
        const firstAction = actions.find((a) => a.actionId === step.actionIds[0]);
        const loc = firstAction ? toPlaywrightLocator(firstAction, step.locatorOverride)?.expression : null;
        if (loc) lines.push(`    await expect(${loc}).toContainText(${JSON.stringify(cp.expectedValue)});`);
      } else if (cp.kind === 'enabled') {
        const firstAction = actions.find((a) => a.actionId === step.actionIds[0]);
        const loc = firstAction ? toPlaywrightLocator(firstAction, step.locatorOverride)?.expression : null;
        if (loc) lines.push(`    await expect(${loc}).toBeEnabled();`);
      }
    }
    const title = stepWarnings.length > 0 ? `⚠ ${step.description}` : step.description;
    lines[stepStart] = `  await test.step(${JSON.stringify(title)}, async () => {`;
    lines.push(`  });`);
    for (const w of stepWarnings) warnings.push(`${step.description}: ${w}`);
  }

  lines.push(`});`);
  return { ok: true, code: lines.join('\n'), warnings };
}

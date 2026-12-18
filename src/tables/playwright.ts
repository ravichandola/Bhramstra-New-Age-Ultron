import { tableRuntime } from './runtime';
import type { TableSpec } from './types';

/**
 * The Playwright side of a table check. The page reader is the same function the side panel runs
 * (`tableRuntime`), written into the spec as source so the two always agree. The check itself travels as JSON data,
 * never as code. DOM-free at import time: nothing here touches `document` until the generated spec runs in a page.
 */

/** Written once per spec, before the first test. Needs `expect` and `type Locator` imported from Playwright. */
export function tableHelperLines(): string[] {
  return [
    '// Table checks: the same reader the Bhramastra side panel uses. Runs inside the page; do not edit.',
    `const BHRAMASTRA_TABLE = (root: any, arg: any) => (${tableRuntime.toString()})().runAsync(root, arg.spec, arg.budget);`,
    'async function checkTable(table: Locator, spec: object, timeout = 5000): Promise<void> {',
    '  const deadline = Date.now() + timeout;',
    "  let last: { status: string; message: string } = { status: 'pending', message: 'the table was not read' };",
    '  try {',
    '    await expect.poll(async () => {',
    '      const found = await table.count();',
    '      if (found !== 1) {',
    "        last = { status: found === 0 ? 'pending' : 'fail', message: `the table locator matched ${found} elements (expected 1)` };",
    '        return last.status;',
    '      }',
    '      // The scroll search gets what is left of the time limit, so it ends before the poll does.',
    '      try {',
    '        last = await table.evaluate(BHRAMASTRA_TABLE, { spec, budget: Math.max(500, deadline - Date.now() - 500) });',
    '      } catch (error) {',
    "        // A page that is navigating or reloading can drop the call; look again until the time limit.",
    "        last = { status: 'pending', message: `the table could not be read: ${(error as Error).message}` };",
    '      }',
    '      return last.status;',
    "    }, { timeout }).toBe('pass');",
    '  } catch (error) {',
    '    throw new Error(`Table check failed: ${last.message || (error as Error).message}`);',
    '  }',
    '}',
    '',
  ];
}

/** The call for one table check. `locatorExpression` finds the table root; the spec is data. */
export function tableCheckLines(spec: TableSpec, locatorExpression: string, indent: string, timeoutMs = 5000): string[] {
  return [
    ...(spec.scope === 'rendered' ? [`${indent}// Rows on the page only: this table shows part of its rows (virtualised or paginated).`] : []),
    `${indent}await checkTable(${locatorExpression}, ${JSON.stringify(spec)}, ${timeoutMs});`,
  ];
}

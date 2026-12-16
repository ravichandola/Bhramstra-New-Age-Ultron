import type { Reporter, TestCase, TestResult, TestStep } from '@playwright/test/reporter';

/** A short explanation alongside Playwright's original steps, not a replacement for them. */
export function explainStep(step: Pick<TestStep, 'category' | 'title' | 'subtitle' | 'error' | 'duration'>): string | null {
  const title = step.title.toLowerCase();
  if (step.category === 'test.step') return step.title;
  if (step.category === 'fixture') {
    if (/extension/.test(title) && /setup/.test(title)) return 'Open the extension and its side panel';
    return null;
  }
  if (step.category === 'expect') {
    if (/not\./.test(title)) return 'Verify that the unexpected result is absent';
    if (/visible/.test(title)) return 'Verify that the expected item is visible';
    if (/hidden/.test(title)) return 'Verify that the item is hidden';
    if (/text|contain/.test(title)) return 'Verify the displayed text';
    if (/count/.test(title)) return 'Verify the number of items';
    if (/enabled|disabled/.test(title)) return 'Verify whether the control is available';
    if (/url/.test(title)) return 'Verify the page address';
    return 'Verify the expected result';
  }
  if (step.category !== 'pw:api') return null;
  const target = readableTarget(step.subtitle ?? '');
  if (/^click\b|\.click$/.test(title)) return `Click ${target}`;
  if (/^fill\b|\.fill$/.test(title)) return `Enter a value in ${target}`;
  if (/^type\b|\.type$|insert text/.test(title)) return `Type in ${target}`;
  if (/select option/.test(title)) return `Choose an option in ${target}`;
  if (/^check$|\.check$/.test(title)) return `Select ${target}`;
  if (/uncheck/.test(title)) return `Clear ${target}`;
  if (/^hover$|\.hover$/.test(title)) return `Move over ${target}`;
  if (/launch persistent context/.test(title)) return 'Open the extension browser';
  if (/navigate|goto/.test(title)) return 'Open a page';
  if (/press/.test(title)) return 'Press a key';
  if (/new page|create page/.test(title)) return 'Open a browser tab';
  return null;
}

function readableTarget(subtitle: string): string {
  // Only stable UI labels are included. Never include entered values, URLs, or arbitrary selectors.
  const role = subtitle.match(/getByRole\(['"]([\w-]+)['"]/i)?.[1];
  const testId = subtitle.match(/getByTestId\(['"]([\w-]+)['"]\)/i)?.[1];
  const name = subtitle.match(/name:\s*['"]([^'"]+)['"]/)?.[1] ?? subtitle.match(/getByText\(['"]([^'"]+)['"]/)?.[1];
  const safeName = name && /^[a-zA-Z ]{2,50}$/.test(name) ? name : undefined;
  if (safeName && role) return `the ${safeName} ${role.replace(/-/g, ' ')}`;
  if (safeName) return `the ${safeName} text`;
  if (testId) return `the ${testId.replace(/[-_]+/g, ' ').replace(/\bbtn\b/g, 'button')} control`;
  if (role) return `the ${role.replace(/-/g, ' ')}`;
  if (/getByLabel/.test(subtitle)) return 'the labelled field';
  if (/getByText/.test(subtitle)) return 'the matching text';
  return 'the selected item';
}

export function timeline(result: Pick<TestResult, 'steps' | 'status'>): string {
  const lines: string[] = [];
  const visit = (steps: TestStep[]) => {
    for (const step of steps) {
      const explanation = explainStep(step);
      if (explanation) lines.push(`${lines.length + 1}. ${step.error ? 'FAILED' : step.duration < 0 ? 'INCOMPLETE' : 'OK'} — ${explanation}`);
      visit(step.steps);
    }
  };
  visit(result.steps);
  return `What happened\n\n${lines.length ? lines.join('\n') : 'No supported browser actions or checks were reported.'}\n\nOverall result: ${result.status}\n\nThe original Playwright steps, errors and traces remain in the report. Values entered in fields are omitted from this summary.\n`;
}

export default class ReadableReporter implements Reporter {
  onTestEnd(_test: TestCase, result: TestResult): void {
    result.attachments.push({ name: 'What happened', contentType: 'text/plain', body: Buffer.from(timeline(result)) });
  }
}

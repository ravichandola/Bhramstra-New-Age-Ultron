// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { TestResult, TestStep } from '@playwright/test/reporter';
import { explainStep, timeline } from '../../tests/functional-regression/support/readableReporter';

const step = (category: string, title: string, subtitle = '', rest: Partial<TestStep> = {}): TestStep =>
  ({ category, title, subtitle, duration: 10, steps: [], ...rest }) as TestStep;

describe('readable functional test report', () => {
  it('describes actions and checks without including entered values', () => {
    expect(explainStep(step('pw:api', 'Fill', "getByTestId('email-input')", { params: { value: 'private@example.com' } }))).toBe('Enter a value in the email input control');
    expect(explainStep(step('expect', 'expect.toBeVisible'))).toBe('Verify that the expected item is visible');
    expect(explainStep(step('pw:api', 'Click', "getByRole('button', { name: 'Save' })"))).toBe('Click the Save button');
    expect(explainStep(step('pw:api', 'Fill "secret"', "getByTestId('name-input')"))).toBe('Enter a value in the name input control');
    expect(explainStep(step('pw:api', 'Launch persistent context'))).toBe('Open the extension browser');
  });

  it('keeps the order and marks failed checks while traversing nested steps', () => {
    const nested = step('pw:api', 'Click', "getByTestId('save')");
    const failed = step('expect', 'expect.toBeVisible', '', { error: { message: 'failed' } });
    const result = { status: 'failed', steps: [step('fixture', 'setup', '', { steps: [nested, failed] })] } as TestResult;
    expect(timeline(result)).toContain('1. OK — Click the save control\n2. FAILED — Verify that the expected item is visible');
    expect(timeline(result)).toContain('Overall result: failed');
  });
});

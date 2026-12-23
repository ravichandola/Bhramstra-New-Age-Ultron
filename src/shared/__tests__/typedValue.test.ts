import { describe, expect, it } from 'vitest';
import { redactedText } from '../../ai/text';
import { redactRecordingForUpload } from '../../backend/redactForUpload';
import { applyTestData, detectTestData, scrubValues } from '../../testdata/plan';
import type { TestCaseRecording } from '../../testcase/types';
import { typedForms, typedPreview } from '../typedValue';

const long = 'Meri salary ke baare mein private baat hai jo kisi ko nahi batani, bilkul bhi nahi';
const preview = typedPreview(long);
const label = `Enter "${preview}" in "Message" text box`;

describe('typedPreview', () => {
  it('keeps short values and cuts long ones to 40 characters', () => {
    expect(typedPreview('  hello \n world ')).toBe('hello world');
    expect(preview.length).toBeLessThanOrEqual(40);
    expect(preview.endsWith('…')).toBe(true);
  });

  it('drops the query of an address', () => {
    expect(typedPreview('https://a.test/x?token=abc')).toBe('https://a.test/x');
  });

  it('lists each form of a value once', () => {
    expect(typedForms('abc')).toEqual(['abc']);
    expect(typedForms(long)).toEqual([long, preview]);
    expect(typedForms('')).toEqual([]);
  });
});

describe('hiding a long typed value', () => {
  it('keeps its preview out of the text sent to a model', () => {
    expect(redactedText({ label, inputValue: long })).toBe('Enter "<value>" in "Message" text box');
  });

  it('replaces the preview when the value becomes test data', () => {
    const email = 'a.very.long.account.name.for.testing@example-company.com';
    const action = { id: 'a', kind: 'input' as const, label: `Enter "${typedPreview(email)}" in "Email" text box`, result: `Entered "${typedPreview(email)}"`, elementType: 'text box', inputValue: email };
    const [out] = applyTestData([action], detectTestData([action]));
    expect(JSON.stringify(out)).not.toContain('a.very.long');
    expect(scrubValues(`saw ${typedPreview(email)}`, [{ value: email, ref: 'TEST_DATA.email' }])).toBe('saw TEST_DATA.email');
  });

  it('uploads free text as an empty variable, not even its preview', () => {
    const recording = {
      session: { id: 's', entryRoute: '/' },
      actions: [{ id: 'a', kind: 'input', label, result: `Entered "${preview}"`, elementType: 'text box', inputValue: long }],
      checkpoints: [],
    } as unknown as TestCaseRecording;
    const wire = redactRecordingForUpload(recording);
    expect(wire.actions[0]!.inputValue).toBe('TEST_DATA.message');
    expect(JSON.stringify(wire)).not.toContain('bilkul bhi nahi');
    expect(JSON.stringify(wire)).not.toContain('Meri salary');
  });
});

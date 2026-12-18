import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { DraftContent, SharedTestCaseStep } from '../../domain/testCase';
import { FeedbackProvider } from '../../shared/feedback';
import type { TableSpec, TestCaseStep } from '../../shared-kernel/testCases';
import { StepList } from './StepList';

const table = (name: string): TableSpec => ({
  version: 1, source: 'native', scope: 'all', columns: [{ name: 'Invoice' }, { name }],
  check: { type: 'rowCount', cmp: 'eq', value: 2 },
});
const base = (over: Partial<TestCaseStep>): SharedTestCaseStep => ({
  id: 'a', step: 1, action: 'Click', expected: '', assertion: null, assertValue: '', target: '', observed: '', validation: 'inferred', included: true, edited: false, ...over,
});

let latest: DraftContent;
function Harness({ steps }: { steps: SharedTestCaseStep[] }) {
  const [draft, setDraft] = useState<DraftContent>({ title: 't', objective: '', preconditions: '', steps });
  latest = draft;
  return (
    <FeedbackProvider>
      <StepList
        draft={draft}
        blocks={[]}
        onOpenFlow={vi.fn()}
        selectedStep={null}
        onSelect={vi.fn()}
        onChangeSteps={(change) => setDraft((d) => ({ ...d, steps: change(d.steps) as SharedTestCaseStep[] }))}
        onChangeStep={(id, patch) => setDraft((d) => ({ ...d, steps: d.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) }))}
      />
    </FeedbackProvider>
  );
}

describe('StepList table checks', () => {
  it('has no Add table check button when the recording captured no table', () => {
    render(<Harness steps={[base({})]} />);
    expect(screen.queryByTestId('add-table-check-btn')).toBeNull();
  });

  it('shows the table editor for a table step, not the plain value field', () => {
    render(<Harness steps={[base({ assertion: 'table', table: table('Status'), target: '#t' })]} />);
    expect(screen.getByTestId('table-check-editor-0')).toBeInTheDocument();
    expect(screen.queryByTestId('draft-step-assert-val-0')).toBeNull();
    const kinds = Array.from((screen.getByTestId('draft-step-assertion-0') as HTMLSelectElement).options).map((o) => o.value);
    expect(kinds).toContain('table');
  });

  it('adds a table check at the end, numbered', () => {
    render(<Harness steps={[base({ assertion: 'table', table: table('Status'), target: '#t' }), base({ id: 'b', step: 2 })]} />);
    fireEvent.click(screen.getByTestId('add-table-check-btn'));
    expect(latest.steps).toHaveLength(3);
    expect(latest.steps.map((s) => s.step)).toEqual([1, 2, 3]);
    expect(latest.steps[2]).toMatchObject({ assertion: 'table', target: '#t', included: true });
    expect(latest.steps[2]!.actionId).toBeUndefined();
    expect(screen.getByTestId('table-check-editor-2')).toBeInTheDocument();
  });

  it('asks which table when the recording has several', () => {
    render(<Harness steps={[
      base({ assertion: 'table', table: table('Status'), target: '#inv' }),
      base({ id: 'b', step: 2, assertion: 'table', table: table('Role'), target: '#users' }),
    ]} />);
    fireEvent.change(screen.getByTestId('add-table-check-which'), { target: { value: '1' } });
    fireEvent.click(screen.getByTestId('add-table-check-btn'));
    expect(latest.steps[2]!.target).toBe('#users');
  });

  it('drops the table when the check kind changes', () => {
    render(<Harness steps={[base({ assertion: 'table', table: table('Status'), target: '#t' })]} />);
    fireEvent.change(screen.getByTestId('draft-step-assertion-0'), { target: { value: 'visible' } });
    expect(latest.steps[0]!.assertion).toBe('visible');
    expect(latest.steps[0]!.table).toBeUndefined();
    expect(screen.queryByTestId('table-check-editor-0')).toBeNull();
  });
});

describe('StepList unsure clicks', () => {
  it('marks a click the recorder was unsure about, read only', () => {
    render(<Harness steps={[base({ unsureClick: true, optional: true }), base({ id: 'b' })]} />);
    expect(screen.getByTestId('step-unsure-0')).toHaveTextContent('Unsure click');
    expect(screen.queryByTestId('step-unsure-1')).toBeNull();
    expect(screen.queryByRole('button', { name: /keep/i })).toBeNull();
  });
});

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { FunctionalRun } from '../../domain/functionalTests';
import { RunHistory } from './RunHistory';

const run = (over: Partial<FunctionalRun> = {}): FunctionalRun => ({
  version: 1, id: 'r0', status: 'passed', phase: null, phaseText: null, startedAt: new Date().toISOString(),
  finishedAt: new Date().toISOString(), durationMs: 75_000, specs: [], grep: null, headed: false, built: false,
  counts: { total: 4, done: 4, passed: 4, failed: 0, skipped: 0 }, failures: [], message: null, hasReport: true, ...over,
});
const url = (id: string) => `/__functional/reports/${id}/`;

const runs = [
  run({ id: 'r2', status: 'failed', specs: ['a.spec.ts', 'b.spec.ts'], durationMs: 185_000, counts: { total: 11, done: 11, passed: 9, failed: 2, skipped: 0 } }),
  run({ id: 'r1', specs: ['a.spec.ts'], hasReport: false }),
  run({ id: 'r0', status: 'cancelled', durationMs: 42_000 }),
];

describe('RunHistory', () => {
  it('lists each run with its scope, result, time and report link', () => {
    render(<RunHistory runs={runs} reportUrl={url} />);
    const [failed, oneFile, all] = screen.getAllByRole('listitem') as [HTMLElement, HTMLElement, HTMLElement];
    expect(failed).toHaveTextContent('Failed');
    expect(failed).toHaveTextContent('2 files');
    expect(failed).toHaveTextContent('9/11 passed, 2 failed');
    expect(failed).toHaveTextContent('3 min 5 s');
    expect(within(failed).getByRole('link', { name: /Open report/ })).toHaveAttribute('href', '/__functional/reports/r2/');
    expect(oneFile).toHaveTextContent('1 file');
    expect(within(oneFile).queryByRole('link')).toBeNull();
    expect(all).toHaveTextContent('All tests');
    expect(all).toHaveTextContent('42 s');
  });

  it('filters by result and says when nothing matches', async () => {
    const u = userEvent.setup();
    render(<RunHistory runs={runs.slice(0, 2)} reportUrl={url} />);
    await u.click(screen.getByRole('button', { name: /^Failed/ }));
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    await u.click(screen.getByRole('button', { name: /^Other/ }));
    expect(screen.getByText('No runs match this filter.')).toBeInTheDocument();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('opens a run from its date only when asked to', async () => {
    const u = userEvent.setup();
    const onOpen = vi.fn();
    render(<RunHistory runs={runs} shown="r1" onOpen={onOpen} reportUrl={url} />);
    const buttons = within(screen.getByRole('list')).getAllByRole('button');
    await u.click(buttons[1]!);
    expect(onOpen).toHaveBeenCalledWith('r1');
    expect(buttons[1]).toHaveAttribute('aria-current', 'true');
  });

  it('says so when there are no runs yet', () => {
    render(<RunHistory runs={[]} reportUrl={url} />);
    expect(screen.getByText('No runs yet. Choose tests and press Run.')).toBeInTheDocument();
  });
});

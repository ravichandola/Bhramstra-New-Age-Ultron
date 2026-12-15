import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { FunctionalRunner } from '../../application/ports';
import type { FunctionalRun } from '../../domain/functionalTests';
import { LocalRunsSection } from './LocalRunsSection';

const run = (over: Partial<FunctionalRun> = {}): FunctionalRun => ({
  version: 1, id: '20261216T101530Z-abc123', status: 'passed', phase: null, phaseText: null, startedAt: new Date().toISOString(),
  finishedAt: new Date().toISOString(), durationMs: 75_000, specs: [], grep: null, headed: false, built: false,
  counts: { total: 4, done: 4, passed: 4, failed: 0, skipped: 0 }, failures: [], message: null, hasReport: true, ...over,
});

function fakeRunner(runs: FunctionalRunner['runs']): FunctionalRunner {
  return {
    specs: vi.fn(), runs: vi.fn(runs), progress: vi.fn(), start: vi.fn(), cancel: vi.fn(),
    reportUrl: vi.fn((id: string) => `/__functional/reports/${id}/`),
  };
}

describe('LocalRunsSection', () => {
  it('asks for the 10 newest runs and lists each with its result and report', async () => {
    const runner = fakeRunner(async () => ({
      active: null,
      runs: [
        run({ id: 'r2', status: 'failed', specs: ['admin/members.spec.ts', 'admin/auth.spec.ts'], durationMs: 185_000,
          counts: { total: 11, done: 11, passed: 9, failed: 2, skipped: 0 } }),
        run({ id: 'r1', specs: ['admin/members.spec.ts'], hasReport: false }),
        run({ id: 'r0', durationMs: 42_000 }),
      ],
    }));
    render(<LocalRunsSection runner={runner} />);

    const rows = await screen.findAllByRole('listitem');
    expect(runner.runs).toHaveBeenCalledWith(10);
    expect(rows).toHaveLength(3);
    const [failed, oneFile, all] = rows as [HTMLElement, HTMLElement, HTMLElement];

    expect(failed).toHaveTextContent('Failed');
    expect(failed).toHaveTextContent('2 files');
    expect(failed).toHaveTextContent('9/11 passed, 2 failed');
    expect(failed).toHaveTextContent('3 min 5 s');
    expect(within(failed).getByRole('link', { name: /Open report/ })).toHaveAttribute('href', '/__functional/reports/r2/');

    expect(oneFile).toHaveTextContent('1 file');
    expect(oneFile).toHaveTextContent('4/4 passed');
    expect(oneFile).not.toHaveTextContent('failed');
    expect(within(oneFile).queryByRole('link', { name: /Open report/ })).toBeNull();

    expect(all).toHaveTextContent('All tests');
    expect(all).toHaveTextContent('42 s');
  });

  it('links to the Functional tests page', () => {
    render(<LocalRunsSection runner={fakeRunner(() => new Promise(() => {}))} />);
    expect(screen.getByRole('heading', { name: 'Functional tests (this computer)' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Run functional tests' })).toHaveAttribute('href', '#/functional');
  });

  it('says so when there are no runs yet', async () => {
    render(<LocalRunsSection runner={fakeRunner(async () => ({ active: null, runs: [] }))} />);
    expect(await screen.findByText('No functional test runs on this computer yet.')).toBeInTheDocument();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('shows the error when the runner cannot be reached', async () => {
    render(<LocalRunsSection runner={fakeRunner(async () => { throw new Error('The dev server restarted. Reload this page.'); })} />);
    expect(await screen.findByText('The dev server restarted. Reload this page.')).toBeInTheDocument();
    expect(screen.queryByRole('list')).toBeNull();
  });
});

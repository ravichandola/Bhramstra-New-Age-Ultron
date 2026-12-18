import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { FunctionalRun, TestEvent } from '../../domain/functionalTests';
import { RunResults } from './RunResults';

type TestEnd = Extract<TestEvent, { type: 'testEnd' }>;

const end = (id: string, title: string, status: TestEnd['status'], file = 'admin/auth.spec.ts'): TestEnd =>
  ({ type: 'testEnd', id, title, status, file, durationMs: 1000 }) as TestEnd;

const run = {
  id: 'r1', status: 'failed', startedAt: '2026-12-18T03:49:46Z', durationMs: 5000, specs: [], hasReport: false, failures: [], message: null,
  counts: { total: 3, done: 3, passed: 1, failed: 1, skipped: 1 },
} as unknown as FunctionalRun;

const tests = [end('1', 'signs in', 'passed'), end('2', 'wrong password', 'failed', 'admin/ci.spec.ts'), end('3', 'later', 'skipped')];

describe('RunResults filters', () => {
  it('filters finished tests by result and by search, and says when nothing matches', async () => {
    const u = userEvent.setup();
    render(<RunResults run={run} tests={tests} reportUrl="/r" />);
    const list = () => screen.getByRole('list', { name: 'Finished tests' });
    expect(within(list()).getAllByRole('listitem')).toHaveLength(3);

    await u.click(screen.getByRole('button', { name: /^Failed/ }));
    expect(within(list()).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /^Failed/ })).toHaveAttribute('aria-pressed', 'true');

    await u.click(screen.getByRole('button', { name: /^All/ }));
    await u.type(screen.getByRole('searchbox'), 'ci.spec');
    expect(within(list()).getAllByRole('listitem')).toHaveLength(1);

    await u.clear(screen.getByRole('searchbox'));
    await u.type(screen.getByRole('searchbox'), 'zzz');
    expect(screen.getByText('No tests match this filter.')).toBeInTheDocument();
  });
});

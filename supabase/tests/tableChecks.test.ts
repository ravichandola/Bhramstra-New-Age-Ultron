// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;

const TABLE = {
  version: 1, source: 'native', scope: 'rendered', columns: [{ name: 'Status' }],
  check: { type: 'rowCount', cmp: 'gte', value: 1 },
};
const step = (over: Record<string, unknown> = {}) => ({ id: 's1', step: 1, included: true, action: 'Check the table', expected: '', assertion: 'table', target: 'table', assertValue: 'Rows >= 1', table: TABLE, ...over });
let n = 0;
const caseWith = (id: string, steps: unknown[]) => ({
  id, title: 'Orders table', objective: 'o', preconditions: 'p', steps, author_checked: true, generated_at: 1765360000000,
});

/** Shares the steps as a draft, then submits it: the database checks the steps on submit. */
async function submitSteps(steps: unknown[]) {
  const id = `tc-table-${++n}`;
  const [shared] = await t.db.as<{ revision: number }>(t.asha, 'select * from public.share_test_case_draft($1, $2)', [t.ws, caseWith(id, steps)]);
  const [row] = await t.db.as<{ status: string }>(t.asha, 'select * from public.submit_web_test_case($1, $2, $3)', [t.ws, id, shared!.revision]);
  return row!;
}

beforeEach(async () => {
  t = await teamDb();
}, 30_000);

describe('submitting a table check', () => {
  it('accepts a valid table step', async () => {
    expect(await submitSteps([step()])).toMatchObject({ status: 'submitted' });
  });

  it.each(['rowCount', 'row', 'cell', 'column', 'sorted'])('accepts check type %s', async (type) => {
    expect(await submitSteps([step({ table: { ...TABLE, check: { type } } })])).toMatchObject({ status: 'submitted' });
  });

  it('refuses a step with no table payload', async () => {
    await expect(submitSteps([step({ table: undefined })])).rejects.toThrow(/valid table payload/);
    await expect(submitSteps([step({ table: 'rows' })])).rejects.toThrow(/valid table payload/);
  });

  it('refuses an unknown check type or a missing check', async () => {
    await expect(submitSteps([step({ table: { ...TABLE, check: { type: 'eval' } } })])).rejects.toThrow(/valid table payload/);
    await expect(submitSteps([step({ table: { ...TABLE, check: undefined } })])).rejects.toThrow(/valid table payload/);
  });

  it('refuses an oversized payload', async () => {
    const big = { ...TABLE, columns: [{ name: 'x'.repeat(20_001) }] };
    await expect(submitSteps([step({ table: big })])).rejects.toThrow(/too large/);
  });

  it('still refuses an unknown kind and still accepts the existing ones', async () => {
    await expect(submitSteps([step({ assertion: 'bogus' })])).rejects.toThrow(/Unsupported assertion kind/);
    expect(await submitSteps([step({ assertion: 'visible', table: undefined })])).toMatchObject({ status: 'submitted' });
    expect(await submitSteps([step({ assertion: 'text_equals', assertValue: 'Hi', table: undefined })])).toMatchObject({ status: 'submitted' });
  });
});

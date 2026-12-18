// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;

const PDF = { version: 1, from: 'download', check: { type: 'text', op: 'contains', value: 'Total due' } };
const step = (over: Record<string, unknown> = {}) => ({ id: 's1', step: 1, included: true, action: 'Check the invoice', expected: '', assertion: 'pdf', target: 'body', assertValue: 'PDF text contains "Total due"', pdf: PDF, ...over });
let n = 0;
const caseWith = (id: string, steps: unknown[]) => ({
  id, title: 'Invoice PDF', objective: 'o', preconditions: 'p', steps, author_checked: true, generated_at: 1765360000000,
});

/** Shares the steps as a draft, then submits it: the database checks the steps on submit. */
async function submitSteps(steps: unknown[]) {
  const id = `tc-pdf-${++n}`;
  const [shared] = await t.db.as<{ revision: number }>(t.asha, 'select * from public.share_test_case_draft($1, $2)', [t.ws, caseWith(id, steps)]);
  const [row] = await t.db.as<{ status: string }>(t.asha, 'select * from public.submit_web_test_case($1, $2, $3)', [t.ws, id, shared!.revision]);
  return row!;
}

beforeEach(async () => {
  t = await teamDb();
}, 30_000);

describe('submitting a PDF check', () => {
  it('accepts a valid PDF step', async () => {
    expect(await submitSteps([step()])).toMatchObject({ status: 'submitted' });
  });

  it.each(['text', 'pageCount', 'fileName'])('accepts check type %s', async (type) => {
    expect(await submitSteps([step({ pdf: { ...PDF, check: { type } } })])).toMatchObject({ status: 'submitted' });
  });

  it('refuses a step with no PDF payload', async () => {
    await expect(submitSteps([step({ pdf: undefined })])).rejects.toThrow(/valid PDF payload/);
    await expect(submitSteps([step({ pdf: 'file' })])).rejects.toThrow(/valid PDF payload/);
  });

  it('refuses an unknown check type or a missing check', async () => {
    await expect(submitSteps([step({ pdf: { ...PDF, check: { type: 'ocr' } } })])).rejects.toThrow(/valid PDF payload/);
    await expect(submitSteps([step({ pdf: { ...PDF, check: undefined } })])).rejects.toThrow(/valid PDF payload/);
  });

  it('refuses a table payload given to a PDF step', async () => {
    await expect(submitSteps([step({ pdf: undefined, table: { version: 1, check: { type: 'rowCount' } } })])).rejects.toThrow(/valid PDF payload/);
  });

  it('refuses an oversized payload', async () => {
    const big = { ...PDF, name: 'x'.repeat(4001) };
    await expect(submitSteps([step({ pdf: big })])).rejects.toThrow(/too large/);
  });

  it('still accepts the table kind and the existing ones, and refuses an unknown kind', async () => {
    await expect(submitSteps([step({ assertion: 'bogus' })])).rejects.toThrow(/Unsupported assertion kind/);
    const table = { version: 1, source: 'native', scope: 'all', columns: [], check: { type: 'rowCount', cmp: 'gte', value: 1 } };
    expect(await submitSteps([step({ assertion: 'table', table, pdf: undefined })])).toMatchObject({ status: 'submitted' });
    expect(await submitSteps([step({ assertion: 'visible', pdf: undefined })])).toMatchObject({ status: 'submitted' });
  });
});

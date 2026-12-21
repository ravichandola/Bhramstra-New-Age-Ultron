import { describe, expect, it } from 'vitest';
import { SUITE_LIMITS, dataColumnNameSchema, dataSetSchema, suiteDefinitionSchema, suiteStepSchema } from './suite';

const id = '3f6c1c0e-8f0a-4a52-9d0e-0a5b1d2c3e4f';
const step = (patch: object = {}) => ({ id: 's1', requestId: id, requestRevision: 2, onFail: 'stop', ...patch });
const suite = (patch: object = {}) => ({ format: 1, steps: [step()], data: null, ...patch });

describe('suite step', () => {
  it('pins a request revision and says what to do on failure', () => {
    expect(suiteStepSchema.safeParse(step()).success).toBe(true);
    expect(suiteStepSchema.safeParse(step({ onFail: 'continue', environmentOverride: 'e1', authProfile: 'Admin' })).success).toBe(true);
  });
  it('refuses a head reference, a bad revision, an unknown key and an unknown onFail', () => {
    expect(suiteStepSchema.safeParse(step({ requestRevision: 'head' })).success).toBe(false);
    expect(suiteStepSchema.safeParse(step({ requestRevision: 0 })).success).toBe(false);
    expect(suiteStepSchema.safeParse(step({ extra: 1 })).success).toBe(false);
    expect(suiteStepSchema.safeParse(step({ onFail: 'retry' })).success).toBe(false);
  });
  it('accepts extraction overrides and refuses duplicate names', () => {
    const one = { name: 'token', from: 'jsonPath', expr: '$.id' };
    expect(suiteStepSchema.safeParse(step({ extractOverrides: [one] })).success).toBe(true);
    expect(suiteStepSchema.safeParse(step({ extractOverrides: [one, one] })).success).toBe(false);
  });
});

describe('data set', () => {
  const data = (rows: Record<string, string>[], columns = ['user', 'plan']) => ({ columns, rows });
  it('accepts columns and rows', () => {
    expect(dataSetSchema.safeParse(data([{ user: 'a', plan: 'pro' }])).success).toBe(true);
  });
  it('refuses secret-looking column names with the secret-reference hint', () => {
    const r = dataSetSchema.safeParse(data([{ password: 'x' }], ['password']));
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain('secret reference');
    expect(dataColumnNameSchema.safeParse('apiToken').success).toBe(false);
  });
  it('refuses bad names, duplicates, unknown row keys, too many rows and too many bytes', () => {
    expect(dataColumnNameSchema.safeParse('1abc').success).toBe(false);
    expect(dataColumnNameSchema.safeParse('a b').success).toBe(false);
    expect(dataSetSchema.safeParse(data([], ['a', 'a'])).success).toBe(false);
    expect(dataSetSchema.safeParse(data([{ nope: '1' }])).success).toBe(false);
    expect(dataSetSchema.safeParse(data(Array.from({ length: SUITE_LIMITS.dataRows + 1 }, () => ({ user: 'a' })))).success).toBe(false);
    expect(dataSetSchema.safeParse(data([{ user: 'x'.repeat(SUITE_LIMITS.dataBytes) }])).success).toBe(false);
  });
});

describe('suite definition', () => {
  it('accepts steps with or without data', () => {
    expect(suiteDefinitionSchema.safeParse(suite()).success).toBe(true);
    expect(suiteDefinitionSchema.safeParse(suite({ steps: [] })).success).toBe(true);
    expect(suiteDefinitionSchema.safeParse(suite({ data: { columns: ['a'], rows: [{ a: '1' }] } })).success).toBe(true);
  });
  it('refuses another format, duplicate step ids and too many steps', () => {
    expect(suiteDefinitionSchema.safeParse(suite({ format: 2 })).success).toBe(false);
    expect(suiteDefinitionSchema.safeParse(suite({ steps: [step(), step()] })).success).toBe(false);
    const many = Array.from({ length: SUITE_LIMITS.steps + 1 }, (_, i) => step({ id: `s${i}` }));
    expect(suiteDefinitionSchema.safeParse(suite({ steps: many })).success).toBe(false);
  });
});

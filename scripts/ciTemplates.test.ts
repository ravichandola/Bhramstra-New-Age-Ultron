// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const read = (name: string) => readFileSync(resolve(import.meta.dirname, '../docs/Workbench/ci', name), 'utf8');
type Obj = Record<string, unknown>;

describe.each(['github-actions.yml', 'azure-pipelines.yml'])('%s', (file) => {
  const text = read(file);
  it('parses as YAML', () => {
    expect(() => parse(text)).not.toThrow();
    expect(parse(text)).toBeTypeOf('object');
  });
  it('checks the pack, runs the suite, and keeps reports even when tests fail', () => {
    expect(text).toMatch(/pack check/);
    expect(text).toMatch(/ run bhramastra-api/);
    expect(text).toMatch(/--junit/);
    expect(text).toMatch(/always\(\)|succeededOrFailed\(\)/);
  });
  it('takes secrets from the CI system, never from a literal or an argument', () => {
    expect(text).not.toMatch(/--token|--ci-token/);
    expect(text).not.toMatch(/bhci_[0-9a-f]{8}/);
    for (const line of text.split('\n').filter((l) => /BHRAMASTRA_(SECRET_\w+|CI_TOKEN):/.test(l))) {
      expect(line).toMatch(/\$\{\{ secrets\.\w+ \}\}|\$\(\w+\)/);
    }
    expect(text).toMatch(/BHRAMASTRA_SECRET_[A-Z_]+:/);
  });
});

describe('github-actions.yml shape', () => {
  const doc = parse(read('github-actions.yml')) as Obj;
  it('has least-privilege permissions and a job with steps', () => {
    expect(doc.permissions).toEqual({ contents: 'read' });
    const steps = ((doc.jobs as Obj)['api-suite'] as { steps: unknown[] }).steps;
    expect(steps.length).toBeGreaterThanOrEqual(4);
  });
});

describe('azure-pipelines.yml shape', () => {
  it('has steps and publishes JUnit results', () => {
    const doc = parse(read('azure-pipelines.yml')) as { steps: Obj[] };
    expect(doc.steps.some((s) => s.task === 'PublishTestResults@2')).toBe(true);
  });
});

// @vitest-environment node
import { describe, expect, it } from 'vitest';

// @ts-expect-error plain .mjs without types
import { bundleProblems, manifestProblems } from './checks.mjs';

const manifest = { version: '1.2.0', description: 'Records tests.', icons: { 16: 'a', 48: 'b', 128: 'c' } };
const context = { version: '1.2.0', hasFile: () => true };

describe('Web Store checks', () => {
  it('passes a clean package', () => {
    expect(manifestProblems(manifest, context)).toEqual([]);
    expect(bundleProblems('https://abc.supabase.co')).toEqual([]);
  });

  it('names what the store would reject', () => {
    const problems = manifestProblems({ ...manifest, key: 'x', update_url: 'y', version: '1.0.0', description: 'd'.repeat(133) }, { ...context, hasFile: () => false });
    expect(problems).toHaveLength(7);
  });

  it('refuses a build that points at a local database', () => {
    expect(bundleProblems('url="http://127.0.0.1:54321"')).toHaveLength(1);
  });
});

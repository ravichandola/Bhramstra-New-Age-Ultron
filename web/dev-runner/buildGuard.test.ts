// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { devOnlyGuard, devOnlyLeaks } from './buildGuard';

const chunk = (fileName: string, code: string, moduleIds: string[] = []) => ({ type: 'chunk' as const, fileName, code, moduleIds });
const asset = (fileName: string, source: string | Uint8Array) => ({ type: 'asset' as const, fileName, source });

describe('devOnlyLeaks', () => {
  it('passes a clean bundle', () => {
    expect(devOnlyLeaks({
      a: chunk('assets/index.js', 'console.log("reports")', ['/repo/web/src/features/reports/ReportsPage.tsx']),
      b: asset('index.html', '<meta name="viewport">'),
      c: asset('font.woff2', new Uint8Array([1, 2])),
    })).toEqual([]);
  });

  it('flags dev-only modules, also with Windows paths', () => {
    expect(devOnlyLeaks({
      a: chunk('assets/index.js', '', ['/repo/web/src/features/functional-tests/FunctionalTestsPage.tsx', 'C:\\repo\\web\\src\\domain\\functionalTests.ts']),
    })).toEqual([
      'assets/index.js: includes /repo/web/src/features/functional-tests/FunctionalTestsPage.tsx',
      'assets/index.js: includes C:/repo/web/src/domain/functionalTests.ts',
    ]);
  });

  it('flags the URL prefix and the token meta name in code and assets', () => {
    expect(devOnlyLeaks({
      a: chunk('assets/index.js', 'fetch("/__functional/api/runs")'),
      b: asset('index.html', '<meta name="bhramastra-functional-token" content="x">'),
    })).toEqual(['assets/index.js: contains "/__functional"', 'index.html: contains "bhramastra-functional-token"']);
  });
});

describe('devOnlyGuard', () => {
  type Hook = (this: { error: (message: string) => never }, options: unknown, bundle: unknown) => void;
  const run = (bundle: unknown) => {
    const error = vi.fn((message: string): never => { throw new Error(message); });
    (devOnlyGuard().generateBundle as Hook).call({ error }, {}, bundle);
    return error;
  };

  it('applies to builds only', () => {
    expect(devOnlyGuard().apply).toBe('build');
  });

  it('fails the build with the leaks', () => {
    expect(() => run({ a: chunk('assets/index.js', '/__functional') })).toThrow(/reached the build[\s\S]*assets\/index.js: contains "\/__functional"/);
  });

  it('lets a clean build through', () => {
    expect(run({ a: chunk('assets/index.js', 'ok') })).not.toHaveBeenCalled();
  });
});

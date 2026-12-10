// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { compare, findColours, formatReport, listFiles, lowered, scan, stripIgnored } from './check-design-tokens.mjs';

interface Finding {
  line: number;
  column: number;
  text: string;
  kind: string;
}

const texts = (source: string) => (findColours(source) as Finding[]).map((f) => f.text);

describe('findColours', () => {
  it('finds 3, 4, 6 and 8 digit hex colours with their line and column', () => {
    const found = findColours(`a { color: #abc; }\nb { color: #AABBCC; border-color: #aabbcc80; background: #abcd; }`) as Finding[];
    expect(found.map((f) => f.text)).toEqual(['#abc', '#AABBCC', '#aabbcc80', '#abcd']);
    expect(found[0]).toMatchObject({ line: 1, column: 12, kind: 'hex colour' });
    expect(found[1]).toMatchObject({ line: 2, column: 12 });
  });

  it('finds rgb, rgba, hsl, hsla and modern colour functions with literal values', () => {
    expect(texts(`const a = 'rgb(0 0 0 / 0.5)'; const b = "rgba(1, 2, 3, .4)"; const c = 'hsl(200 50% 50%)';`)).toEqual([
      'rgb(0 0 0 / 0.5)',
      'rgba(1, 2, 3, .4)',
      'hsl(200 50% 50%)',
    ]);
    expect(texts('x { color: hsla(1, 2%, 3%, 1); y: oklch(0.7 0.1 200); }')).toEqual(['hsla(1, 2%, 3%, 1)', 'oklch(0.7 0.1 200)']);
  });

  it('allows colour functions built from tokens', () => {
    expect(texts('a { color: rgb(var(--accent-rgb) / 0.5); b: color-mix(in srgb, var(--accent) 40%, transparent); }')).toEqual([]);
  });

  it('names Tailwind arbitrary colour classes', () => {
    const found = findColours(`<div className="p-2 bg-[#123456] text-[rgb(1_2_3)] hover:border-[#fff]" />`) as Finding[];
    expect(found.map((f) => f.text)).toEqual(['bg-[#123456]', 'text-[rgb(1_2_3)]', 'hover:border-[#fff]']);
    expect(found.every((f) => f.kind === 'Tailwind arbitrary colour')).toBe(true);
  });

  it('ignores comments, HTML entities, ids that are not hex, SVG path data and data URIs', () => {
    const source = [
      '/* was #ffffff before tokens */',
      "// legacy rgb(0, 0, 0)",
      "const url = 'https://example.com/#cafe';",
      "const entity = '&#123;';",
      "const id = '#root';",
      '<path d="M10 10L20 20Z" />',
      "const icon = 'url(\"data:image/svg+xml;utf8,<svg fill=%23fff stroke=\\'#000\\'></svg>\")';",
      'a { background: url(data:image/png;base64,iVBORw0#fff==); }',
    ].join('\n');
    expect(texts(source)).toEqual([]);
  });

  it('keeps line numbers right after stripping', () => {
    const source = '/* one\n two */\nconst x = "#123";';
    expect(stripIgnored(source).split('\n')).toHaveLength(3);
    expect(findColours(source)).toEqual([{ line: 3, column: 12, text: '#123', kind: 'hex colour' }]);
  });

  it('does not treat issue numbers or words as colours', () => {
    expect(texts('// see PR #43\nconst ref = "#42 and #1234567";')).toEqual([]);
  });
});

describe('scan, compare and the baseline', () => {
  let root = '';
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  function tree(files: Record<string, string>): string {
    root = mkdtempSync(path.join(tmpdir(), 'design-tokens-'));
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    }
    return root;
  }

  it('scans .ts, .tsx and .css under src and admin/src, skipping tests and generated files', () => {
    tree({
      'src/a.tsx': 'const a = "#fff";',
      'src/b.css': 'a { color: #000; }',
      'src/c.json': '{"c": "#fff"}',
      'src/a.test.tsx': 'const a = "#fff";',
      'src/__tests__/x.ts': 'const a = "#fff";',
      'src/types.d.ts': 'type A = "#fff";',
      'admin/src/d.ts': 'const d = "rgb(1, 2, 3)";',
      'packages/ui/src/tokens.css': ':root { --bg: #000; }',
    });
    expect(listFiles(root)).toEqual(['admin/src/d.ts', 'src/a.tsx', 'src/b.css']);
    expect(scan(root, {}).counts).toEqual({ 'admin/src/d.ts': 1, 'src/a.tsx': 1, 'src/b.css': 1 });
  });

  it('skips exempt files', () => {
    tree({ 'src/report.ts': 'const css = "body{color:#123456}";' });
    expect(scan(root, { exempt: { 'src/report.ts': 'exported HTML' } }).counts).toEqual({});
  });

  it('passes at the baseline, fails above it, and asks to lower it below', () => {
    tree({ 'src/a.css': 'a { color: #111; }\nb { color: #222; }' });
    const result = scan(root, {});
    expect(compare(result, { files: { 'src/a.css': 2 } })).toEqual({ errors: [], lower: [] });

    const above = compare(result, { files: { 'src/a.css': 1 } });
    expect(above.errors).toHaveLength(1);
    const message = formatReport(above);
    expect(message).toContain('src/a.css: 2 hard-coded colours, the baseline allows 1.');
    expect(message).toContain('src/a.css:2:12  hex colour #222  -> use a token from packages/ui/src/tokens.css');

    const below = compare(result, { files: { 'src/a.css': 5 } });
    expect(below.errors).toEqual([]);
    expect(formatReport(below)).toContain('src/a.css: down to 2 from 5. Lower the baseline: run `pnpm lint:design --update`');
  });

  it('fails a new file with colours that is not in the baseline', () => {
    tree({ 'src/new.tsx': '<div className="bg-[#123456]" />' });
    const report = compare(scan(root, {}), { files: {} });
    expect(formatReport(report)).toContain('src/new.tsx:1:17  Tailwind arbitrary colour bg-[#123456]');
  });

  it('reports baseline entries for files that no longer exist', () => {
    const report = compare({ counts: {}, findings: {} }, { files: { 'src/gone.css': 3 } }, () => false);
    expect(formatReport(report)).toContain('src/gone.css: listed in scripts/design-tokens-baseline.json under "files" but the file does not exist');
  });

  it('--update only lowers the baseline', () => {
    const next = lowered({ $comment: 'kept', files: { 'src/a.css': 5, 'src/b.css': 2, 'src/c.css': 1 } }, { 'src/a.css': 3, 'src/b.css': 9 });
    expect(next).toEqual({ $comment: 'kept', files: { 'src/a.css': 3, 'src/b.css': 2 } });
  });
});

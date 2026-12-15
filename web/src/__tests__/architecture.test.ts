// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The layers of the web app and what each may import. See docs/admin-console.md. */
const SRC = resolve(import.meta.dirname, '..');

const MAY_IMPORT: Record<string, string[]> = {
  'shared-kernel': [],
  domain: ['domain', 'shared-kernel'],
  application: ['application', 'domain', 'shared-kernel'],
  infrastructure: ['infrastructure', 'application', 'domain', 'shared-kernel'],
  shared: ['shared'],
  features: ['features', 'application', 'domain', 'shared', 'shared-kernel'],
  app: ['app', 'features', 'application', 'domain', 'shared', 'shared-kernel'],
};
/** Packages a layer must not know about. */
const BANNED: Record<string, RegExp> = {
  domain: /^(react|@supabase|@bhramastra\/ui|lucide-react)/,
  application: /^(@supabase|@bhramastra\/ui)/,
  features: /^@supabase/,
  app: /^@supabase/,
  shared: /^@supabase/,
};

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  );

describe('web app layers', () => {
  it.each(Object.keys(MAY_IMPORT))('%s imports only what it may', (layer) => {
    const broken: string[] = [];
    for (const file of files(join(SRC, layer))) {
      for (const [, spec] of readFileSync(file, 'utf8').matchAll(/(?:from|import\()\s*'([^']+)'/g)) {
        const where = `${relative(SRC, file)} → ${spec}`;
        if (!spec!.startsWith('.')) {
          if (BANNED[layer]?.test(spec!)) broken.push(where);
          continue;
        }
        const target = relative(SRC, resolve(dirname(file), spec!));
        if (target.startsWith('..')) {
          if (layer !== 'shared-kernel') broken.push(where);
          continue;
        }
        const to = target.split('/')[0]!;
        if (!MAY_IMPORT[layer]!.includes(to)) broken.push(where);
      }
    }
    expect(broken).toEqual([]);
  });
});

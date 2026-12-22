// @vitest-environment node
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createFileCookieStore } from './cookieStore.ts';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'bhr-cookies-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const url = new URL('https://api.example.test/v1/items');

it('keeps cookies from Set-Cookie and returns the ones that match, across store instances', async () => {
  const first = createFileCookieStore({ directory: dir, environmentId: 'env-a' });
  await first.apply(url, ['sid=abc; Path=/; Secure; HttpOnly', 'theme=dark; Path=/other']);
  const again = createFileCookieStore({ directory: dir, environmentId: 'env-a' });
  const sent = await again.read(url);
  expect(sent.map((c) => `${c.name}=${c.value}`)).toEqual(['sid=abc']);
});

it('keeps each environment in its own file', async () => {
  const a = createFileCookieStore({ directory: dir, environmentId: 'env-a' });
  const b = createFileCookieStore({ directory: dir, environmentId: 'env-b' });
  await a.apply(url, ['sid=abc; Path=/']);
  expect(a.path).not.toBe(b.path);
  expect(await b.read(url)).toEqual([]);
});

it.skipIf(process.platform === 'win32')('writes the file readable by its owner only', async () => {
  const store = createFileCookieStore({ directory: dir, environmentId: 'env-a' });
  await store.apply(url, ['sid=abc; Path=/']);
  expect((await stat(store.path)).mode & 0o777).toBe(0o600);
  await store.apply(url, ['sid=def; Path=/']);
  expect((await stat(store.path)).mode & 0o777).toBe(0o600);
});

it('drops expired cookies and honours a delete from the server', async () => {
  let now = 1_000_000;
  const store = createFileCookieStore({ directory: dir, environmentId: 'env-a', now: () => now });
  await store.apply(url, ['short=1; Path=/; Max-Age=10', 'long=1; Path=/']);
  now += 11_000;
  expect((await store.read(url)).map((c) => c.name)).toEqual(['long']);
  await store.apply(url, ['long=; Path=/; Max-Age=0']);
  expect(await store.read(url)).toEqual([]);
});

it('treats a damaged file as an empty jar and replaces it on the next write', async () => {
  const store = createFileCookieStore({ directory: dir, environmentId: 'env-a' });
  await writeFile(store.path, '{not json');
  expect(await store.read(url)).toEqual([]);
  await store.apply(url, ['sid=abc; Path=/']);
  expect(JSON.parse(await readFile(store.path, 'utf8')).cookies).toHaveLength(1);
});

it('ignores entries that are not cookies', async () => {
  const store = createFileCookieStore({ directory: dir, environmentId: 'env-a' });
  await writeFile(store.path, JSON.stringify({ cookies: [{ name: 1 }, null, 'x'] }));
  expect(await store.read(url)).toEqual([]);
});

it('clear removes the file and survives running twice', async () => {
  const store = createFileCookieStore({ directory: dir, environmentId: 'env-a' });
  await store.apply(url, ['sid=abc; Path=/']);
  await store.clear();
  await store.clear();
  expect(await store.read(url)).toEqual([]);
});

it('does not lose cookies when applies overlap', async () => {
  const store = createFileCookieStore({ directory: dir, environmentId: 'env-a' });
  await Promise.all(['a', 'b', 'c', 'd'].map((n) => store.apply(url, [`${n}=1; Path=/`])));
  expect((await store.read(url)).map((c) => c.name).sort()).toEqual(['a', 'b', 'c', 'd']);
});

it('keeps every cookie when separate store instances of one environment write at the same time', async () => {
  // The companion makes a store per execution, and up to four executions run at once.
  const stores = Array.from({ length: 4 }, () => createFileCookieStore({ directory: dir, environmentId: 'env-a' }));
  await Promise.all(stores.map((store, i) => store.apply(url, [`c${i}=v${i}; Path=/`])));
  const sent = await createFileCookieStore({ directory: dir, environmentId: 'env-a' }).read(url);
  expect(sent.map((c) => c.name).sort()).toEqual(['c0', 'c1', 'c2', 'c3']);
});

it('serialises concurrent writes even when the directory is spelled differently', async () => {
  const sameDir = join(dir, '..', basename(dir));
  const a = createFileCookieStore({ directory: dir, environmentId: 'env-a' });
  const b = createFileCookieStore({ directory: sameDir, environmentId: 'env-a' });
  await Promise.all([a.apply(url, ['one=1; Path=/']), b.apply(url, ['two=2; Path=/'])]);
  expect((await a.read(url)).map((c) => c.name).sort()).toEqual(['one', 'two']);
});

it('removes its temporary file when replacing the cookie jar fails', async () => {
  const store = createFileCookieStore({ directory: dir, environmentId: 'env-a' });
  // Make rename fail deterministically by putting a directory at the destination path.
  await mkdir(store.path);
  await expect(store.apply(url, ['sid=abc; Path=/'])).rejects.toThrow();
  expect((await readdir(dir)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
});

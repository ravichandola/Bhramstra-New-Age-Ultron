import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { applySetCookies, matchCookies, type CookieStore, type StoredCookie } from '@bhramastra/api-core';

export interface FileCookieStore extends CookieStore {
  /** Forgets every cookie of this environment. */
  clear(): Promise<void>;
  /** The file the cookies live in (for tests and the troubleshooting guide). */
  readonly path: string;
}

/** A name that is safe on every file system and still different for different environments. */
export function cookieFileName(environmentId: string): string {
  const hash = createHash('sha256').update(environmentId).digest('hex').slice(0, 16);
  return `cookies-${hash}.json`;
}

function isStoredCookie(value: unknown): value is StoredCookie {
  const c = value as Partial<StoredCookie> | null;
  return typeof c === 'object' && c !== null && typeof c.name === 'string' && typeof c.value === 'string'
    && typeof c.domain === 'string' && typeof c.path === 'string' && typeof c.hostOnly === 'boolean'
    && typeof c.secure === 'boolean' && typeof c.createdAt === 'number'
    && (c.expiresAt === null || typeof c.expiresAt === 'number');
}

/**
 * The cookie jar of one environment, kept in a file in the companion's data folder (mode 0600: cookie values are
 * credentials). Parsing, matching and expiry are the shared engine's; this only stores the result. A damaged file is
 * treated as an empty jar, never as an error that blocks sending.
 */
export function createFileCookieStore(options: { directory: string; environmentId: string; now?: () => number }): FileCookieStore {
  const path = join(options.directory, cookieFileName(options.environmentId));
  const now = options.now ?? Date.now;
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work);
    queue = run.catch(() => undefined);
    return run;
  };

  async function load(): Promise<StoredCookie[]> {
    try {
      const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
      const list = (parsed as { cookies?: unknown } | null)?.cookies;
      return Array.isArray(list) ? list.filter(isStoredCookie) : [];
    } catch {
      return [];
    }
  }

  async function save(cookies: readonly StoredCookie[]): Promise<void> {
    await mkdir(options.directory, { recursive: true, mode: 0o700 });
    const temporary = `${path}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify({ version: 1, cookies }), { mode: 0o600 });
    await chmod(temporary, 0o600);
    await rename(temporary, path);
  }

  return {
    path,
    read: (url) => serial(async () => matchCookies(await load(), url, now())),
    apply: (url, setCookieHeaders) => serial(async () => {
      const current = await load();
      const next = applySetCookies(current, setCookieHeaders, url, now());
      if (JSON.stringify(next) !== JSON.stringify(current)) await save(next);
    }),
    clear: () => serial(() => rm(path, { force: true })),
  };
}

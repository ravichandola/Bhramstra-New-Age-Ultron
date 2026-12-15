import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { extname, join, sep } from 'node:path';
import { RUN_ID } from '../src/domain/functionalTests';

/** The files a Playwright HTML report (and its trace viewer) is made of. Anything else is sent as plain bytes. */
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.webm': 'video/webm',
  '.zip': 'application/zip',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

export function contentType(path: string): string {
  return TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * The file a report URL names, only when it is inside that run's `report/` folder. The path is decoded once;
 * NUL, backslashes, `.` and `..` segments are refused, and the real path (symlinks followed) must stay inside.
 */
export async function safeReportPath(runsDir: string, id: string, urlPath: string): Promise<string | null> {
  if (!RUN_ID.test(id)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const parts = (decoded === '' || decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '')).split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return null;
  try {
    const root = await realpath(join(runsDir, id, 'report'));
    const file = await realpath(join(root, ...parts));
    if (!file.startsWith(root + sep)) return null;
    return (await stat(file)).isFile() ? file : null;
  } catch {
    return null;
  }
}

/** Sends a report file. Nothing in it is trusted to choose its own type. */
export function sendReportFile(res: ServerResponse, file: string, method: string): void {
  res.statusCode = 200;
  res.setHeader('Content-Type', contentType(file));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  if (method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

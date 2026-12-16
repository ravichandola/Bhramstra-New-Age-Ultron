import type { IncomingMessage, ServerResponse } from 'node:http';
import { RUN_ID, type FunctionalSpec } from '../src/domain/functionalTests';
import { checkApiRequest, checkReportRequest } from './guard';
import { safeReportPath, sendReportFile } from './reports';
import { validateStartRequest } from './request';
import { RunnerBusyError, type FunctionalRunnerService } from './runner';
import { KEEP_RUNS } from './runsStore';

/** The URL prefixes the runner answers on; everything else goes on to Vite. */
export const API_PREFIX = '/__functional/api/';
export const REPORTS_PREFIX = '/__functional/reports/';
export const MAX_BODY = 16 * 1024;

export interface RouteDeps {
  runner: Pick<FunctionalRunnerService, 'start' | 'list' | 'progress' | 'cancel' | 'activeId'>;
  listSpecs: () => Promise<FunctionalSpec[]>;
  runsDir: string;
  token: string;
  /** The port the dev server listens on, for the Host check. */
  port: () => number;
}

type Next = (error?: unknown) => void;

function send(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}

class BodyError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      // Past the limit the rest is read and dropped, so the 413 answer still reaches the browser.
      if (size <= MAX_BODY) chunks.push(chunk);
    });
    req.on('end', () => {
      if (size > MAX_BODY) return reject(new BodyError(413, 'The request is too large.'));
      const text = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new BodyError(400, 'The request is not valid JSON.'));
      }
    });
    req.on('error', reject);
  });
}

async function api(req: IncomingMessage, res: ServerResponse, url: URL, deps: RouteDeps): Promise<void> {
  const method = req.method ?? 'GET';
  const refused = checkApiRequest(method, req.headers, deps.port(), deps.token);
  if (refused) return send(res, refused.status, { error: refused.error });

  const path = url.pathname.slice(API_PREFIX.length).split('/');
  const [head, id, action] = path;

  if (method === 'GET' && head === 'specs' && path.length === 1) return send(res, 200, { specs: await deps.listSpecs() });

  if (head === 'runs' && path.length === 1) {
    if (method === 'GET') {
      const limit = Math.min(KEEP_RUNS, Math.max(1, Number(url.searchParams.get('limit')) || KEEP_RUNS));
      return send(res, 200, await deps.runner.list(limit));
    }
    if (method === 'POST') {
      const body = await readBody(req);
      const known = new Set((await deps.listSpecs()).map((s) => s.path));
      const checked = validateStartRequest(body, known);
      if (!checked.ok) return send(res, 400, { error: checked.error });
      try {
        return send(res, 201, { run: await deps.runner.start(checked.value) });
      } catch (error) {
        if (error instanceof RunnerBusyError) return send(res, 409, { error: error.message, active: error.active });
        throw error;
      }
    }
  }

  if (head === 'runs' && id && RUN_ID.test(id)) {
    if (method === 'GET' && path.length === 2) {
      const after = Math.max(0, Math.floor(Number(url.searchParams.get('after')) || 0));
      const progress = await deps.runner.progress(id, after);
      return progress ? send(res, 200, progress) : send(res, 404, { error: 'This run is not here any more.' });
    }
    if (method === 'POST' && action === 'cancel' && path.length === 3) {
      const run = await deps.runner.cancel(id);
      return run ? send(res, 202, { run }) : send(res, 409, { error: 'This run is not going.' });
    }
  }
  return send(res, 404, { error: 'Not found.' });
}

async function report(req: IncomingMessage, res: ServerResponse, url: URL, deps: RouteDeps): Promise<void> {
  const method = req.method ?? 'GET';
  const refused = checkReportRequest(method, req.headers, deps.port());
  if (refused) return send(res, refused.status, { error: refused.error });
  const rest = url.pathname.slice(REPORTS_PREFIX.length);
  const slash = rest.indexOf('/');
  const id = slash === -1 ? rest : rest.slice(0, slash);
  // /reports/<id> without a slash would break the report's relative links.
  if (slash === -1) {
    res.statusCode = 302;
    res.setHeader('Location', `${REPORTS_PREFIX}${id}/`);
    return void res.end();
  }
  const file = await safeReportPath(deps.runsDir, id, rest.slice(slash + 1));
  if (!file) return send(res, 404, { error: 'This report is not here.' });
  sendReportFile(res, file, method);
}

/** Connect middleware for the dev server. */
export function functionalRoutes(deps: RouteDeps) {
  return (req: IncomingMessage, res: ServerResponse, next: Next): void => {
    const raw = req.url ?? '';
    if (!raw.startsWith(API_PREFIX) && !raw.startsWith(REPORTS_PREFIX)) return next();
    // Only the path and query are used; the Host header is checked on its own.
    const url = new URL(raw, 'http://local');
    const handle = raw.startsWith(API_PREFIX) ? api : report;
    handle(req, res, url, deps).catch((error: unknown) => {
      if (error instanceof BodyError) return send(res, error.status, { error: error.message });
      send(res, 500, { error: 'The test runner failed. See the dev server output.' });
      console.error('[functional tests]', error);
    });
  };
}

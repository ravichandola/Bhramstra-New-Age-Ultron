// The request handling for ci-suites, without Deno or Supabase imports so Vitest can test it.

import { expandBlocks } from './expandBlocks.js';
import { isWorkspaceFile } from './storagePath.ts';

export interface CiBlock {
  id: string;
  name: string;
  steps: unknown[];
  recording: unknown;
  recording_path: string | null;
}

export interface CiDeps {
  /** Calls public.ci_suites with the token's hash; null when the token is unknown or revoked. */
  rpc: (tokenHash: string) => Promise<unknown>;
  /** A short-lived link to a file in the workspace bucket, or null when it is gone. */
  signedUrl: (path: string) => Promise<string | null>;
  /** The workspace's blocks with these ids, without the deleted ones. */
  blocks: (workspaceId: string, ids: string[]) => Promise<CiBlock[]>;
  /** The JSON of a file in the workspace bucket, or null when it is gone. */
  file: (path: string) => Promise<unknown>;
}

interface CiTestCase {
  id?: string;
  steps?: Array<{ blockId?: string }>;
  recording?: unknown;
  recordingPath?: string | null;
  recordingUrl?: string | null;
  [key: string]: unknown;
}
interface CiResult {
  workspace: { id: string; name: string };
  suites: Array<{ testCases: CiTestCase[]; [key: string]: unknown }>;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const blockIdsOf = (tc: CiTestCase): string[] => (tc.steps ?? []).flatMap((s) => (s.blockId ? [s.blockId] : []));

/**
 * Puts the steps, actions and checkpoints of each block in place of its block step, as the extension does before
 * a run, so a CI job only ever sees plain steps. A block that is gone becomes a step that fails.
 */
async function inlineBlocks(result: CiResult, deps: CiDeps): Promise<void> {
  const cases = result.suites.flatMap((s) => s.testCases).filter((tc) => blockIdsOf(tc).length > 0);
  if (cases.length === 0) return;
  const rows = await deps.blocks(result.workspace.id, [...new Set(cases.flatMap(blockIdsOf))]);
  const blocks = (await Promise.all(rows.map(async (row) => {
    const path = row.recording_path && isWorkspaceFile(row.recording_path, result.workspace.id, 'blocks') ? row.recording_path : null;
    const recording = row.recording ?? (path ? await deps.file(path) : null);
    return recording ? { id: row.id, name: row.name, steps: row.steps, recording, updatedAt: 0 } : null;
  }))).filter((b) => b !== null);
  const expand = expandBlocks(blocks);

  for (const tc of cases) {
    // The case's own recording has to be here to add the blocks' to it.
    if (!tc.recording && tc.recordingPath) {
      tc.recording = await deps.file(tc.recordingPath);
      if (!tc.recording) throw new Error('A recording could not be read.');
    }
    const done = expand({ ...tc, sessionId: tc.id, recording: tc.recording ?? undefined });
    Object.assign(tc, { steps: done.steps, recording: done.recording ?? null, recordingPath: null });
  }
}

/**
 * Forgets a recording path that is not a file of this workspace's `test-cases/` folder. The service role reads these
 * paths, and a path with `..` in it would otherwise reach another workspace's files. Such a path counts as no file.
 */
export function dropForeignPaths(result: CiResult): void {
  for (const suite of result.suites) {
    for (const tc of suite.testCases) {
      if (tc.recordingPath && !isWorkspaceFile(tc.recordingPath, result.workspace.id, 'test-cases')) tc.recordingPath = null;
    }
  }
}

export async function handleCiSuites(req: Request, deps: CiDeps): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return json({ error: 'Use GET with the header Authorization: Bearer <CI token>.' }, 405);
  }
  const token = req.headers.get('authorization')?.match(/^Bearer\s+(bhci_[0-9a-f]{64})\s*$/i)?.[1];
  if (!token) {
    return json({ error: 'Send a CI token in the header Authorization: Bearer <CI token>. An owner or admin creates one in the Admin Console under CI tokens.' }, 401);
  }

  let result: CiResult | null;
  try {
    result = (await deps.rpc(await sha256Hex(token.toLowerCase()))) as CiResult | null;
  } catch {
    return json({ error: 'Could not read the suites. Try again in a minute.' }, 503);
  }
  if (!result) {
    return json({ error: 'This CI token is not valid or was revoked. Ask an owner or admin for a new one.' }, 401);
  }

  dropForeignPaths(result);
  try {
    await inlineBlocks(result, deps);
  } catch {
    return json({ error: 'Could not read the blocks of the suites. Try again in a minute.' }, 503);
  }

  for (const suite of result.suites) {
    for (const tc of suite.testCases) {
      if (tc.recordingPath) tc.recordingUrl = await deps.signedUrl(tc.recordingPath);
      delete tc.recordingPath;
    }
  }
  return json(result);
}

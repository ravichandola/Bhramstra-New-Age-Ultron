// The request handling for ci-suites, without Deno or Supabase imports so Vitest can test it.

export interface CiDeps {
  /** Calls public.ci_suites with the token's hash; null when the token is unknown or revoked. */
  rpc: (tokenHash: string) => Promise<unknown>;
  /** A short-lived link to a file in the workspace bucket, or null when it is gone. */
  signedUrl: (path: string) => Promise<string | null>;
}

interface CiTestCase {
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

  for (const suite of result.suites) {
    for (const tc of suite.testCases) {
      if (tc.recordingPath) tc.recordingUrl = await deps.signedUrl(tc.recordingPath);
      delete tc.recordingPath;
    }
  }
  return json(result);
}

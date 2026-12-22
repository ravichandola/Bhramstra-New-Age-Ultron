// The request handling for ci-api-publish, without Deno or Supabase imports so Vitest can test it.
import { sha256Hex } from './ciSuites.ts';

export interface CiPublishDeps {
  /** Calls public.ci_publish_api_run with the token's hash. Null when the token is unknown or revoked. */
  rpc: (tokenHash: string, summary: unknown) => Promise<unknown>;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function handleCiApiPublish(req: Request, deps: CiPublishDeps): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'Use POST with the header Authorization: Bearer <CI token>.' }, 405);
  const token = req.headers.get('authorization')?.match(/^Bearer\s+(bhci_[0-9a-f]{64})\s*$/i)?.[1];
  if (!token) return json({ error: 'Send a CI token in the header Authorization: Bearer <CI token>.' }, 401);

  const text = await req.text();
  if (text.length > 32_768) return json({ error: 'The summary is too large.' }, 413);
  let summary: unknown;
  try {
    summary = JSON.parse(text);
  } catch {
    return json({ error: 'The body must be JSON.' }, 400);
  }

  let result: unknown;
  try {
    result = await deps.rpc(await sha256Hex(token.toLowerCase()), summary);
  } catch (error) {
    // Messages from the database for a bad summary are written for people and hold no data.
    const message = error instanceof Error ? error.message : '';
    if (/not valid|not allowed|too large|does not exist|disabled/i.test(message)) return json({ error: message }, 422);
    return json({ error: 'Could not store the result. Try again in a minute.' }, 503);
  }
  if (!result) return json({ error: 'This CI token is not valid or was revoked. Ask an owner or admin for a new one.' }, 401);
  return json({ ok: true });
}

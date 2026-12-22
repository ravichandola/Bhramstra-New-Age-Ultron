/** Offline-testable MFA coordinator. Identity and assurance come only from the provider adapter. */
export interface ChallengeIdentity { userId: string; sessionId: string; assurance: 'aal1' | 'aal2' }
export interface ActionIntent {
  intentId: string; actorId: string; sessionId: string; workspaceId: string; operation: string;
  resourceId: string | null; binding: Record<string, unknown>; expiresAt: string;
}
export interface VerifiedSession { accessToken: string; refreshToken: string }
export interface ChallengeCaller {
  identity(token?: string): Promise<ChallengeIdentity>;
  intent(id: string): Promise<ActionIntent | null>;
  challenge(factorId: string): Promise<string>;
  verify(factorId: string, challengeId: string, code: string): Promise<VerifiedSession>;
}
export interface SecurityChallengeDeps {
  configured: boolean;
  origins: readonly string[];
  caller(token: string, signal: AbortSignal): ChallengeCaller;
  bind(intent: ActionIntent, factorId: string, challengeId: string, signal: AbortSignal): Promise<void>;
  attempt(intent: ActionIntent, signal: AbortSignal): Promise<{ attemptId: string; factorId: string; challengeId: string }>;
  complete(intent: ActionIntent, attemptId: string, signal: AbortSignal): Promise<{ proof: string; expiresAt: string }>;
  fail(intent: ActionIntent, attemptId: string, signal: AbortSignal): Promise<void>;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handleSecurityChallenge(req: Request, deps: SecurityChallengeDeps): Promise<Response> {
  const origin = req.headers.get('origin');
  const allowed = !origin || deps.origins.includes(origin);
  const headers = {
    'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', Vary: 'Origin',
    ...(origin && allowed ? { 'access-control-allow-origin': origin } : {}),
  };
  const json = (status: number, reasonCode: string, data: Record<string, unknown> = {}) =>
    new Response(JSON.stringify({ reasonCode, ...data }), { status, headers });
  if (!allowed) return json(403, 'origin_forbidden');
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
    ...headers, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'authorization, content-type, apikey, x-client-info',
  } });
  if (req.method !== 'POST') return json(405, 'method_not_allowed');
  if (!deps.configured) return json(503, 'challenge_unavailable');
  const token = /^Bearer ([A-Za-z0-9._~-]+)$/.exec(req.headers.get('authorization') ?? '')?.[1];
  if (!token) return json(401, 'unauthenticated');
  if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return json(400, 'invalid_request');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  let timedOut: ReturnType<typeof setTimeout> | undefined;
  try {
    const work = async () => {
      const reader = req.body?.getReader();
      if (!reader) return json(400, 'invalid_request');
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          bytes += part.value.byteLength;
          if (bytes > 4096) { await reader.cancel(); return json(413, 'request_too_large'); }
          chunks.push(part.value);
        }
      } finally { reader.releaseLock(); }
      const raw = new Uint8Array(bytes);
      let offset = 0;
      for (const chunk of chunks) { raw.set(chunk, offset); offset += chunk.byteLength; }
      let body: Record<string, unknown>;
      try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); }
      catch { return json(400, 'invalid_request'); }
      if (!body || typeof body !== 'object' || Array.isArray(body) || !uuid.test(String(body.intentId ?? ''))
        || !['challenge', 'verify'].includes(String(body.phase))) return json(400, 'invalid_request');
      const fields = body.phase === 'challenge' ? ['phase', 'intentId', 'factorId'] : ['phase', 'intentId', 'code'];
      if (Object.keys(body).some((key) => !fields.includes(key))) return json(400, 'invalid_request');
      if (body.phase === 'challenge' ? !uuid.test(String(body.factorId ?? '')) : !/^\d{6}$/.test(String(body.code ?? ''))) return json(400, 'invalid_request');
      const caller = deps.caller(token, controller.signal);
      let identity: ChallengeIdentity;
      try { identity = await caller.identity(); } catch { return json(401, 'unauthenticated'); }
      const intent = await caller.intent(body.intentId as string);
      if (!intent || intent.actorId !== identity.userId || intent.sessionId !== identity.sessionId) return json(404, 'not_found');
      if (body.phase === 'challenge') {
        const challengeId = await caller.challenge(body.factorId as string);
        if (controller.signal.aborted) return json(503, 'challenge_unavailable');
        await deps.bind(intent, body.factorId as string, challengeId, controller.signal);
        return json(200, 'challenge_created', { intentId: intent.intentId });
      }
      const attempt = await deps.attempt(intent, controller.signal);
      let completed = false;
      try {
        const session = await caller.verify(attempt.factorId, attempt.challengeId, body.code as string);
        const verified = await caller.identity(session.accessToken);
        if (verified.assurance !== 'aal2' || verified.userId !== identity.userId || verified.sessionId !== identity.sessionId) return json(403, 'verification_denied');
        if (controller.signal.aborted) return json(503, 'challenge_unavailable');
        const proof = await deps.complete(intent, attempt.attemptId, controller.signal);
        if (!proof || typeof proof.proof !== 'string' || !/^[0-9a-f-]{64,128}$/i.test(proof.proof) || !Number.isFinite(Date.parse(proof.expiresAt))) throw new Error('proof_unavailable');
        completed = true;
        // This is the supported Auth session upgrade, not a target API secret. Never log this response.
        return json(200, 'verified', { ...proof, session });
      } finally {
        if (!completed) await deps.fail(intent, attempt.attemptId, controller.signal).catch(() => undefined);
      }
    };
    return await Promise.race([work(), new Promise<Response>((resolve) => {
      timedOut = setTimeout(() => { controller.abort(); resolve(json(503, 'challenge_unavailable')); }, 15_000);
    })]);
  } catch {
    // Includes provider errors, rate limits, expired intents and audit/database outages. No raw text escapes.
    return json(403, 'verification_denied');
  } finally { clearTimeout(timeout); if (timedOut) clearTimeout(timedOut); }
}

// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { handleSecurityChallenge, type ActionIntent, type ChallengeIdentity, type SecurityChallengeDeps } from './securityChallenge.ts';

const ids = ['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003'];
const original: ChallengeIdentity = { userId: ids[0]!, sessionId: ids[1]!, assurance: 'aal1' };
const intent: ActionIntent = { intentId: ids[2]!, actorId: original.userId, sessionId: original.sessionId,
  workspaceId: ids[0]!, operation: 'member.remove', resourceId: ids[1]!, binding: {}, expiresAt: '2099-01-01T00:00:00Z' };

function fixture() {
  const caller = {
    identity: vi.fn(async (token?: string) => ({ ...original, assurance: token ? 'aal2' as const : 'aal1' as const })),
    intent: vi.fn(async () => intent as ActionIntent | null), challenge: vi.fn(async () => 'provider-challenge'),
    verify: vi.fn(async () => ({ accessToken: 'upgraded.synthetic.token', refreshToken: 'synthetic-refresh' })),
  };
  const deps: SecurityChallengeDeps = {
    configured: true, origins: ['https://console.example.test'], caller: () => caller,
    bind: vi.fn(async () => {}), attempt: vi.fn(async () => ({ attemptId: 'attempt-1', factorId: ids[0]!, challengeId: 'provider-challenge' })),
    complete: vi.fn(async () => ({ proof: 'a'.repeat(64), expiresAt: '2099-01-01T00:00:00Z' })),
    fail: vi.fn(async () => {}),
  };
  const request = (body: unknown, headers: Record<string, string> = {}) => new Request('https://identity.example.test/security-challenge', {
    method: 'POST', headers: { authorization: 'Bearer synthetic.token', 'content-type': 'application/json', origin: 'https://console.example.test', ...headers }, body: JSON.stringify(body),
  });
  return { caller, deps, request };
}
const start = { phase: 'challenge', intentId: ids[2], factorId: ids[0] };
const verify = { phase: 'verify', intentId: ids[2], code: '123456' };

describe('action-specific MFA coordinator (offline provider contract)', () => {
  it('binds the exact provider challenge and never mints from a client MFA flag', async () => {
    const f = fixture();
    const response = await handleSecurityChallenge(f.request(start), f.deps);
    expect(response.status).toBe(200);
    expect(f.deps.bind).toHaveBeenCalledWith(intent, ids[0], 'provider-challenge', expect.any(AbortSignal));
    expect(f.deps.complete).not.toHaveBeenCalled();
    expect(await response.json()).toEqual({ reasonCode: 'challenge_created', intentId: ids[2] });
  });
  it('issues only after exact stored challenge verification and same upgraded session', async () => {
    const f = fixture();
    const response = await handleSecurityChallenge(f.request(verify), f.deps);
    expect(response.status).toBe(200);
    expect(f.caller.verify).toHaveBeenCalledWith(ids[0], 'provider-challenge', '123456');
    expect(f.caller.identity).toHaveBeenLastCalledWith('upgraded.synthetic.token');
    expect(f.deps.complete).toHaveBeenCalledWith(intent, 'attempt-1', expect.any(AbortSignal));
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
  it.each([
    { ...original, userId: ids[2]! }, { ...original, sessionId: ids[2]! }, original,
  ])('denies an unrelated or insufficient upgraded identity', async (identity) => {
    const f = fixture();
    f.caller.identity.mockResolvedValueOnce(original).mockResolvedValueOnce(identity);
    expect((await handleSecurityChallenge(f.request(verify), f.deps)).status).toBe(403);
    expect(f.deps.complete).not.toHaveBeenCalled();
    expect(f.deps.fail).toHaveBeenCalled();
  });
  it('denies another session before contacting the provider', async () => {
    const f = fixture();
    f.caller.intent.mockResolvedValue({ ...intent, sessionId: ids[2]! });
    expect((await handleSecurityChallenge(f.request(start), f.deps)).status).toBe(404);
    expect(f.caller.challenge).not.toHaveBeenCalled();
  });
  it('cannot accept identity, assurance or challenge substitution from request data', async () => {
    const f = fixture();
    for (const extra of [{ userId: ids[1] }, { aal: 'aal2' }, { challengeId: 'attacker' }, { workspaceId: ids[2] }]) {
      expect((await handleSecurityChallenge(f.request({ ...verify, ...extra }), f.deps)).status).toBe(400);
    }
    expect(f.caller.verify).not.toHaveBeenCalled();
  });
  it('fails closed on unavailable configuration, invalid auth, provider/database outages', async () => {
    const f = fixture();
    expect((await handleSecurityChallenge(f.request(start), { ...f.deps, configured: false })).status).toBe(503);
    f.caller.identity.mockRejectedValueOnce(new Error('synthetic-secret-marker'));
    const denied = await handleSecurityChallenge(f.request(start), f.deps);
    expect(denied.status).toBe(401);
    expect(await denied.text()).not.toContain('synthetic-secret-marker');
    f.caller.verify.mockRejectedValueOnce(new Error('synthetic-secret-marker'));
    const unavailable = await handleSecurityChallenge(f.request(verify), f.deps);
    expect(unavailable.status).toBe(403);
    expect(await unavailable.text()).not.toContain('synthetic-secret-marker');
    expect(f.deps.complete).not.toHaveBeenCalled();
  });
  it('enforces origins and bounds unparseable or oversized request data', async () => {
    const f = fixture();
    expect((await handleSecurityChallenge(f.request(start, { origin: 'https://other.example.test' }), f.deps)).status).toBe(403);
    expect((await handleSecurityChallenge(f.request({ ...start, data: 'x'.repeat(5000) }), f.deps)).status).toBe(413);
    expect((await handleSecurityChallenge(f.request({ ...verify, code: '123' }), f.deps)).status).toBe(400);
    expect(f.caller.challenge).not.toHaveBeenCalled();
  });
});

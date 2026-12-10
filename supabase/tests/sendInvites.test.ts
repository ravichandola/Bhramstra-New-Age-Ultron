// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FROM, handleSendInvites, type Deps, type Gateway, type OpenInvite } from '../functions/_shared/sendInvites';

const WS = '11111111-1111-4111-8111-111111111111';
const I1 = '22222222-2222-4222-8222-222222222222';
const I2 = '33333333-3333-4333-8333-333333333333';
const I3 = '44444444-4444-4444-8444-444444444444';

const invites: OpenInvite[] = [
  { id: I1, email: 'neha@acme.in', role: 'tester', expiresAt: '2026-12-17T00:00:00Z' },
  { id: I2, email: 'old@acme.in', role: 'tester', expiresAt: '2026-12-01T00:00:00Z' },
];

let role: string | null;
let env: Record<string, string>;
let fetchMock: ReturnType<typeof vi.fn>;
let gatewayFor: ReturnType<typeof vi.fn>;
let db: Gateway;

beforeEach(() => {
  role = 'admin';
  env = { RESEND_API_KEY: 're_test_123' };
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: 'e1' }] }), { status: 200 }));
  db = {
    caller: vi.fn(async () => ({ id: 'u1', email: 'ravi@acme.in', name: 'Ravi <Chandola>' })),
    roleIn: vi.fn(async () => role as never),
    workspaceName: vi.fn(async () => 'Acme & Co'),
    openInvites: vi.fn(async (_ws: string, ids: string[]) => invites.filter((i) => ids.includes(i.id))),
  };
  gatewayFor = vi.fn(() => db);
});

function deps(): Deps {
  return { env: (k) => env[k], gateway: gatewayFor as unknown as Deps['gateway'], fetch: fetchMock as unknown as typeof fetch, now: () => new Date('2026-12-10T12:00:00Z') };
}

function call(body: unknown, init: { auth?: string | null; method?: string } = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (init.auth !== null) headers.Authorization = init.auth ?? 'Bearer token-abc';
  return handleSendInvites(
    new Request('https://x.supabase.co/functions/v1/send-invites', { method: init.method ?? 'POST', headers, body: init.method === 'OPTIONS' ? undefined : JSON.stringify(body) }),
    deps(),
  );
}

describe('send-invites function', () => {
  it('answers the browser preflight with CORS headers', async () => {
    const res = await call(undefined, { method: 'OPTIONS' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('authorization');
  });

  it('refuses a request without a token, and an invalid token', async () => {
    expect((await call({ workspaceId: WS, inviteIds: [I1] }, { auth: null })).status).toBe(401);
    db.caller = vi.fn(async () => null);
    const res = await call({ workspaceId: WS, inviteIds: [I1] });
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads the database with the caller\'s own token', async () => {
    await call({ workspaceId: WS, inviteIds: [I1] });
    expect(gatewayFor).toHaveBeenCalledWith('Bearer token-abc');
  });

  it('refuses testers, reviewers and non-members', async () => {
    for (const r of ['tester', 'reviewer', null]) {
      role = r;
      const res = await call({ workspaceId: WS, inviteIds: [I1] });
      expect(res.status).toBe(403);
    }
    expect(db.openInvites).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks the body and caps a call at 50 invites', async () => {
    expect((await call({ workspaceId: 'nope', inviteIds: [I1] })).status).toBe(400);
    expect((await call({ workspaceId: WS, inviteIds: [] })).status).toBe(400);
    expect((await call({ workspaceId: WS, inviteIds: ['x'] })).status).toBe(400);
    const many = Array.from({ length: 51 }, () => I1);
    const res = await call({ workspaceId: WS, inviteIds: many });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ status: 'error', message: 'Email up to 50 invites at a time.' });
  });

  it('says it is not configured when the secret is missing, after checking the caller', async () => {
    env = {};
    const res = await call({ workspaceId: WS, inviteIds: [I1] });
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe('not_configured');
    expect(fetchMock).not.toHaveBeenCalled();
    role = 'tester';
    expect((await call({ workspaceId: WS, inviteIds: [I1] })).status).toBe(403);
  });

  it('sends one email per open invite through Resend and skips expired or closed ones', async () => {
    const res = await call({ workspaceId: WS, inviteIds: [I1, I2, I3, I1] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('sent');
    expect(body.sent).toEqual(['neha@acme.in']);
    expect(body.skipped.map((s: { id: string }) => s.id)).toEqual([I2, I3]);
    expect(body.skipped[0].reason).toContain('has expired');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.resend.com/emails/batch');
    expect(init.headers.Authorization).toBe('Bearer re_test_123');
    const sent = JSON.parse(init.body);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ from: DEFAULT_FROM, to: ['neha@acme.in'], reply_to: 'ravi@acme.in' });
    expect(sent[0].subject).toBe('Ravi <Chandola> invited you to Acme & Co on Bhramastra');
    expect(sent[0].html).toContain('Ravi &lt;Chandola&gt;');
    expect(sent[0].html).toContain('Acme &amp; Co');
  });

  it('uses the sender and install link from the secrets', async () => {
    env = { RESEND_API_KEY: 'k', INVITE_FROM: 'QA <invites@acme.in>', INVITE_EXTENSION_URL: 'https://chromewebstore.google.com/detail/x' };
    await call({ workspaceId: WS, inviteIds: [I1] });
    const sent = JSON.parse(fetchMock.mock.calls[0]![1].body);
    expect(sent[0].from).toBe('QA <invites@acme.in>');
    expect(sent[0].text).toContain('https://chromewebstore.google.com/detail/x');
  });

  it('reports a refusal from the email service in plain words', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ message: 'The acme.in domain is not verified.' }), { status: 403 }));
    const res = await call({ workspaceId: WS, inviteIds: [I1] });
    expect(res.status).toBe(502);
    expect((await res.json()).message).toBe('The email service refused to send the invites (status 403). It said: The acme.in domain is not verified.');
  });
});

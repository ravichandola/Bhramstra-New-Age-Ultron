// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { generateCases, importApiText } from '../../apiImport';
import { detectAuth } from '../auth/detect';
import { AuthError } from '../auth/types';
import { evaluate } from '../checks';
import type { HttpClient, HttpRequest } from '../http';
import { runSuite, type RunOptions } from '../runner';
import { upsertSuite } from '../suite';
import { variablesOf } from '../template';
import type { ApiSuite, AuthConfig } from '../types';

const SPEC = `
openapi: 3.0.0
info: { title: Shop, version: "1" }
servers: [{ url: "https://api.test/v1" }]
security: [{ auth: [] }]
components:
  securitySchemes: { auth: { type: http, scheme: bearer } }
  schemas:
    Order: { type: object, required: [id], properties: { id: { type: string }, qty: { type: integer } } }
paths:
  /login:
    post:
      security: []
      requestBody: { content: { application/json: { schema: { type: object, required: [email, password], properties: { email: { type: string, format: email }, password: { type: string } } } } } }
      responses: { "200": { description: ok } }
  /orders:
    post:
      requestBody: { required: true, content: { application/json: { schema: { type: object, required: [qty], properties: { qty: { type: integer, minimum: 1 } } } } } }
      responses: { "201": { description: ok, content: { application/json: { schema: { $ref: "#/components/schemas/Order" } } } } }
  /orders/{orderId}:
    get:
      parameters: [{ name: orderId, in: path, required: true, schema: { type: string } }]
      responses: { "200": { description: ok, content: { application/json: { schema: { $ref: "#/components/schemas/Order" } } } } }
    delete:
      parameters: [{ name: orderId, in: path, required: true, schema: { type: string } }]
      responses: { "204": { description: gone } }
`;

const inventory = () => importApiText(SPEC);
const suite = (): ApiSuite => {
  const inv = inventory();
  return upsertSuite(undefined, inv, generateCases(inv, new Set(inv.operations.map((o) => o.key)), 1).map((c) => c.item), 1);
};

/** A small API: the login gives a token, everything else needs it. */
function server() {
  const sent: HttpRequest[] = [];
  const http: HttpClient = {
    async send(request) {
      sent.push(request);
      const reply = (status: number, body: unknown) => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), ms: 5 });
      if (request.url.endsWith('/login')) {
        const { password } = JSON.parse(request.body!);
        return password === 'pw' ? reply(200, { data: { token: 'tok-1' } }) : reply(401, {});
      }
      if (request.headers.Authorization !== 'Bearer tok-1') return reply(401, {});
      if (request.method === 'POST') return Number.isInteger(JSON.parse(request.body!).qty) && JSON.parse(request.body!).qty >= 1 ? reply(201, { id: 'o-9', qty: 1 }) : reply(422, {});
      if (request.method === 'DELETE') return { status: 204, headers: {}, body: '', ms: 3 };
      return reply(200, { id: 'o-9', qty: 'one' });
    },
  };
  return { sent, http };
}

const options = (http: HttpClient, extra: Partial<RunOptions> = {}): RunOptions => ({
  http,
  secrets: { username: 'a@b.co', password: 'pw', email: 'a@b.co' },
  allowWrites: true,
  openSignIn: async () => '',
  redirectUrl: 'https://ext.test/',
  ...extra,
});

describe('suite from an import', () => {
  it('takes the server, finds the login and asks only for what is missing', () => {
    const built = suite();
    expect(built.baseUrl).toBe('https://api.test/v1');
    expect(built.auth).toEqual({ type: 'login', values: { loginPath: '/login', usernameField: 'email', passwordField: 'password' } });
    expect(variablesOf(built.items)).toEqual(['orderId', 'password']);
  });

  it('keeps what the tester changed when the file is imported again', () => {
    const first = { ...suite(), baseUrl: 'https://staging.test' };
    first.items[0]!.expect.maxMs = 100;
    const again = upsertSuite(first, inventory(), suite().items, 2);
    expect(again.items).toHaveLength(first.items.length);
    expect(again.baseUrl).toBe('https://staging.test');
    expect(again.items[0]!.expect.maxMs).toBe(100);
  });

  it('picks the OAuth flow the file declares', () => {
    const inv = importApiText(`
openapi: 3.0.0
info: { title: O, version: "1" }
components: { securitySchemes: { o: { type: oauth2, flows: { clientCredentials: { tokenUrl: /oauth/token, scopes: { read: r } } } } } }
paths: {}
`);
    expect(detectAuth(inv)).toEqual({ type: 'oauthClient', values: { tokenUrl: '/oauth/token', authorizationUrl: '', scope: 'read' } });
  });
});

describe('run', () => {
  it('signs in, creates before reading, reuses the new id and checks the schema', async () => {
    const { http, sent } = server();
    const results = await runSuite(suite(), options(http));
    const of = (title: string) => results.find((r) => r.title === title)!;
    expect(sent[0]!.url).toBe('https://api.test/v1/login');
    expect(of('POST /orders: valid request succeeds').verdict).toBe('passed');
    const read = of('GET /orders/{orderId}: valid request succeeds');
    expect(read.request).toBe('GET https://api.test/v1/orders/o-9');
    expect(read.verdict).toBe('failed');
    expect(read.checks.at(-1)!.detail).toContain('body.qty should be integer');
    expect(of('DELETE /orders/{orderId}: valid request succeeds').verdict).toBe('passed');
    // An undocumented error status is shown to a person, not judged.
    expect(of('POST /orders: qty below the minimum 1 (0)').verdict).toBe('review');
    // The fake API refuses no and wrong tokens, as it should.
    expect(of('GET /orders/{orderId}: without credentials is refused').verdict).toBe('passed');
    expect(JSON.stringify(results)).not.toContain('tok-1');
  });

  it('sends nothing that changes data unless allowed', async () => {
    const { http, sent } = server();
    const results = await runSuite(suite(), options(http, { allowWrites: false }));
    // Only the sign-in is a POST. The reads of an unknown id need no real one, so they run.
    expect(sent.map((r) => `${r.method} ${r.url.replace('https://api.test/v1', '')}`)).toEqual(['POST /login', 'GET /orders/999999999999']);
    expect(results.filter((r) => r.verdict !== 'skipped').map((r) => r.title)).toEqual(['GET /orders/{orderId}: an unknown orderId is rejected']);
  });

  it('runs nothing when the sign-in is refused', async () => {
    const { http, sent } = server();
    await expect(runSuite(suite(), options(http, { secrets: { username: 'a', password: 'bad' } }))).rejects.toThrow(AuthError);
    expect(sent).toHaveLength(1);
  });

  const only = (auth: AuthConfig): ApiSuite => ({ ...suite(), auth, items: suite().items.filter((i) => i.method === 'GET' && i.kind === 'happy'), variables: { orderId: '1' } });
  const capture = () => {
    const sent: HttpRequest[] = [];
    const http: HttpClient = { send: async (r) => (sent.push(r), { status: 200, headers: {}, body: '{"access_token":"T"}', ms: 1 }) };
    return { sent, http };
  };

  it.each([
    [{ type: 'apiKey', values: { name: 'x-key', in: 'header' } }, (r: HttpRequest) => r.headers['x-key'] === 'K'],
    [{ type: 'apiKey', values: { name: 'key', in: 'query' } }, (r: HttpRequest) => r.url.includes('key=K')],
    [{ type: 'basic', values: { username: 'u' } }, (r: HttpRequest) => r.headers.Authorization === `Basic ${btoa('u:p')}`],
    [{ type: 'oauthClient', values: { tokenUrl: '/token', clientId: 'c' } }, (r: HttpRequest) => r.headers.Authorization === 'Bearer T'],
  ] as const)('signs with %o', async (auth, signed) => {
    const { sent, http } = capture();
    await runSuite(only(auth as unknown as AuthConfig), options(http, { secrets: { key: 'K', password: 'p', clientSecret: 's' } }));
    expect(signed(sent.at(-1)!)).toBe(true);
  });

  it('completes the authorization code flow with PKCE', async () => {
    const { sent, http } = capture();
    const openSignIn = async (url: string) => {
      const asked = new URL(url);
      expect(asked.searchParams.get('code_challenge_method')).toBe('S256');
      return `https://ext.test/?code=C&state=${asked.searchParams.get('state')}`;
    };
    await runSuite(only({ type: 'oauthCode', values: { authorizationUrl: 'https://id.test/auth', tokenUrl: 'https://id.test/token', clientId: 'c' } }), options(http, { openSignIn }));
    expect(sent[0]!.body).toContain('code_verifier=');
    expect(sent.at(-1)!.headers.Authorization).toBe('Bearer T');
  });
});

describe('checks', () => {
  it('judges status ranges, time and fields', () => {
    const checks = evaluate({ status: '2XX', maxMs: 10, fields: [{ path: 'a.b', equals: '5' }, { path: 'nope' }] }, { status: 201, headers: {}, body: '{"a":{"b":5}}', ms: 50 });
    expect(checks.map((c) => c.verdict)).toEqual(['passed', 'failed', 'passed', 'failed']);
  });
});

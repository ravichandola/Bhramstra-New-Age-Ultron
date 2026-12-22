import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

const loopback = '127.0.0.1';
const maxRequestBytes = 1024 * 1024;
const redirectCodes = new Set(['301', '302', '303', '307', '308']);
const binaryBody = Buffer.from([0x00, 0xff, 0x80, 0x41]);

export interface WorkbenchFixtureServer {
  origin: string;
  close(): Promise<void>;
  /** Makes every token issued so far stop working, as a provider revoking them would. */
  revokeTokens(): void;
  /** How many tokens the fixture issued, and with which grant, for tests of renewal. */
  readonly issued: readonly { grant: string; token: string }[];
}

/** The synthetic OAuth 2.0 client the fixture accepts. These are fixtures, not credentials. */
export const FIXTURE_OAUTH = {
  clientId: 'fixture-client', clientSecret: 'fixture-client-secret',
  /** The one person the password grant accepts. */
  username: 'fixture-user', password: 'fixture-user-password',
} as const;

async function readBody(request: IncomingMessage, limit = maxRequestBytes): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let length = 0;
  // Leave the socket open long enough to send a 413 on oversized requests.
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > limit) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length);
}

function sendDelayed(response: ServerResponse, send: () => void) {
  const timer = setTimeout(send, 100);
  response.once('close', () => clearTimeout(timer));
}

interface OAuthState {
  valid: Set<string>;
  issued: { grant: string; token: string }[];
  refresh?: string;
}

function clientOf(request: IncomingMessage, form: URLSearchParams): { id: string; secret: string } {
  const basic = /^Basic (.+)$/i.exec(request.headers.authorization ?? '');
  if (basic) {
    const [id = '', secret = ''] = Buffer.from(basic[1]!, 'base64').toString().split(':');
    return { id: decodeURIComponent(id), secret: decodeURIComponent(secret) };
  }
  return { id: form.get('client_id') ?? '', secret: form.get('client_secret') ?? '' };
}

/** A tiny token endpoint (client credentials and refresh) and a route that needs the latest valid token. */
async function respondOAuth(path: string, request: IncomingMessage, response: ServerResponse, state: OAuthState): Promise<void> {
  if (path === '/oauth/protected') {
    const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
    if (token && state.valid.has(token)) response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
    else response.writeHead(401, { 'WWW-Authenticate': 'Bearer error="invalid_token"' }).end();
    return;
  }
  const body = await readBody(request);
  const form = new URLSearchParams(body?.toString() ?? '');
  const client = clientOf(request, form);
  const json = (status: number, value: object): void => { response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value)); };
  if (request.method !== 'POST') return void response.writeHead(405).end();
  if (client.id !== FIXTURE_OAUTH.clientId || client.secret !== FIXTURE_OAUTH.clientSecret) return json(401, { error: 'invalid_client' });
  const grant = form.get('grant_type') ?? '';
  if (grant === 'password') {
    if (form.get('username') !== FIXTURE_OAUTH.username || form.get('password') !== FIXTURE_OAUTH.password) {
      return json(400, { error: 'invalid_grant', error_description: 'The user name or password is wrong.' });
    }
  } else if (grant === 'refresh_token') {
    if (form.get('refresh_token') !== state.refresh) return json(400, { error: 'invalid_grant' });
  } else if (grant !== 'client_credentials') {
    return json(400, { error: 'unsupported_grant_type' });
  }
  const token = `fixture-access-${state.issued.length + 1}`;
  state.valid.add(token);
  state.issued.push({ grant, token });
  // The password grant hands out a refresh token, which a later refresh_token call must present.
  if (grant === 'password') state.refresh = `fixture-refresh-${state.issued.length}`;
  const refresh = grant === 'client_credentials' ? {} : { refresh_token: state.refresh };
  json(200, { access_token: token, token_type: 'Bearer', expires_in: 300, scope: form.get('scope') ?? '', ...refresh });
}

async function respond(request: IncomingMessage, response: ServerResponse, oauth: OAuthState): Promise<void> {
  response.setHeader('Cache-Control', 'no-store');
  const target = request.url ?? '/';
  const [path = '/'] = target.split('?', 1);
  const redirectCode = path.slice('/redirect/'.length);
  if (path.startsWith('/redirect/') && redirectCodes.has(redirectCode)) {
    response.writeHead(Number(redirectCode), { Location: '/echo' }).end();
    return;
  }
  if (path === '/r/301-post') { response.writeHead(301, { Location: '/r/final' }).end(); return; }
  if (path === '/r/302-post') { response.writeHead(302, { Location: '/r/final' }).end(); return; }
  if (path === '/r/303') { response.writeHead(303, { Location: '/r/final' }).end(); return; }
  if (path === '/r/307') { response.writeHead(307, { Location: '/r/final' }).end(); return; }
  if (path === '/r/308') { response.writeHead(308, { Location: '/r/final' }).end(); return; }
  if (path === '/r/loop') { response.writeHead(302, { Location: '/r/loop' }).end(); return; }
  if (path.startsWith('/r/chain/')) {
    const remaining = Number(path.slice('/r/chain/'.length));
    const clamped = Number.isInteger(remaining) ? Math.min(remaining, 20) : 0;
    const next = clamped > 1 ? `/r/chain/${clamped - 1}` : '/r/final';
    response.writeHead(302, { Location: next }).end();
    return;
  }

  if (path === '/oauth/token' || path === '/oauth/protected') return respondOAuth(path, request, response, oauth);

  switch (path) {
    case '/echo':
    case '/r/final':
    case '/drop': {
      const body = await readBody(request);
      if (!body) {
        response.writeHead(413, { Connection: 'close' }).end();
        return;
      }
      if (path === '/drop') {
        request.socket.destroy();
        return;
      }
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        method: request.method,
        target,
        rawHeaders: request.rawHeaders,
        bodyBase64: body.toString('base64'),
      }));
      return;
    }
    case '/upload': {
      const body = await readBody(request, 2 * 1024 * 1024);
      if (!body) {
        response.writeHead(413, { Connection: 'close' }).end();
        return;
      }
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        method: request.method,
        target,
        contentType: request.headers['content-type'] ?? null,
        rawHeaders: request.rawHeaders,
        byteLength: body.length,
        bodyBase64: body.toString('base64'),
      }));
      return;
    }
    case '/binary':
      response.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(binaryBody);
      return;
    case '/cookies':
      response.writeHead(200, {
        'Set-Cookie': ['sample=1; Path=/; HttpOnly', 'view=compact; Path=/; SameSite=Lax'],
      }).end();
      return;
    case '/delay/headers':
      sendDelayed(response, () => response.writeHead(200).end('headers delayed'));
      return;
    case '/stream':
      response.writeHead(200, { 'Content-Type': 'text/plain' }).write('first\n');
      sendDelayed(response, () => response.end('second\n'));
      return;
    case '/hold': {
      // Accepts the request, then says nothing for a long while: for cancel and deadline tests.
      const timer = setTimeout(() => response.writeHead(200).end('held'), 10_000);
      response.once('close', () => clearTimeout(timer));
      return;
    }
    case '/big':
      response.writeHead(200, { 'Content-Type': 'text/plain' }).end('x'.repeat(64 * 1024));
      return;
    case '/status/500':
      response.writeHead(500).end('fixture error');
      return;
    default:
      response.writeHead(404).end();
  }
}

/** Starts synthetic HTTP fixtures on an ephemeral loopback port. */
export async function startWorkbenchFixtureServer(): Promise<WorkbenchFixtureServer> {
  const oauth: OAuthState = { valid: new Set(), issued: [] };
  const server = createServer((request, response) => {
    void respond(request, response, oauth).catch(() => response.destroy());
  });
  server.listen({ host: loopback, port: 0 });
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a loopback TCP address');

  let closing: Promise<void> | undefined;
  return {
    origin: `http://${loopback}:${address.port}`,
    revokeTokens: () => oauth.valid.clear(),
    issued: oauth.issued,
    close() {
      closing ??= new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
      return closing;
    },
  };
}

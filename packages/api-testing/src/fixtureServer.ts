import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

const loopback = '127.0.0.1';
const maxRequestBytes = 1024 * 1024;
const redirectCodes = new Set(['301', '302', '303', '307', '308']);
const binaryBody = Buffer.from([0x00, 0xff, 0x80, 0x41]);

export interface WorkbenchFixtureServer {
  origin: string;
  close(): Promise<void>;
}

async function readBody(request: IncomingMessage): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let length = 0;
  // Leave the socket open long enough to send a 413 on oversized requests.
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > maxRequestBytes) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length);
}

function sendDelayed(response: ServerResponse, send: () => void) {
  const timer = setTimeout(send, 100);
  response.once('close', () => clearTimeout(timer));
}

async function respond(request: IncomingMessage, response: ServerResponse): Promise<void> {
  response.setHeader('Cache-Control', 'no-store');
  const target = request.url ?? '/';
  const [path = '/'] = target.split('?', 1);
  const redirectCode = path.slice('/redirect/'.length);
  if (path.startsWith('/redirect/') && redirectCodes.has(redirectCode)) {
    response.writeHead(Number(redirectCode), { Location: '/echo' }).end();
    return;
  }

  switch (path) {
    case '/echo':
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
    case '/status/500':
      response.writeHead(500).end('fixture error');
      return;
    default:
      response.writeHead(404).end();
  }
}

/** Starts synthetic HTTP fixtures on an ephemeral loopback port. */
export async function startWorkbenchFixtureServer(): Promise<WorkbenchFixtureServer> {
  const server = createServer((request, response) => {
    void respond(request, response).catch(() => response.destroy());
  });
  server.listen({ host: loopback, port: 0 });
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a loopback TCP address');

  let closing: Promise<void> | undefined;
  return {
    origin: `http://${loopback}:${address.port}`,
    close() {
      closing ??= new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
      return closing;
    },
  };
}

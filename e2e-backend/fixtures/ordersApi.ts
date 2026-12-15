/** A small orders API that accepts only tokens signed by the provider and not yet expired. */
import { createPublicKey, verify } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

interface Order { id: string; name: string; qty: number; price: number; total: number; owner: string }

export async function startOrdersApi(issuer: string) {
  const orders = new Map<string, Order>();
  /** What arrived, for the test to check. */
  const seen: { method: string; path: string; auth: 'none' | 'valid' | 'expired' | 'invalid' }[] = [];
  let next = 1000;

  async function whoIs(header: string | undefined): Promise<{ state: 'none' | 'valid' | 'expired' | 'invalid'; sub?: string }> {
    if (!header) return { state: 'none' };
    try {
      const [head, payload, signature] = header.replace(/^Bearer /, '').split('.') as [string, string, string];
      const { kid } = JSON.parse(Buffer.from(head, 'base64url').toString()) as { kid: string };
      const { keys } = (await (await fetch(`${issuer}/protocol/openid-connect/certs`)).json()) as { keys: Array<{ kid: string }> };
      const key = createPublicKey({ key: keys.find((k) => k.kid === kid) as never, format: 'jwk' });
      if (!verify('RSA-SHA256', Buffer.from(`${head}.${payload}`), key, Buffer.from(signature, 'base64url'))) return { state: 'invalid' };
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { exp: number; sub?: string; azp?: string };
      return claims.exp * 1000 < Date.now() ? { state: 'expired' } : { state: 'valid', sub: claims.sub ?? claims.azp! };
    } catch {
      return { state: 'invalid' };
    }
  }

  const send = (res: ServerResponse, status: number, body?: unknown) => {
    res.writeHead(status, body === undefined ? {} : { 'Content-Type': 'application/json' });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  const read = async (req: IncomingMessage) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    try {
      return JSON.parse(text) as { name?: unknown; qty?: unknown };
    } catch {
      return {};
    }
  };
  const bad = (b: { name?: unknown; qty?: unknown }) => typeof b.name !== 'string' || !b.name || !Number.isInteger(b.qty) || (b.qty as number) < 1 || (b.qty as number) > 10;
  const shown = ({ owner: _owner, ...order }: Order) => order;

  const server = createServer((req, res) => {
    void (async () => {
      const path = new URL(req.url!, 'http://x').pathname;
      const user = await whoIs(req.headers.authorization);
      seen.push({ method: req.method!, path, auth: user.state });
      if (user.state !== 'valid') return send(res, 401, { error: 'unauthorized' });
      const one = /^\/orders\/([^/]+)$/.exec(path)?.[1];
      if (path === '/orders' && req.method === 'GET') return send(res, 200, [...orders.values()].filter((o) => o.owner === user.sub).map(shown));
      if (path === '/orders' && req.method === 'POST') {
        const body = await read(req);
        if (bad(body)) return send(res, 400, { error: 'invalid order' });
        const order: Order = { id: String(++next), name: body.name as string, qty: body.qty as number, price: 5, total: (body.qty as number) * 5, owner: user.sub! };
        orders.set(order.id, order);
        return send(res, 201, shown(order));
      }
      const order = one ? orders.get(one) : undefined;
      if (!order || order.owner !== user.sub) return send(res, 404, { error: 'not found' });
      if (req.method === 'GET') return send(res, 200, shown(order));
      if (req.method === 'DELETE') return orders.delete(order.id), send(res, 204);
      const body = await read(req);
      if (bad(body)) return send(res, 400, { error: 'invalid order' });
      Object.assign(order, { name: body.name, qty: body.qty, total: (body.qty as number) * 5 });
      return send(res, 200, shown(order));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { url, seen, orders, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

export const ordersSpec = (api: string, issuer: string) => `
openapi: 3.0.3
info: { title: Orders, version: "1" }
servers: [{ url: "${api}" }]
security: [{ login: [] }]
components:
  securitySchemes:
    login:
      type: oauth2
      flows:
        clientCredentials: { tokenUrl: "${issuer}/protocol/openid-connect/token", scopes: {} }
  schemas:
    NewOrder:
      type: object
      required: [name, qty]
      properties:
        name: { type: string }
        qty: { type: integer, minimum: 1, maximum: 10 }
    Order:
      type: object
      required: [id, name, qty, total]
      properties:
        id: { type: string }
        name: { type: string }
        qty: { type: integer }
        price: { type: number }
        total: { type: number }
paths:
  /orders:
    get:
      responses: { "200": { description: ok, content: { application/json: { schema: { type: array, items: { $ref: "#/components/schemas/Order" } } } } } }
    post:
      requestBody: { required: true, content: { application/json: { schema: { $ref: "#/components/schemas/NewOrder" } } } }
      responses: { "201": { description: made, content: { application/json: { schema: { $ref: "#/components/schemas/Order" } } } }, "400": { description: bad } }
  /orders/{orderId}:
    parameters: [{ name: orderId, in: path, required: true, schema: { type: string } }]
    get:
      responses: { "200": { description: ok, content: { application/json: { schema: { $ref: "#/components/schemas/Order" } } } }, "404": { description: none } }
    put:
      requestBody: { required: true, content: { application/json: { schema: { $ref: "#/components/schemas/NewOrder" } } } }
      responses: { "200": { description: ok }, "400": { description: bad } }
    delete:
      responses: { "204": { description: gone } }
`;

// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;
let uploads: string;

beforeEach(async () => {
  t = await teamDb();
  await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = true where workspace_id = $1', [t.ws]);
  uploads = (await call<{ id: string }>(t.asha, 'api_create_folder', t.ws, null, 'Uploads')).id;
}, 30_000);

afterEach(async () => {
  await t?.db.pg.close();
});

interface Opened {
  id: string; name: string; folderId: string; revision: number; headRevision: number;
  content: { format: 1; definition: Record<string, unknown>; variables: { key: string; value: string }[] };
}

async function call<T = unknown>(user: TestUser | null, fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, i) => `$${i + 1}`).join(', ');
  const [row] = await t.db.as<{ out: T }>(user, `select public.${fn}(${params}) as out`, args);
  return row!.out;
}

const content = (body: unknown) => ({
  format: 1,
  definition: {
    method: 'POST', url: 'https://api.test/upload', query: [], headers: [], auth: { type: 'none' }, body,
    settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 } },
  },
  variables: [],
});

const create = (name: string, body: unknown) => call<Opened>(t.asha, 'api_create_request', t.ws, uploads, name, JSON.stringify(content(body)));
const refused = (body: unknown) => expect(create('Bad', body)).rejects.toThrow(/multipart body or a binary body with file metadata only/);

// WB-REQ-02
describe('saved requests: multipart and binary bodies', () => {
  it('saves multipart (text and file metadata) and binary metadata and reads them back unchanged', async () => {
    const multipart = {
      kind: 'multipart',
      parts: [
        { kind: 'text', key: 'caption', value: '{{caption}}', enabled: true, contentType: 'text/plain' },
        { kind: 'text', key: 'note', value: 'draft', enabled: false },
        { kind: 'file', key: 'document', fileRef: 'paper.pdf', enabled: true, contentType: 'application/pdf' },
        { kind: 'file', key: 'image', fileRef: 'avatar.png', enabled: false },
      ],
    };
    const savedMulti = await create('Upload multi', multipart);
    expect(savedMulti.content.definition.body).toEqual(multipart);

    const binary = { kind: 'binary', fileRef: 'bundle.bin', contentType: 'application/octet-stream' };
    const savedBin = await create('Upload bin', binary);
    expect(savedBin.content.definition.body).toEqual(binary);

    const binaryNoType = { kind: 'binary', fileRef: 'bundle.bin' };
    const savedBinNoType = await create('Upload bin default', binaryNoType);
    expect(savedBinNoType.content.definition.body).toEqual(binaryNoType);
  });

  it('refuses file bytes, value fields on file parts, and extra keys', async () => {
    await refused({ kind: 'multipart', parts: [{ kind: 'file', key: 'f', fileRef: 'a.pdf', enabled: true, value: 'secret-bytes' }] });
    await refused({ kind: 'multipart', parts: [{ kind: 'file', key: 'f', fileRef: 'a.pdf', enabled: true, dataBase64: 'YWJj' }] });
    await refused({ kind: 'multipart', parts: [{ kind: 'file', key: 'f', fileRef: 'a.pdf', enabled: true, bytes: '123' }] });
    await refused({ kind: 'multipart', parts: [{ kind: 'text', key: 't', value: 'ok', enabled: true, extra: 1 }] });
    await refused({ kind: 'binary', fileRef: 'a.pdf', dataBase64: 'YWJj' });
    await refused({ kind: 'binary', fileRef: 'a.pdf', value: 'bytes' });
    await refused({ kind: 'binary', fileRef: 'a.pdf', extra: true });
    await refused({ kind: 'multipart', parts: [], extra: 1 });
  });

  it('enforces limits, blank checks, and header-safe content types', async () => {
    await refused({ kind: 'multipart', parts: [{ kind: 'file', key: ' ', fileRef: 'a.pdf', enabled: true }] });
    await refused({ kind: 'multipart', parts: [{ kind: 'file', key: 'doc', fileRef: ' ', enabled: true }] });
    await refused({ kind: 'multipart', parts: [{ kind: 'file', key: 'x'.repeat(257), fileRef: 'a.pdf', enabled: true }] });
    await refused({ kind: 'multipart', parts: [{ kind: 'file', key: 'doc', fileRef: 'x'.repeat(257), enabled: true }] });
    await refused({ kind: 'multipart', parts: [{ kind: 'text', key: 't', value: 'v', enabled: true, contentType: 'text/plain\r\nX-Inject: 1' }] });
    await refused({ kind: 'binary', fileRef: 'a.pdf', contentType: 'application/pdf\nX-Bad: 1' });
    await refused({ kind: 'binary', fileRef: '' });
    await refused({ kind: 'binary', fileRef: 'x'.repeat(257) });
    const tooMany = Array.from({ length: 101 }, (_, i) => ({ kind: 'text', key: `k${i}`, value: 'v', enabled: true }));
    await refused({ kind: 'multipart', parts: tooMany });
  });

  it('still validates none, raw, and urlencoded shapes strictly', async () => {
    await create('None', { kind: 'none' });
    await create('Raw', { kind: 'raw', mime: 'application/json', text: '{}' });
    await create('Form', { kind: 'urlencoded', fields: [{ key: 'a', value: '1', enabled: true }] });
    await refused({ kind: 'none', extra: 1 });
    await refused({ kind: 'raw', mime: 'text/plain\nX: 1', text: 'hi' });
    await refused({ kind: 'urlencoded', fields: [{ key: 'a', value: '1', enabled: true, extra: 1 }] });
    await refused({ kind: 'xml' });
  });
});

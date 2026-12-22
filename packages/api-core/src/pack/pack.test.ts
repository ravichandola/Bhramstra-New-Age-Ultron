// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { savedRequestContentSchema } from '@bhramastra/api-contracts';
import { compileRequest } from '../compile.ts';
import { toCurl } from '../export/toCurl.ts';
import { toPostmanCollection } from '../export/toPostmanCollection.ts';
import { checkPack } from './checkPack.ts';
import { ENV, REQ_A, REQ_B, SUITE, samplePack } from './fixtures.ts';
import { readPack } from './readPack.ts';
import { writePack } from './writePack.ts';

describe('writePack', () => {
  it('uses names from ids, sorted keys and a trailing newline, and is stable', () => {
    const files = writePack(samplePack());
    expect(Object.keys(files).sort()).toEqual([
      `data/${SUITE}.csv`, `environments/${ENV}.json`, `requests/${REQ_A}.json`, `requests/${REQ_B}.json`, 'pack.json', `suites/${SUITE}.json`,
    ].sort());
    const original = samplePack();
    const reversed = { ...original, requests: [...original.requests].reverse() };
    expect(writePack(reversed)).toEqual(files);
    const request = files[`requests/${REQ_B}.json`]!;
    expect(request.endsWith('}\n')).toBe(true);
    expect(request.indexOf('"content"')).toBeLessThan(request.indexOf('"name"'));
    expect(files[`data/${SUITE}.csv`]).toBe('sku,note\nA-1,plain\n"B,2","say ""hi"""\n');
  });
});

describe('readPack', () => {
  it('round-trips and the Postman and cURL exports of the read requests equal those of the originals', () => {
    const input = samplePack();
    const read = readPack(writePack(input));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.pack.suites.get(SUITE)?.data).toEqual(input.suites[0]!.data);
    const exportAll = (reqs: { id: string; name: string; content: unknown }[]) => toPostmanCollection({
      name: 'x', folders: [{ id: 'f', parentId: null, name: 'F' }],
      requests: reqs.map((r) => ({ id: r.id, folderId: 'f', name: r.name, content: savedRequestContentSchema.parse(r.content) })),
    });
    const sortedIn = [...input.requests].sort((a, b) => a.id.localeCompare(b.id));
    const readBack = sortedIn.map((r) => read.pack.requests.get(r.id)!);
    expect(exportAll(readBack)).toEqual(exportAll(sortedIn));
    for (const r of sortedIn) {
      const compile = (content: typeof r.content) => {
        const c = compileRequest({ id: r.id, revision: r.revision, ...content.definition }, { scopes: { environment: { baseUrl: 'https://h.test' }, data: { 'data.sku': 'A-1' } } });
        return c.ok ? toCurl(c.request) : 'compile failed';
      };
      expect(compile(read.pack.requests.get(r.id)!.content)).toBe(compile(r.content));
    }
  });

  it('refuses a newer manifest, a missing file, bad JSON and a step with no request', () => {
    const files = writePack(samplePack());
    expect(readPack({ ...files, 'pack.json': JSON.stringify({ manifestVersion: 2 }) })).toEqual({ ok: false, errors: [expect.stringContaining('newer')] });
    const { [`requests/${REQ_A}.json`]: _gone, ...rest } = files;
    const missing = readPack(rest);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.errors.join()).toContain(`requests/${REQ_A}.json`);
    const bad = readPack({ ...files, [`requests/${REQ_A}.json`]: '{nope' });
    expect(bad.ok).toBe(false);
    expect(readPack({ 'x.json': '' })).toEqual({ ok: false, errors: [expect.stringContaining('pack.json')] });
  });
});

describe('checkPack', () => {
  it('passes a clean pack', () => {
    expect(checkPack(writePack(samplePack()))).toEqual([]);
  });

  it('names the file and key of a bearer token in a header, without printing it', () => {
    const files = writePack(samplePack());
    const token = 'abcdef1234567890SECRETVALUE';
    const doc = JSON.parse(files[`requests/${REQ_A}.json`]!);
    doc.content.definition.headers.push({ key: 'Authorization', value: `Bearer ${token}`, enabled: true });
    files[`requests/${REQ_A}.json`] = JSON.stringify(doc);
    const findings = checkPack(files);
    expect(findings).toEqual([expect.objectContaining({ file: `requests/${REQ_A}.json`, key: 'Authorization' })]);
    expect(JSON.stringify(findings)).not.toContain(token);
  });

  it('flags a credential-named variable, a credential literal anywhere and a credential data column', () => {
    const files = writePack(samplePack());
    const env = JSON.parse(files[`environments/${ENV}.json`]!);
    env.values.push({ key: 'api_token', value: 'plainvalue123', enabled: true });
    files[`environments/${ENV}.json`] = JSON.stringify(env);
    files[`data/${SUITE}.csv`] = 'sku,password\nA,hunter2\n';
    files[`requests/${REQ_A}.json`] = files[`requests/${REQ_A}.json`]!.replace('/orders', '/orders?x=eyJhbGciOi.eyJzdWIiOiIx.abcdef');
    const found = checkPack(files).map((f) => `${f.file}|${f.key}`);
    expect(found).toContain(`environments/${ENV}.json|api_token`);
    expect(found).toContain(`data/${SUITE}.csv|password`);
    expect(found.some((f) => f.startsWith(`requests/${REQ_A}.json`))).toBe(true);
  });

  it('accepts references and secret names', () => {
    const files = writePack(samplePack());
    const doc = JSON.parse(files[`requests/${REQ_A}.json`]!);
    doc.content.definition.headers.push({ key: 'Authorization', value: 'Bearer {{token}}', enabled: true });
    files[`requests/${REQ_A}.json`] = JSON.stringify(doc);
    expect(checkPack(files)).toEqual([]);
  });
});

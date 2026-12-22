// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { EMPTY_DRAFT, type Draft } from './draftRequest';
import {
  buildCurlCommand,
  formatBytesCompact,
  methodBadgeClass,
  methodTextClass,
  prettyJson,
  resolveInlineUrl,
  shellQuote,
  stripLeadingMethodPrefix,
  tokenizeJsonLines,
} from './workbenchFormat';

const draft = (over: Partial<Draft> = {}): Draft => ({ ...EMPTY_DRAFT, ...over });

describe('workbench formatting helpers', () => {
  it('maps HTTP methods to token-backed text and badge classes', () => {
    expect(methodTextClass('get')).toBe('text-wb-method-get');
    expect(methodTextClass('POST')).toBe('text-wb-method-post');
    expect(methodTextClass('PUT')).toBe('text-wb-method-put');
    expect(methodTextClass('PATCH')).toBe('text-wb-method-patch');
    expect(methodTextClass('DELETE')).toBe('text-wb-method-delete');
    expect(methodTextClass('HEAD')).toBe('text-wb-muted');
    expect(methodBadgeClass('DELETE')).toContain('bg-wb-method-delete');
    expect(methodBadgeClass('CUSTOM')).toContain('bg-wb-elevated');
  });

  it('shell-quotes values safely and strips CR/LF from headers in cURL', () => {
    expect(shellQuote("it's $(id)")).toBe("'it'\\''s $(id)'");
    const curl = buildCurlCommand(draft({
      method: 'POST',
      url: 'https://api.example.test/items?q=1',
      headers: [{ id: 1, key: 'X-Note', value: "a'b\r\nInjected: yes", enabled: true }],
      bodyKind: 'raw',
      mime: 'application/json',
      text: '{"ok":true}',
    }));
    expect(curl).toContain("curl -X POST 'https://api.example.test/items?q=1'");
    expect(curl).toContain("-H 'X-Note: a'\\''b Injected: yes'");
    expect(curl).toContain("-d '{\"ok\":true}'");
    expect(curl).not.toContain('\r');
  });

  it('builds a best-effort cURL preview even when variables are incomplete', () => {
    const curl = buildCurlCommand(draft({
      method: 'GET',
      url: 'https://{{host}}/users',
      query: [{ id: 1, key: 'limit', value: '5', enabled: true }],
      variables: [{ id: 2, key: 'host', value: 'api.test', enabled: true }],
    }));
    expect(curl).toBe("curl -X GET 'https://api.test/users?limit=5'");
  });

  it('resolves inline URLs with variables and enabled query rows only', () => {
    const resolved = resolveInlineUrl(draft({
      url: '{{base}}/orders',
      variables: [{ id: 1, key: 'base', value: 'https://api.test', enabled: true }],
      query: [
        { id: 2, key: 'status', value: 'open', enabled: true },
        { id: 3, key: 'ignored', value: '1', enabled: false },
      ],
    }));
    expect(resolved).toBe('https://api.test/orders?status=open');
    expect(resolveInlineUrl(draft({ url: '' }))).toBe('');
  });

  it('prettifies valid JSON and rejects malformed JSON', () => {
    expect(prettyJson('{"a":1,"b":[2,3]}')).toEqual({ ok: true, text: '{\n  "a": 1,\n  "b": [\n    2,\n    3\n  ]\n}' });
    expect(prettyJson('{bad')).toEqual({ ok: false, error: 'Enter valid JSON before prettifying.' });
  });

  it('tokenizes JSON lines accurately and preserves text verbatim for XSS safety', () => {
    const input = '{\n  "name": "<img src=x>",\n  "count": 42,\n  "ok": true,\n  "next": null\n}';
    const lines = tokenizeJsonLines(input);
    expect(lines.map((line) => line.map((t) => t.text).join('')).join('\n')).toBe(input);
    const flat = lines.flat();
    expect(flat).toContainEqual({ kind: 'key', text: '"name":' });
    expect(flat).toContainEqual({ kind: 'string', text: '"<img src=x>"' });
    expect(flat).toContainEqual({ kind: 'number', text: '42' });
    expect(flat).toContainEqual({ kind: 'boolean', text: 'true' });
    expect(flat).toContainEqual({ kind: 'null', text: 'null' });
  });

  it('formats byte lengths compactly', () => {
    expect(formatBytesCompact(42)).toBe('42 B');
    expect(formatBytesCompact(1536)).toBe('1.50 KB');
    expect(formatBytesCompact(12 * 1024 * 1024)).toBe('12.0 MB');
  });

  it('copies a cURL command that uses shell env placeholders for secrets and never leaks values', () => {
    const base = { url: 'https://api.test/items' };
    const bearer = buildCurlCommand(draft({ ...base, auth: { type: 'bearer', secret: 'token' } }));
    expect(bearer).toContain('# Set environment variables before running: $TOKEN');
    expect(bearer).toContain('-H "Authorization: Bearer $TOKEN"');
    const basic = buildCurlCommand(draft({ ...base, auth: { type: 'basic', username: 'ravi', secret: 'password' } }));
    expect(basic).toContain('-u "ravi:$PASSWORD"');
    const header = buildCurlCommand(draft({ ...base, auth: { type: 'api_key', location: 'header', name: 'X-Api-Key', secret: 'k' } }));
    expect(header).toContain('-H "X-Api-Key: $K"');
    const query = buildCurlCommand(draft({ ...base, auth: { type: 'api_key', location: 'query', name: 'key', secret: 'k' } }));
    expect(query).toContain('items?key=$K');
    const ps = buildCurlCommand(draft({ ...base, auth: { type: 'bearer', secret: 'token' } }), {}, 'powershell');
    expect(ps).toContain('-H "Authorization: Bearer $env:TOKEN"');
    const cmd = buildCurlCommand(draft({ ...base, auth: { type: 'bearer', secret: 'token' } }), {}, 'cmd');
    expect(cmd).toContain('-H "Authorization: Bearer %TOKEN%"');
  });

  it('adds the Content-Type of a body, and uses -I for HEAD', () => {
    const post = buildCurlCommand(draft({ url: 'https://api.test/a', method: 'POST', bodyKind: 'raw', mime: 'application/json', text: '{"a":1}' }));
    expect(post).toContain("-H 'Content-Type: application/json'");
    expect(post).toContain(`-d '{"a":1}'`);
    expect(buildCurlCommand(draft({ url: 'https://api.test/a', method: 'HEAD' }))).toMatch(/^curl -I 'https:\/\/api\.test\/a'/);
  });

  it('uses --form-string for multipart text, trims names before redaction, and drops Content-Type header', () => {
    const curl = buildCurlCommand(draft({
      url: 'https://api.test/upload',
      method: 'POST',
      headers: [{ id: 1, key: 'Content-Type', value: 'multipart/form-data', enabled: true }],
      bodyKind: 'multipart',
      multipartParts: [
        { id: 2, kind: 'text', key: ' api_key ', value: 'leaked-curl-secret', fileRef: '', contentType: '', enabled: true },
        { id: 3, kind: 'text', key: 'note', value: '@/etc/passwd', fileRef: '', contentType: '', enabled: true },
        { id: 4, kind: 'file', key: 'doc', value: '', fileRef: 'report.pdf', contentType: 'application/pdf', enabled: true },
      ],
    }));
    expect(curl).not.toContain('leaked-curl-secret');
    expect(curl).not.toContain('Content-Type:');
    expect(curl).toContain('--form-string " api_key =$API_KEY"');
    expect(curl).toContain("--form-string 'note=@/etc/passwd'");
    expect(curl).toContain("-F 'doc=@report.pdf;type=application/pdf'");
  });

  it('strips redundant leading method prefixes only when they match the request method and path', () => {
    expect(stripLeadingMethodPrefix('DELETE /pet/{petId}', 'DELETE')).toBe('/pet/{petId}');
    expect(stripLeadingMethodPrefix('POST /pet', 'post')).toBe('/pet');
    expect(stripLeadingMethodPrefix('GET /users', 'POST')).toBe('GET /users');
    expect(stripLeadingMethodPrefix('Testing', 'GET')).toBe('Testing');
  });
});


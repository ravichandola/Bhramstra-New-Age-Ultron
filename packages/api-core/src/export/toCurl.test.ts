// @vitest-environment node
import type { CompiledRequest } from '@bhramastra/api-contracts';
import { describe, expect, it } from 'vitest';
import { secretEnvName, shellQuoteFor, toCurl, type CurlShell } from './toCurl.ts';

const baseSettings: CompiledRequest['settings'] = {
  followRedirects: false,
  maxRedirects: 0,
  timeouts: { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 },
};

const req = (over: Partial<CompiledRequest> = {}): CompiledRequest => ({
  method: 'GET',
  url: 'https://api.example.test/items',
  headers: [],
  auth: { type: 'none' },
  settings: baseSettings,
  ...over,
});

describe('toCurl (WB-REQ-06)', () => {
  it('normalizes secret names into shell env var names', () => {
    expect(secretEnvName('token')).toBe('TOKEN');
    expect(secretEnvName('api_key')).toBe('API_KEY');
    expect(secretEnvName('1st-key')).toBe('SECRET_1ST_KEY');
  });

  it.each<[CurlShell, string, string]>([
    ['posix', '$TOKEN', '# Set environment variables before running: $TOKEN'],
    ['powershell', '$env:TOKEN', '# Set environment variables before running: $env:TOKEN'],
    ['cmd', '%TOKEN%', 'REM Set environment variables before running: %TOKEN%'],
  ])('emits Bearer secret as env placeholder for %s with leading comment', (shell, placeholder, comment) => {
    const out = toCurl(req({ auth: { type: 'bearer', values: { token: { secret: 'token' } } } }), { shell });
    expect(out.startsWith(`${comment}\n`)).toBe(true);
    expect(out).toContain(`Authorization: Bearer ${placeholder}`);
    expect(out).not.toContain('canary');
  });

  it('handles every auth type without leaking values', () => {
    const canary = 'super-secret-canary-999';
    const bearer = toCurl(req({ auth: { type: 'bearer', values: { token: { secret: 'token' } } } }));
    expect(bearer).toContain('-H "Authorization: Bearer $TOKEN"');

    const basic = toCurl(req({ auth: { type: 'basic', values: { username: 'alice', password: { secret: 'api_pwd' } } } }));
    expect(basic).toContain('-u "alice:$API_PWD"');

    const apiKeyHeader = toCurl(req({ auth: { type: 'api_key', values: { location: 'header', name: 'X-Api-Key', value: { secret: 'api_key' } } } }));
    expect(apiKeyHeader).toContain('-H "X-Api-Key: $API_KEY"');

    const apiKeyQuery = toCurl(req({ auth: { type: 'api_key', values: { location: 'query', name: 'api key', value: { secret: 'query_key' } } } }));
    expect(apiKeyQuery).toContain('?api%20key=$QUERY_KEY');

    const oauth2 = toCurl(req({
      auth: {
        type: 'oauth2',
        values: {
          grant: 'client_credentials',
          tokenUrl: 'https://auth.example.test/token',
          authUrl: '',
          clientId: 'cid',
          scopes: 'read',
          audience: '',
          clientAuth: 'basic',
          clientSecret: { secret: 'client_secret' },
        },
      },
    }));
    expect(oauth2).toContain('-H "Authorization: Bearer $ACCESS_TOKEN"');
    expect(oauth2).not.toContain('client_secret');

    const rawAuthHeader = toCurl(req({ headers: [['Authorization', `Bearer ${canary}`]] }));
    expect(rawAuthHeader).not.toContain(canary);
    expect(rawAuthHeader).toContain('-H "Authorization: Bearer $AUTHORIZATION"');
  });

  it('handles every body kind, repeated headers, and HEAD -I', () => {
    expect(toCurl(req({ method: 'HEAD' }))).toMatch(/^curl -I 'https:\/\/api\.example\.test\/items'/);

    const repeated = toCurl(req({
      method: 'POST',
      headers: [['X-Tag', 'first'], ['x-tag', 'second']],
      body: { kind: 'raw', mime: 'application/json', text: '{"ok":true}' },
    }));
    expect(repeated).toContain("-H 'X-Tag: first'");
    expect(repeated).toContain("-H 'x-tag: second'");
    expect(repeated).toContain("-H 'Content-Type: application/json'");
    expect(repeated).toContain(`-d '{"ok":true}'`);

    const form = toCurl(req({
      method: 'POST',
      body: { kind: 'urlencoded', text: 'a=1&b=two' },
    }));
    expect(form).toContain("-H 'Content-Type: application/x-www-form-urlencoded'");
    expect(form).toContain("--data-raw 'a=1&b=two'");

    const multipart = toCurl(req({
      method: 'POST',
      headers: [['Content-Type', 'multipart/form-data']],
      body: {
        kind: 'multipart',
        parts: [
          { kind: 'text', key: 'note', value: '@/etc/passwd' },
          { kind: 'text', key: 'api_key', value: 'literal-secret' },
          { kind: 'file', key: 'doc', fileRef: 'report.pdf', contentType: 'application/pdf' },
        ],
      },
    }));
    expect(multipart).not.toContain('Content-Type:');
    expect(multipart).not.toContain('literal-secret');
    expect(multipart).toContain("--form-string 'note=@/etc/passwd'");
    expect(multipart).toContain('--form-string "api_key=$API_KEY"');
    expect(multipart).toContain("-F 'doc=@report.pdf;type=application/pdf'");

    const binary = toCurl(req({
      method: 'PUT',
      body: { kind: 'binary', fileRef: 'bundle.bin', contentType: 'application/octet-stream' },
    }));
    expect(binary).toContain("-H 'Content-Type: application/octet-stream'");
    expect(binary).toContain("--data-binary '@bundle.bin'");
  });

  it('safely quotes hostile values across posix, powershell, and cmd', () => {
    const hostile = "it's \"quoted\" $(id) `whoami` %PATH%\nline2 日本語 \\";
    expect(shellQuoteFor(hostile, 'posix')).toBe(`'it'\\''s "quoted" $(id) \`whoami\` %PATH%\nline2 日本語 \\'`);
    expect(shellQuoteFor(hostile, 'powershell')).toBe(`'it''s "quoted" $(id) \`whoami\` %PATH%\nline2 日本語 \\'`);
    expect(shellQuoteFor(hostile, 'cmd')).toBe('"it\'s \\"quoted\\" $(id) `whoami` %%PATH%% line2 日本語 \\\\"');

    const curlHeader = toCurl(req({ headers: [['X-Note', "a\r\nInjected: 1"]] }), { shell: 'posix' });
    expect(curlHeader).toContain("-H 'X-Note: a Injected: 1'");
    expect(curlHeader).not.toContain('\r');
  });
});

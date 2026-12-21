import { describe, expect, it } from 'vitest';
import { parseCurlImport, tokenizeCurl } from './curl';

describe('tokenizeCurl', () => {
  it('handles quotes, escapes, and line continuations', () => {
    expect(tokenizeCurl(`curl -X POST \\\n  'https://api.test/a b' -d "{\\"k\\":\\"v\\"}"`)).toEqual([
      'curl', '-X', 'POST', 'https://api.test/a b', '-d', '{"k":"v"}',
    ]);
    expect(tokenizeCurl(`curl "unclosed`)).toEqual({ error: 'Unclosed double quote in cURL command.' });
  });
});

describe('parseCurlImport', () => {
  it('converts Authorization Bearer, credential headers, query values, and JSON body safely', () => {
    const cmd = `curl -X POST 'https://api.test/orders?page=1&api_key=secret-q' \\
      -H 'Authorization: Bearer eyJsecretToken' \\
      -H 'X-Api-Key: secret-h' \\
      -H 'X-Custom: ok' \\
      -H 'Content-Type: application/json' \\
      -d '{"item":"book","password":"secret-body-pw"}'`;

    const result = parseCurlImport(cmd);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const item = result.plan.items[0]!;
    expect(item.method).toBe('POST');
    expect(item.url).toBe('https://api.test/orders');
    expect(item.content.definition.auth).toEqual({ type: 'bearer', values: { token: { secret: 'token' } } });
    expect(item.content.definition.query).toEqual([
      { key: 'page', value: '1', enabled: true },
      { key: 'api_key', value: '', enabled: true },
    ]);
    expect(item.content.definition.headers).toEqual([
      { key: 'X-Api-Key', value: '', enabled: true },
      { key: 'X-Custom', value: 'ok', enabled: true },
    ]);
    expect(item.content.definition.body.kind).toBe('raw');
    if (item.content.definition.body.kind === 'raw') {
      expect(JSON.parse(item.content.definition.body.text)).toEqual({ item: 'book', password: '' });
    }
    const serialized = JSON.stringify(result.plan);
    expect(serialized).not.toContain('eyJsecretToken');
    expect(serialized).not.toContain('secret-q');
    expect(serialized).not.toContain('secret-h');
    expect(serialized).not.toContain('secret-body-pw');
  });

  it('converts -u to Basic auth without keeping the password and strips URL userinfo', () => {
    const result = parseCurlImport(`curl -u alice:s3cr3t https://bob:pw2@api.test/me`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const item = result.plan.items[0]!;
    expect(item.url).toBe('https://api.test/me');
    expect(item.content.definition.auth).toEqual({ type: 'basic', values: { username: 'alice', password: { secret: 'password' } } });
    const serialized = JSON.stringify(result.plan);
    expect(serialized).not.toContain('s3cr3t');
    expect(serialized).not.toContain('pw2');
  });

  it('moves -d into query params with -G, marks -F as manual, and warns on cookies and redirects', () => {
    const getRes = parseCurlImport(`curl -G https://api.test/search -d 'q=shoes' -d 'token=abc'`);
    expect(getRes.ok).toBe(true);
    if (getRes.ok) {
      const item = getRes.plan.items[0]!;
      expect(item.method).toBe('GET');
      expect(item.content.definition.query).toEqual([
        { key: 'q', value: 'shoes', enabled: true },
        { key: 'token', value: '', enabled: true },
      ]);
      expect(item.content.definition.body).toEqual({ kind: 'none' });
    }

    const multiRes = parseCurlImport(`curl -L -b 'sid=1' -F 'file=@a.png' https://api.test/upload`);
    expect(multiRes.ok).toBe(true);
    if (multiRes.ok) {
      const item = multiRes.plan.items[0]!;
      expect(item.status).toBe('manual');
      expect(item.warnings.some((w) => w.includes('Cookies'))).toBe(true);
      expect(item.warnings.some((w) => w.includes('Redirects'))).toBe(true);
    }
  });

  it('parses --flag=value, attached short flags, combined flags, and never leaks secret values into warnings', () => {
    const res = parseCurlImport(
      `curl -sSL -XPOST --header="Authorization: Bearer eyJleak1" --proxy-user admin:proxyleak --token=rawleak -d@secret.json --unknown-secret=superleak https://api.test/run`,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const item = res.plan.items[0]!;
    expect(item.method).toBe('POST');
    expect(item.content.definition.auth).toEqual({ type: 'bearer', values: { token: { secret: 'token' } } });
    expect(item.status).toBe('manual');
    const serialized = JSON.stringify(res.plan);
    expect(serialized).not.toContain('eyJleak1');
    expect(serialized).not.toContain('proxyleak');
    expect(serialized).not.toContain('rawleak');
    expect(serialized).not.toContain('superleak');
    expect(serialized).not.toContain('secret.json');
  });

  it('handles mixed -d and --data-urlencode redaction, malformed JSON clearing, and -u + Authorization conflict', () => {
    const mixed = parseCurlImport(`curl -X POST https://api.test/login -d 'a=1&password=pwleak' --data-urlencode 'note=hi'`);
    expect(mixed.ok).toBe(true);
    if (mixed.ok && mixed.plan.items[0]!.content.definition.body.kind === 'raw') {
      expect(mixed.plan.items[0]!.content.definition.body.text).not.toContain('pwleak');
    }

    const badJson = parseCurlImport(`curl -X POST https://api.test/login -H 'Content-Type: application/json' -d '{"password":"badjsonleak'`);
    expect(badJson.ok).toBe(true);
    if (badJson.ok && badJson.plan.items[0]!.content.definition.body.kind === 'raw') {
      expect(badJson.plan.items[0]!.content.definition.body.text).toBe('');
    }

    const conflict = parseCurlImport(`curl -u alice:pw -H 'Authorization: Custom rawval' https://api.test/me`);
    expect(conflict.ok).toBe(true);
    if (conflict.ok) {
      expect(conflict.plan.items[0]!.content.definition.headers).toEqual([]);
      expect(JSON.stringify(conflict.plan)).not.toContain('rawval');
    }

    const templateAuth = parseCurlImport(`curl -H 'Authorization: Bearer {{apiToken}}' https://api.test/me`);
    expect(templateAuth.ok).toBe(true);
    if (templateAuth.ok) {
      expect(templateAuth.plan.items[0]!.content.definition.headers).toEqual([{ key: 'Authorization', value: 'Bearer {{apiToken}}', enabled: true }]);
      expect(templateAuth.plan.items[0]!.content.definition.auth).toEqual({ type: 'none' });
    }
  });

  it('rejects empty commands and missing URLs', () => {
    expect(parseCurlImport('').ok).toBe(false);
    expect(parseCurlImport('curl -H "Accept: application/json"').ok).toBe(false);
    expect(parseCurlImport('curl ftp://api.test/file').ok).toBe(false);
  });
});

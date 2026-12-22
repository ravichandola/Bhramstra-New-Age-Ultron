import { describe, expect, it } from 'vitest';
import { contentToDraft, draftToContent, isDirty, nextRowId, sameContent } from './draftContent';
import { EMPTY_DRAFT, type Draft } from './draftRequest';

const row = (id: number, key: string, value = '', enabled = true) => ({ id, key, value, enabled });
const draft = (over: Partial<Draft> = {}): Draft => ({ ...EMPTY_DRAFT, url: 'https://api.test/items', ...over });
const content = (d: Draft) => {
  const result = draftToContent(d);
  if ('error' in result) throw new Error(result.error);
  return result.content;
};
const error = (d: Draft) => {
  const result = draftToContent(d);
  return 'error' in result ? result.error : null;
};

describe('draftToContent', () => {
  it('turns a draft into format 1 content with no auth', () => {
    const saved = content(draft({
      method: 'POST', query: [row(0, 'a', '1')], headers: [row(1, 'Accept', 'application/json')],
      bodyKind: 'raw', mime: 'application/json', text: '{}', variables: [row(2, 'host', 'api.test')],
    }));
    expect(saved).toMatchObject({
      format: 1,
      definition: {
        method: 'POST', url: 'https://api.test/items', auth: { type: 'none' }, source: { kind: 'manual' },
        query: [{ key: 'a', value: '1', enabled: true }], headers: [{ key: 'Accept', value: 'application/json', enabled: true }],
        body: { kind: 'raw', mime: 'application/json', text: '{}' },
      },
      variables: [{ key: 'host', value: 'api.test' }],
    });
    expect(saved.definition).not.toHaveProperty('id');
    expect(saved.definition).not.toHaveProperty('revision');
  });

  it('drops blank rows, keeps disabled ones, and keeps the body only for its kind', () => {
    const saved = content(draft({
      query: [row(0, ''), row(1, '  '), row(2, 'a', '1', false)], headers: [row(3, '')], variables: [row(4, ' ', 'x')],
      bodyKind: 'none', text: 'left over',
    }));
    expect(saved.definition.query).toEqual([{ key: 'a', value: '1', enabled: false }]);
    expect(saved.definition.headers).toEqual([]);
    expect(saved.variables).toEqual([]);
    expect(saved.definition.body).toEqual({ kind: 'none' });
  });

  it('needs a URL, and a body only where a body is allowed', () => {
    expect(error(draft({ url: '  ' }))).toBe('Enter a request URL.');
    expect(error(draft({ bodyKind: 'raw', text: 'x' }))).toBe('Choose No body for GET and HEAD requests.');
    expect(error(draft({ method: 'POST', bodyKind: 'raw', mime: ' ' }))).toBe('Enter a valid content type for the request body.');
  });

  it('allows a draft that would not compile yet, such as a variable without a value', () => {
    expect(content(draft({ url: 'https://{{host}}/items' })).definition.url).toBe('https://{{host}}/items');
  });

  it('checks variable names', () => {
    expect(error(draft({ variables: [row(0, 'a'), row(1, 'a')] }))).toMatch(/unique name/);
    expect(error(draft({ variables: [row(0, '$random')] }))).toMatch(/unique name/);
  });

  describe('credentials', () => {
    it('refuses a literal value in a credential-named header, query row or URL query', () => {
      expect(error(draft({ headers: [row(0, 'Authorization', 'Bearer abc123')] }))).toMatch(/Use Authentication and a secret for Authorization/);
      expect(error(draft({ headers: [row(0, 'X-Api-Key', 'abc', false)] }))).toMatch(/X-Api-Key/);
      expect(error(draft({ query: [row(0, 'access_token', 'abc')] }))).toMatch(/access_token/);
      expect(error(draft({ url: 'https://api.test/items?token=abc&a=1#x' }))).toMatch(/token/);
    });

    it('accepts a variable reference, with or without a scheme word, and empty values', () => {
      expect(error(draft({ headers: [row(0, 'Authorization', 'Bearer {{token}}')] }))).toBeNull();
      expect(error(draft({ headers: [row(0, 'X-Api-Key', '{{key}}')] }))).toBeNull();
      expect(error(draft({ headers: [row(0, 'Authorization', '')] }))).toBeNull();
      expect(error(draft({ url: 'https://api.test/items?token={{token}}' }))).toBeNull();
    });

    it('refuses a reference mixed with literal text', () => {
      expect(error(draft({ headers: [row(0, 'Authorization', 'Bearer {{token}}abc')] }))).not.toBeNull();
      expect(error(draft({ headers: [row(0, 'Authorization', 'abc {{token}}')] }))).toBeNull();
    });

    it('saves a credential-named variable without its value, and others as typed', () => {
      const saved = content(draft({ variables: [row(0, 'token', 'secret-value'), row(1, 'apiKey', 'k'), row(2, 'host', 'api.test')] }));
      expect(saved.variables).toEqual([
        { key: 'token', value: '' }, { key: 'apiKey', value: '' }, { key: 'host', value: 'api.test' },
      ]);
      expect(JSON.stringify(saved)).not.toContain('secret-value');
    });
  });

  it('refuses invalid headers and content over the size limit with plain messages', () => {
    expect(error(draft({ headers: [row(0, 'X-Test', 'a\nb')] }))).toMatch(/cannot be saved/);
    expect(error(draft({ method: 'POST', bodyKind: 'raw', mime: 'text/plain', text: 'x'.repeat(300 * 1024) }))).toMatch(/too large/);
  });
});

describe('Basic user name', () => {
  const basic = (username: string, variables: Draft['variables'] = []) =>
    draft({ auth: { type: 'basic', username, secret: 'password' }, variables });

  it('refuses a user name that looks like a key, and says to use a variable', () => {
    expect(error(basic('sk_live_abcdef123456'))).toMatch(/looks like a key/);
    expect(error(basic('a'.repeat(40)))).toMatch(/looks like a key/);
  });

  it('keeps an ordinary user name and a variable reference', () => {
    expect(content(basic('ravi@example.com')).definition.auth).toMatchObject({ type: 'basic', values: { username: 'ravi@example.com' } });
    expect(content(basic('{{user}}')).definition.auth).toMatchObject({ values: { username: '{{user}}' } });
  });

  it('saves a variable used as the user name without its value', () => {
    const saved = content(basic('{{user}}', [row(1, 'user', 'sk_live_abcdef123456')]));
    expect(saved.variables).toEqual([{ key: 'user', value: '' }]);
  });
});

describe('contentToDraft', () => {
  it('round trips a draft and gives every row its own id', () => {
    const original = draft({
      method: 'POST', query: [row(0, 'a', '1')], headers: [row(1, 'Accept', 'x', false)],
      variables: [row(2, 'host', 'api.test')], bodyKind: 'raw', mime: 'text/plain', text: 'hi',
    });
    const reopened = contentToDraft(content(original));
    expect(reopened).toMatchObject({ ...original, query: [{ key: 'a' }], headers: [{ key: 'Accept', enabled: false }] });
    const ids = [...reopened.query, ...reopened.headers, ...reopened.variables].map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(isDirty(reopened, content(original))).toBe(false);
  });

  it('shows a form body as raw text with its content type', () => {
    const saved = content(draft());
    const form = { ...saved, definition: { ...saved.definition, method: 'POST', body: {
      kind: 'urlencoded' as const, fields: [{ key: 'a', value: 'b c', enabled: true }, { key: 'x', value: 'y', enabled: false }],
    } } };
    expect(contentToDraft(form)).toMatchObject({ bodyKind: 'raw', mime: 'application/x-www-form-urlencoded', text: 'a=b+c' });
  });
});

describe('nextRowId', () => {
  it('is one more than the largest id in use', () => {
    expect(nextRowId(EMPTY_DRAFT)).toBe(0);
    expect(nextRowId(draft({ query: [row(4, 'a')], headers: [row(9, 'b')], variables: [row(2, 'c')] }))).toBe(10);
  });

  it('does not collide after opening a request', () => {
    const opened = contentToDraft(content(draft({ query: [row(7, 'a')], headers: [row(8, 'b')] })));
    expect([...opened.query, ...opened.headers].map((r) => r.id)).not.toContain(nextRowId(opened));
  });
});

describe('isDirty', () => {
  const saved = content(draft({ query: [row(0, 'a', '1')] }));

  it('is false for the draft that was opened, and for blank rows and row ids', () => {
    expect(isDirty(draft({ query: [row(5, 'a', '1')] }), saved)).toBe(false);
    expect(isDirty(draft({ query: [row(5, 'a', '1'), row(6, '')] }), saved)).toBe(false);
  });

  it('is true after any change', () => {
    expect(isDirty(draft({ query: [row(0, 'a', '2')] }), saved)).toBe(true);
    expect(isDirty(draft({ query: [row(0, 'a', '1')], method: 'DELETE' }), saved)).toBe(true);
    expect(isDirty(draft({ query: [row(0, 'a', '1', false)] }), saved)).toBe(true);
  });

  it('is true when the draft cannot be saved as it is', () => {
    expect(isDirty(draft({ query: [row(0, 'a', '1')], headers: [row(1, 'Authorization', 'Bearer abc')] }), saved)).toBe(true);
    expect(isDirty(draft({ url: '' }), saved)).toBe(true);
  });

  it('is not changed by typing a credential-named variable value, which is not saved', () => {
    const base = content(draft({ variables: [row(0, 'token', 'x')] }));
    expect(isDirty(draft({ variables: [row(0, 'token', 'a different secret')] }), base)).toBe(false);
  });

  it('with nothing saved, compares with an empty draft', () => {
    expect(isDirty(EMPTY_DRAFT, null)).toBe(false);
    expect(isDirty({ ...EMPTY_DRAFT, query: [row(0, '', '')] }, null)).toBe(false);
    expect(isDirty({ ...EMPTY_DRAFT, url: 'https://a.test' }, null)).toBe(true);
  });
});

describe('sameContent', () => {
  it('ignores key order', () => {
    const a = content(draft());
    const reordered = JSON.parse(JSON.stringify({ variables: a.variables, definition: a.definition, format: a.format }));
    expect(sameContent(a, reordered)).toBe(true);
    expect(sameContent(a, { ...a, variables: [{ key: 'x', value: '' }] })).toBe(false);
  });
});

describe('draftToContent: secrets that must not reach a revision', () => {
  it('refuses a user name and password in the address', () => {
    expect(error(draft({ url: 'https://admin:hunter2@api.test/' }))).toMatch(/Remove the user name and password/);
    expect(error(draft({ url: 'https://api.test/path?email=a@b.c' }))).toBeNull();
  });

  it('empties a variable that a credential header points at, whatever its name', () => {
    const saved = content(draft({
      headers: [row(0, 'Authorization', 'Bearer {{t}}')],
      variables: [row(1, 't', 'eyJreal'), row(2, 'host', 'api.test')],
    }));
    expect(saved.variables).toEqual([{ key: 't', value: '' }, { key: 'host', value: 'api.test' }]);
  });

  it('empties a variable that a credential query value points at', () => {
    const saved = content(draft({ query: [row(0, 'api_key', '{{k}}')], variables: [row(1, 'k', 'abc')] }));
    expect(saved.variables).toEqual([{ key: 'k', value: '' }]);
  });
});

describe('authentication', () => {
  const bearer = { type: 'bearer', secret: 'token' } as const;

  it('saves each type as a reference to a secret, and opens it back the same', () => {
    for (const auth of [
      bearer,
      { type: 'api_key', location: 'header', name: 'X-Api-Key', secret: 'api_key' },
      { type: 'api_key', location: 'query', name: 'key', secret: 'api_key' },
      { type: 'basic', username: '{{user}}', secret: 'password' },
    ] as const) {
      const saved = content(draft({ auth }));
      expect(JSON.stringify(saved.definition.auth)).not.toMatch(/"value":"[^"]*"\}?\}?$/);
      expect(contentToDraft(saved).auth).toEqual(auth);
    }
    expect(content(draft({ auth: bearer })).definition.auth).toEqual({ type: 'bearer', values: { token: { secret: 'token' } } });
    expect(contentToDraft(content(draft())).auth).toEqual({ type: 'none' });

    const profiled = content(draft({ auth: { type: 'profile', name: 'admin' } }));
    expect(profiled.definition.auth).toEqual({ type: 'profile', values: { name: 'admin' } });
    expect(contentToDraft(profiled).auth).toEqual({ type: 'profile', name: 'admin' });
    expect(error(draft({ auth: { type: 'profile', name: 'eyJhbGciOiJIUzI1NiJ9' } }))).toMatch(/auth profile name/i);
  });

  it('refuses a secret name that is not a name, such as a pasted token', () => {
    for (const secret of ['', 'Token', 'eyJhbGciOiJIUzI1NiJ9.e30', 'api-key', '1abc', 'x'.repeat(41)]) {
      expect(error(draft({ auth: { type: 'bearer', secret } }))).toMatch(/Name the secret with lower-case letters/);
    }
  });

  it('needs an API key name, and keeps the user name within its limit', () => {
    expect(error(draft({ auth: { type: 'api_key', location: 'header', name: '  ', secret: 'k' } }))).toMatch(/Enter the name of the API key/);
    expect(error(draft({ auth: { type: 'basic', username: 'u '.repeat(129), secret: 'p' } }))).toMatch(/up to 256 characters/);
    expect(error(draft({ auth: { type: 'basic', username: 'u '.repeat(128), secret: 'p' } }))).toBeNull();
  });

  it('refuses an Authorization header next to Bearer or Basic, and a duplicate API key header or parameter', () => {
    expect(error(draft({ auth: bearer, headers: [row(0, 'authorization', 'Bearer x')] }))).toMatch(/Remove the Authorization header/);
    expect(error(draft({ auth: { type: 'basic', username: 'a', secret: 'p' }, headers: [row(0, 'Authorization', '{{t}}')] }))).toMatch(/Remove the Authorization header/);
    expect(error(draft({ auth: bearer, headers: [row(0, 'Authorization', '{{t}}', false)] }))).toBeNull();
    expect(error(draft({ auth: { type: 'api_key', location: 'header', name: 'X-Api-Key', secret: 'k' }, headers: [row(0, 'x-api-key', 'z')] }))).toMatch(/Remove the X-Api-Key header/);
    expect(error(draft({ auth: { type: 'api_key', location: 'query', name: 'key', secret: 'k' }, query: [row(0, 'KEY', 'z')] }))).toMatch(/Remove the key parameter/);
    expect(error(draft({ auth: { type: 'api_key', location: 'query', name: 'client', secret: 'k' }, headers: [row(0, 'client', 'z')] }))).toBeNull();
  });

  it('counts a changed secret name or type as an unsaved change', () => {
    const base = content(draft({ auth: bearer }));
    expect(isDirty(draft({ auth: bearer }), base)).toBe(false);
    expect(isDirty(draft({ auth: { type: 'bearer', secret: 'other' } }), base)).toBe(true);
    expect(isDirty(draft(), base)).toBe(true);
  });
});

describe('multipart and binary bodies', () => {
  const file = (name = 'secret.pdf', body = 'file-canary-bytes', type = 'application/pdf') =>
    new File([body], name, { type });

  it('saves multipart and binary metadata only, never file bytes', () => {
    const multi = content(draft({
      method: 'POST',
      bodyKind: 'multipart',
      multipartParts: [
        { id: 1, kind: 'text', key: 'caption', value: '{{caption}}', fileRef: '', contentType: 'text/plain', enabled: true },
        { id: 2, kind: 'file', key: 'doc', value: '', fileRef: 'old.pdf', contentType: 'application/pdf', enabled: true, file: file() },
      ],
    }));
    expect(multi.definition.body).toEqual({
      kind: 'multipart',
      parts: [
        { kind: 'text', key: 'caption', value: '{{caption}}', enabled: true, contentType: 'text/plain' },
        { kind: 'file', key: 'doc', fileRef: 'secret.pdf', enabled: true, contentType: 'application/pdf' },
      ],
    });
    expect(JSON.stringify(multi)).not.toContain('file-canary-bytes');
    const reopened = contentToDraft(multi);
    expect(reopened.bodyKind).toBe('multipart');
    expect(reopened.multipartParts[1]).toMatchObject({ kind: 'file', key: 'doc', fileRef: 'secret.pdf', contentType: 'application/pdf' });
    expect(reopened.multipartParts[1]?.file).toBeUndefined();

    const bin = content(draft({
      method: 'POST',
      bodyKind: 'binary',
      binaryFileRef: '',
      binaryContentType: 'application/pdf',
      binaryFile: file('blob.pdf', 'bin-canary-bytes'),
    }));
    expect(bin.definition.body).toEqual({ kind: 'binary', fileRef: 'blob.pdf', contentType: 'application/pdf' });
    expect(JSON.stringify(bin)).not.toContain('bin-canary-bytes');
    const reopenedBin = contentToDraft(bin);
    expect(reopenedBin).toMatchObject({ bodyKind: 'binary', binaryFileRef: 'blob.pdf', binaryContentType: 'application/pdf' });
    expect(reopenedBin.binaryFile).toBeUndefined();
  });

  it('applies the credential-name rule to multipart text parts and their variables', () => {
    expect(error(draft({
      method: 'POST',
      bodyKind: 'multipart',
      multipartParts: [{ id: 1, kind: 'text', key: 'api_key', value: 'literal-secret', fileRef: '', contentType: '', enabled: true }],
    }))).toMatch(/api_key/);

    const saved = content(draft({
      method: 'POST',
      bodyKind: 'multipart',
      multipartParts: [{ id: 1, kind: 'text', key: 'token', value: '{{t}}', fileRef: '', contentType: '', enabled: true }],
      variables: [row(2, 't', 'eyJ-secret')],
    }));
    expect(saved.variables).toEqual([{ key: 't', value: '' }]);
  });

  it('rejects GET/HEAD with multipart or binary bodies and missing file name hints', () => {
    expect(error(draft({ method: 'GET', bodyKind: 'binary', binaryFileRef: 'a.bin' }))).toBe('Choose No body for GET and HEAD requests.');
    expect(error(draft({ method: 'POST', bodyKind: 'binary', binaryFileRef: ' ' }))).toMatch(/file name hint/);
    expect(error(draft({
      method: 'POST',
      bodyKind: 'multipart',
      multipartParts: [{ id: 1, kind: 'file', key: 'doc', value: '', fileRef: '', contentType: '', enabled: true }],
    }))).toMatch(/doc/);
  });

  it('round-trips redirect settings (followRedirects, maxRedirects, allowDowngrade)', () => {
    const saved = content(draft({ followRedirects: true, maxRedirects: 12, allowDowngrade: true }));
    expect(saved.definition.settings).toMatchObject({ followRedirects: true, maxRedirects: 12, allowDowngrade: true });
    expect(contentToDraft(saved)).toMatchObject({ followRedirects: true, maxRedirects: 12, allowDowngrade: true });

    const disabled = content(draft({ followRedirects: false, maxRedirects: 12, allowDowngrade: true }));
    expect(disabled.definition.settings).toMatchObject({ followRedirects: false, maxRedirects: 0 });
    expect(disabled.definition.settings).not.toHaveProperty('allowDowngrade');

    expect(content(draft({ followRedirects: true, maxRedirects: -3 })).definition.settings.maxRedirects).toBe(0);
    expect(content(draft({ followRedirects: true, maxRedirects: 99 })).definition.settings.maxRedirects).toBe(20);
  });
});


describe('checks and extractions in a draft', () => {
  const base = { ...EMPTY_DRAFT, url: 'https://api.test/x' };
  const withTests = {
    ...base,
    tests: [{ id: 1, type: 'status' as const, op: 'eq', target: '', expected: '200' }],
    extractions: [{ id: 1, name: 'token', from: 'jsonPath' as const, expr: '$.access_token' }],
  };

  it('a draft without checks saves with neither key', () => {
    const result = draftToContent(base);
    expect('content' in result && result.content).toBeTruthy();
    if ('content' in result) {
      expect(result.content).not.toHaveProperty('assertions');
      expect(result.content).not.toHaveProperty('extractions');
    }
  });

  it('saves checks, opens them again as the same rows and is then not dirty', () => {
    const saved = draftToContent(withTests);
    if (!('content' in saved)) throw new Error(saved.error);
    expect(saved.content.assertions).toEqual([{ type: 'status', op: 'eq', value: 200 }]);
    expect(saved.content.extractions).toEqual([{ name: 'token', from: 'jsonPath', expr: '$.access_token' }]);
    const reopened = contentToDraft(saved.content);
    expect(reopened.tests).toHaveLength(1);
    expect(isDirty(reopened, saved.content)).toBe(false);
    expect(isDirty({ ...reopened, tests: [{ ...reopened.tests[0]!, expected: '201' }] }, saved.content)).toBe(true);
  });

  it('refuses to save a check that is not valid and says why', () => {
    const result = draftToContent({ ...withTests, tests: [{ id: 1, type: 'status', op: 'eq', target: '', expected: 'abc' }] });
    expect(result).toEqual({ error: expect.stringContaining('Fix the checks before saving') });
  });

  it('refuses a pasted credential in a check', () => {
    const result = draftToContent({ ...withTests, tests: [{ id: 1, type: 'bodyContains', op: 'sensitive', target: '', expected: 'Bearer abcdefgh12345678' }] });
    expect('error' in result && result.error).toMatch(/credential/);
  });
});

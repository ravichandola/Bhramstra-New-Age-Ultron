// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  base64Url, buildAuthorizeUrl, buildTokenRequest, createPkce, newState, oauthEndpointsOk, parseCallback,
  parseTokenResponse, pkceChallenge, settingsKey, usableUntil, type OAuthSettings,
} from './oauth.ts';

// WB-EXE-05
const settings: OAuthSettings = {
  grant: 'client_credentials', tokenUrl: 'https://auth.example.test/oauth/token', authUrl: '', clientId: 'workbench',
  scopes: 'read write', audience: '', clientAuth: 'basic',
};
const codeSettings: OAuthSettings = {
  ...settings, grant: 'authorization_code', authUrl: 'https://auth.example.test/oauth/authorize',
};
const decodeBasic = (header: string) => atob(header.replace(/^Basic /, ''));

describe('PKCE and state', () => {
  it('computes the S256 challenge of the RFC 7636 Appendix B example', async () => {
    expect(await pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('makes a 64 character URL-safe verifier whose challenge matches, and a new one each time', async () => {
    const first = await createPkce();
    const second = await createPkce();
    expect(first.verifier).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(first.challenge).toBe(await pkceChallenge(first.verifier));
    expect(second.verifier).not.toBe(first.verifier);
  });

  it('makes a 43 character URL-safe state, different each time', () => {
    expect(newState()).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newState()).not.toBe(newState());
  });

  it('encodes base64url without padding', () => {
    expect(base64Url(new Uint8Array([251, 255, 254]))).toBe('-__-');
    expect(base64Url(new Uint8Array([1]))).toBe('AQ');
  });
});

describe('oauthEndpointsOk', () => {
  const check = (tokenUrl: string, authUrl = '', grant: OAuthSettings['grant'] = 'client_credentials') =>
    oauthEndpointsOk({ grant, tokenUrl, authUrl });

  it('accepts https, and http only for localhost', () => {
    expect(check('https://auth.example.test/token')).toEqual({ ok: true });
    expect(check('http://localhost:8080/token')).toEqual({ ok: true });
    expect(check('http://127.0.0.1/token')).toEqual({ ok: true });
    expect(check('http://[::1]:9000/token')).toEqual({ ok: true });
    expect(check('https://auth.example.test/token?tenant=acme')).toEqual({ ok: true });
  });

  it.each([
    'http://keycloak.corp:8080/token', 'ftp://auth.test/token', 'javascript:alert(1)', '/token', 'auth.test/token',
    'https://user:pw@auth.test/token', 'https://auth.test/token#frag', 'https://auth.test/token?client_secret=abc',
    'https://auth.test/token?Access_Token=abc', 'https://{{host}}/token', 'https://auth.test\\@evil.test/token',
  ])('refuses %s for the token URL', (tokenUrl) => {
    expect(check(tokenUrl)).toMatchObject({ ok: false });
  });

  it('checks the authorization URL only for authorization code', () => {
    expect(check('https://auth.test/token', 'http://auth.test/authorize')).toEqual({ ok: true });
    expect(check('https://auth.test/token', 'http://auth.test/authorize', 'authorization_code')).toMatchObject({ ok: false });
    expect(check('https://auth.test/token', '', 'authorization_code')).toMatchObject({ ok: false });
    expect(check('https://auth.test/token', 'https://auth.test/authorize', 'authorization_code')).toEqual({ ok: true });
  });

  it('says which address is wrong without repeating it', () => {
    const result = check('https://auth.test/token?client_secret=hunter2');
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).not.toContain('hunter2');
  });
});

describe('buildAuthorizeUrl', () => {
  it('sends the code flow parameters with an S256 challenge', () => {
    const url = new URL(buildAuthorizeUrl(
      { authUrl: 'https://auth.test/authorize?tenant=acme', clientId: 'workbench', scopes: 'openid profile', audience: 'https://api.test' },
      { redirectUri: 'https://abc.chromiumapp.org/workbench-oauth', state: 'st', challenge: 'ch' },
    ));
    expect(`${url.origin}${url.pathname}`).toBe('https://auth.test/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      tenant: 'acme', response_type: 'code', client_id: 'workbench', redirect_uri: 'https://abc.chromiumapp.org/workbench-oauth',
      state: 'st', code_challenge: 'ch', code_challenge_method: 'S256', scope: 'openid profile', audience: 'https://api.test',
    });
  });

  it('leaves out scope and audience when they are empty', () => {
    const url = new URL(buildAuthorizeUrl(
      { authUrl: 'https://auth.test/authorize', clientId: 'c', scopes: '', audience: '' },
      { redirectUri: 'https://x.test/cb', state: 's', challenge: 'h' },
    ));
    expect(url.searchParams.has('scope')).toBe(false);
    expect(url.searchParams.has('audience')).toBe(false);
  });
});

describe('parseCallback', () => {
  const expected = { redirectUri: 'https://abc.chromiumapp.org/workbench-oauth', state: 'good-state' };

  it('returns the code when the redirect and state match', () => {
    expect(parseCallback(`${expected.redirectUri}?code=abc123&state=good-state`, expected)).toEqual({ ok: true, code: 'abc123' });
  });

  it('refuses another address, even one that only starts the same way', () => {
    for (const url of [
      'https://evil.test/workbench-oauth?code=a&state=good-state',
      'https://abc.chromiumapp.org/workbench-oauth-evil?code=a&state=good-state',
      'https://abc.chromiumapp.org/workbench-oauth/extra?code=a&state=good-state',
      'not a url',
    ]) expect(parseCallback(url, expected)).toEqual({ ok: false, error: 'redirect_mismatch' });
  });

  it('refuses a wrong or missing state before looking at the code', () => {
    expect(parseCallback(`${expected.redirectUri}?code=a&state=other`, expected)).toEqual({ ok: false, error: 'state_mismatch' });
    expect(parseCallback(`${expected.redirectUri}?code=a`, expected)).toEqual({ ok: false, error: 'state_mismatch' });
    expect(parseCallback(`${expected.redirectUri}?code=a&state=good-statf`, expected)).toEqual({ ok: false, error: 'state_mismatch' });
  });

  it('maps provider errors, and says when the code is missing', () => {
    expect(parseCallback(`${expected.redirectUri}?error=access_denied&state=good-state`, expected)).toEqual({ ok: false, error: 'access_denied' });
    expect(parseCallback(`${expected.redirectUri}?error=server_error&state=good-state`, expected)).toEqual({ ok: false, error: 'provider_error' });
    expect(parseCallback(`${expected.redirectUri}?state=good-state`, expected)).toEqual({ ok: false, error: 'missing_code' });
  });
});

describe('buildTokenRequest', () => {
  it('asks for client credentials with Basic client authentication, encoding the id and secret as forms', () => {
    const request = buildTokenRequest({ ...settings, clientId: 'my id:1' }, { kind: 'client_credentials' }, 'p%ss:w+rd');
    expect(decodeBasic(request.headers.Authorization!)).toBe('my+id%3A1:p%25ss%3Aw%2Brd');
    expect(Object.fromEntries(new URLSearchParams(request.body))).toEqual({ grant_type: 'client_credentials', scope: 'read write' });
    expect(request.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(request.headers.Accept).toBe('application/json');
  });

  it('sends the client id and secret in the body for body client authentication', () => {
    const request = buildTokenRequest({ ...settings, clientAuth: 'body', audience: 'https://api.test' }, { kind: 'client_credentials' }, 's3cret');
    expect(request.headers.Authorization).toBeUndefined();
    expect(Object.fromEntries(new URLSearchParams(request.body))).toEqual({
      grant_type: 'client_credentials', scope: 'read write', audience: 'https://api.test', client_id: 'workbench', client_secret: 's3cret',
    });
  });

  it('exchanges an authorization code with the verifier and redirect URI', () => {
    const request = buildTokenRequest(codeSettings, { kind: 'authorization_code', code: 'abc', verifier: 'ver', redirectUri: 'https://x.test/cb' }, undefined);
    expect(request.headers.Authorization).toBeUndefined();
    expect(Object.fromEntries(new URLSearchParams(request.body))).toEqual({
      grant_type: 'authorization_code', code: 'abc', redirect_uri: 'https://x.test/cb', code_verifier: 'ver', client_id: 'workbench',
    });
  });

  it('sends only the client id for a public client, whatever the client authentication setting says', () => {
    const request = buildTokenRequest({ ...codeSettings, clientAuth: 'body' }, { kind: 'refresh_token', refreshToken: 'r1' }, undefined);
    expect(Object.fromEntries(new URLSearchParams(request.body))).toEqual({ grant_type: 'refresh_token', refresh_token: 'r1', client_id: 'workbench' });
  });

  it('refreshes with the confidential client credentials and no scope or audience', () => {
    const request = buildTokenRequest({ ...settings, audience: 'https://api.test' }, { kind: 'refresh_token', refreshToken: 'r1' }, 'sec');
    expect(request.headers.Authorization).toMatch(/^Basic /);
    expect(Object.fromEntries(new URLSearchParams(request.body))).toEqual({ grant_type: 'refresh_token', refresh_token: 'r1' });
  });

  it('asks for the password grant with the user name, password, scope and audience, and a public client sends its id', () => {
    const request = buildTokenRequest({ ...settings, grant: 'password', audience: 'https://api.test' }, { kind: 'password', username: 'ana@x.test', password: 'p w+d' }, undefined);
    expect(request.headers.Authorization).toBeUndefined();
    expect(Object.fromEntries(new URLSearchParams(request.body))).toEqual({
      grant_type: 'password', username: 'ana@x.test', password: 'p w+d', scope: 'read write', audience: 'https://api.test', client_id: 'workbench',
    });
  });

  it('authenticates a confidential client of the password grant by the Basic header', () => {
    const request = buildTokenRequest({ ...settings, grant: 'password' }, { kind: 'password', username: 'u', password: 'p' }, 'sec');
    expect(decodeBasic(request.headers.Authorization!)).toBe('workbench:sec');
    expect(new URLSearchParams(request.body).has('client_id')).toBe(false);
  });

  it('leaves out an empty scope', () => {
    const request = buildTokenRequest({ ...settings, scopes: '' }, { kind: 'client_credentials' }, 'sec');
    expect(new URLSearchParams(request.body).has('scope')).toBe(false);
  });
});

describe('oauthEndpointsOk: password grant', () => {
  it('needs only the token URL', () => {
    expect(oauthEndpointsOk({ grant: 'password', tokenUrl: 'https://auth.test/token', authUrl: '' })).toEqual({ ok: true });
    expect(oauthEndpointsOk({ grant: 'password', tokenUrl: 'http://keycloak.corp/token', authUrl: '' })).toMatchObject({ ok: false });
  });
});

describe('parseTokenResponse: password grant', () => {
  it('masks the user name and password out of a provider description', () => {
    const result = parseTokenResponse(400, JSON.stringify({ error: 'invalid_grant', error_description: 'bad password hunter22 for ana@x.test' }), ['hunter22', 'ana@x.test']);
    expect(result).toEqual({ ok: false, error: 'invalid_grant', description: 'bad password *** for ***' });
  });
});

describe('parseTokenResponse: scope', () => {
  const body = (scope: string) => JSON.stringify({ access_token: 'a1', token_type: 'Bearer', scope });
  it('keeps well-formed scope names only, and drops any that hold a secret we sent', () => {
    expect(parseTokenResponse(200, body('read   write\n"bad" ok'), ['sekrit-value'])).toMatchObject({ ok: true, tokens: { scope: 'read write ok' } });
    expect(parseTokenResponse(200, body('read sekrit-value-1 write'), ['sekrit-value'])).toMatchObject({ ok: true, tokens: { scope: 'read write' } });
  });
});

describe('parseTokenResponse', () => {
  const ok = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({ access_token: 'abc.DEF-123_~+/=', token_type: 'Bearer', expires_in: 3600, ...extra });

  it('reads a Bearer token with its lifetime, refresh token and scope', () => {
    expect(parseTokenResponse(200, ok({ refresh_token: 'r-1', scope: 'read write' }))).toEqual({
      ok: true, tokens: { accessToken: 'abc.DEF-123_~+/=', refreshToken: 'r-1', expiresInSeconds: 3600, scope: 'read write' },
    });
  });

  it('accepts a token without a lifetime, and any case of "bearer"', () => {
    const result = parseTokenResponse(200, JSON.stringify({ access_token: 'abc', token_type: 'bearer' }));
    expect(result).toEqual({ ok: true, tokens: { accessToken: 'abc' } });
  });

  it('rounds the lifetime down and accepts the limits', () => {
    expect(parseTokenResponse(200, ok({ expires_in: 59.9 }))).toMatchObject({ ok: true, tokens: { expiresInSeconds: 59 } });
    expect(parseTokenResponse(200, ok({ expires_in: 31_536_000 }))).toMatchObject({ ok: true });
  });

  it.each([
    ['not JSON', 'nope'], ['an array', '[]'], ['null', 'null'], ['a string', '"abc"'],
    ['a missing token', JSON.stringify({ token_type: 'Bearer' })],
    ['a non-string token', JSON.stringify({ access_token: 5, token_type: 'Bearer' })],
    ['an empty token', JSON.stringify({ access_token: '', token_type: 'Bearer' })],
    ['a token with a space', JSON.stringify({ access_token: 'a b', token_type: 'Bearer' })],
    ['a token with a newline', JSON.stringify({ access_token: 'a\nb', token_type: 'Bearer' })],
    ['a huge token', JSON.stringify({ access_token: 'a'.repeat(8193), token_type: 'Bearer' })],
    ['a wrong token type', JSON.stringify({ access_token: 'abc', token_type: 'mac' })],
    ['a missing token type', JSON.stringify({ access_token: 'abc' })],
    ['a zero lifetime', ok({ expires_in: 0 })],
    ['a negative lifetime', ok({ expires_in: -5 })],
    ['a string lifetime', ok({ expires_in: '3600' })],
    ['a huge lifetime', ok({ expires_in: 31_536_001 })],
    ['a bad refresh token', ok({ refresh_token: 'has space' })],
    ['a huge refresh token', ok({ refresh_token: 'r'.repeat(8193) })],
    ['a non-string refresh token', ok({ refresh_token: 7 })],
  ])('refuses %s as invalid_response', (_name, text) => {
    expect(parseTokenResponse(200, text)).toEqual({ ok: false, error: 'invalid_response' });
  });

  it('reads an RFC 6749 error and keeps a short description', () => {
    expect(parseTokenResponse(400, JSON.stringify({ error: 'invalid_grant', error_description: 'The code expired.' })))
      .toEqual({ ok: false, error: 'invalid_grant', description: 'The code expired.' });
    expect(parseTokenResponse(401, JSON.stringify({ error: 'invalid_client' }))).toEqual({ ok: false, error: 'invalid_client' });
  });

  it('shows an error name it does not know as invalid_response', () => {
    expect(parseTokenResponse(400, JSON.stringify({ error: 'hunter2_leaked_here' }))).toEqual({ ok: false, error: 'invalid_response' });
  });

  it('treats a success-looking body with a failure status as an error', () => {
    expect(parseTokenResponse(500, ok())).toEqual({ ok: false, error: 'invalid_response' });
  });

  it('masks secrets, strips control characters and cuts the description to 200 characters', () => {
    const description = `bad secret hunter2-secret and code CODE-123 \u0007\n ${'x'.repeat(300)}`;
    const result = parseTokenResponse(400, JSON.stringify({ error: 'invalid_client', error_description: description }), ['hunter2-secret', 'CODE-123']);
    expect(result).toMatchObject({ ok: false, error: 'invalid_client' });
    const shown = (result as { description: string }).description;
    expect(shown).not.toContain('hunter2-secret');
    expect(shown).not.toContain('CODE-123');
    expect(shown).toContain('***');
    expect(shown).not.toMatch(/[\x00-\x1f]/);
    expect(shown.length).toBeLessThanOrEqual(200);
  });
});

describe('settingsKey', () => {
  it('is the same for the same settings and for scopes in another order', () => {
    expect(settingsKey({ ...settings, scopes: 'b a' })).toBe(settingsKey({ ...settings, scopes: 'a  b a' }));
  });

  it('differs when the grant, address, client, scopes or audience differ', () => {
    const base = settingsKey(settings);
    for (const change of [
      { grant: 'authorization_code' as const }, { tokenUrl: 'https://other.test/token' }, { authUrl: 'https://auth.test/a' },
      { clientId: 'other' }, { scopes: 'read' }, { audience: 'https://api.test' },
    ]) expect(settingsKey({ ...settings, ...change })).not.toBe(base);
  });

  it('does not depend on how the client authenticates', () => {
    expect(settingsKey({ ...settings, clientAuth: 'body' })).toBe(settingsKey(settings));
  });
});

describe('usableUntil', () => {
  it('takes 60 seconds off a long lifetime', () => {
    expect(usableUntil(1_000, 3600)).toBe(1_000 + 3_600_000 - 60_000);
  });

  it('takes 10% off a short lifetime', () => {
    expect(usableUntil(0, 100)).toBe(90_000);
    expect(usableUntil(0, 1)).toBe(900);
  });

  it('has no end when the provider gave no lifetime', () => {
    expect(usableUntil(1_000, undefined)).toBeNull();
  });
});

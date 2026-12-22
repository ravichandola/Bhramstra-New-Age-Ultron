import { describe, expect, it } from 'vitest';
import { isCredentialName } from './credentialNames.ts';

describe('isCredentialName', () => {
  it.each([
    'Authorization', 'authorization', 'Cookie', 'X-Api-Key', 'x_api_key', 'apiKey', 'api_token', 'accessToken',
    'password', 'client-secret', 'sessionId', 'X-Auth-Token', 'jwt', 'signature',
  ])('flags %s', (name) => expect(isCredentialName(name)).toBe(true));

  it.each(['accesstoken', 'clientsecret', 'authtoken', 'xapikey'])('flags the lowercase compound %s', (name) => expect(isCredentialName(name)).toBe(true));

  it.each(['Accept', 'Content-Type', 'user', 'page', 'monkey', 'tokenizer', 'keyboard', 'host', ''])(
    'does not flag %s', (name) => expect(isCredentialName(name)).toBe(false));
});

import { looksLikeCredentialLiteral } from './credentialNames.ts';

describe('looksLikeCredentialLiteral', () => {
  it.each([
    'Bearer abcdefgh12345678',
    'basic dXNlcjpwYXNzd29yZA==',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.sig',
    'sk-abcdefghijklmnop1234',
    'sk_live_abcdefgh1234',
    'ghp_abcdefghijklmnopqrstuvwx',
    'xoxb-1234567890-abc',
    'AKIAABCDEFGHIJKLMNOP',
    'prefix Bearer abcdefgh12345678 suffix',
  ])('flags %s', (text) => expect(looksLikeCredentialLiteral(text)).toBe(true));

  it.each([
    'Bearer {{token}}',
    '{{token}}',
    'application/json',
    'Bearer',
    'the bearer of bad news',
    'status ok',
    '',
  ])('allows %j', (text) => expect(looksLikeCredentialLiteral(text)).toBe(false));
});

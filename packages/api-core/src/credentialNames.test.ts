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

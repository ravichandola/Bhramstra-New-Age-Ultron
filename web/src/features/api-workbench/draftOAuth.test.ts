import { describe, expect, it } from 'vitest';
import { contentToDraft, draftToContent } from './draftContent';
import { authConflict, authForType, authToDefinition, describeAuth, draftRequest, resolveOAuth, secretNameOf, EMPTY_DRAFT, type DraftAuth } from './draftRequest';

type OAuth = Extract<DraftAuth, { type: 'oauth2' }>;
const filled = (patch: Partial<OAuth> = {}): OAuth => ({
  ...(authForType('oauth2') as OAuth), tokenUrl: 'https://auth.test/token', clientId: '{{client_id}}', scopes: ' read   write ', ...patch,
});

describe('OAuth 2.0 in a draft', () => {
  it('starts as client credentials with a default client secret name', () => {
    expect(authForType('oauth2')).toMatchObject({ type: 'oauth2', grant: 'client_credentials', clientAuth: 'basic', secret: 'client_secret' });
  });

  it('becomes saved settings with tidy scopes and the secret as a reference', () => {
    expect(authToDefinition(filled())).toEqual({
      auth: {
        type: 'oauth2',
        values: {
          grant: 'client_credentials', tokenUrl: 'https://auth.test/token', authUrl: '', clientId: '{{client_id}}', scopes: 'read write', audience: '',
          clientAuth: 'basic', clientSecret: { secret: 'client_secret' },
        },
      },
    });
  });

  it('says what is missing', () => {
    expect(authToDefinition(filled({ tokenUrl: ' ' }))).toEqual({ error: 'Enter the token URL.' });
    expect(authToDefinition(filled({ clientId: '' }))).toEqual({ error: 'Enter the client ID.' });
    expect(authToDefinition(filled({ grant: 'authorization_code' }))).toEqual({ error: 'Enter the authorization URL.' });
    expect(authToDefinition(filled({ secret: '' }))).toMatchObject({ error: expect.stringContaining('secret') });
    expect(authToDefinition(filled({ scopes: 'bad"scope' }))).toMatchObject({ error: expect.stringContaining('OAuth 2.0') });
  });

  it('lets authorization code be a public client with no secret', () => {
    const result = authToDefinition(filled({ grant: 'authorization_code', authUrl: 'https://auth.test/authorize', secret: '' }));
    expect(result).toMatchObject({ auth: { values: { clientSecret: null, grant: 'authorization_code' } } });
    expect(secretNameOf(filled({ secret: '' }))).toBeNull();
    expect(secretNameOf(filled())).toBe('client_secret');
  });

  it('saves the password grant with no authorization URL, and a public client may leave the secret empty', () => {
    const result = authToDefinition(filled({ grant: 'password', authUrl: 'https://auth.test/authorize', secret: '' }));
    expect(result).toEqual({
      auth: {
        type: 'oauth2',
        values: {
          grant: 'password', tokenUrl: 'https://auth.test/token', authUrl: '', clientId: '{{client_id}}', scopes: 'read write', audience: '',
          clientAuth: 'basic', clientSecret: null,
        },
      },
    });
    expect(authToDefinition(filled({ grant: 'password' }))).toMatchObject({ auth: { values: { clientSecret: { secret: 'client_secret' } } } });
    expect(authToDefinition(filled({ grant: 'password', secret: 'Bad Name' }))).toMatchObject({ error: expect.stringContaining('secret') });
  });

  it('has no place for a user name or password, so none is saved or described', () => {
    const draft = { ...EMPTY_DRAFT, url: 'https://api.test/x', auth: filled({ grant: 'password' }) };
    const built = draftRequest(draft, { client_id: 'abc' });
    expect(JSON.stringify(built)).not.toMatch(/username|"password":/i);
    expect(describeAuth(filled({ grant: 'password', secret: '' }))).toBe('OAuth 2.0 password');
  });

  it('drops the authorization URL for client credentials', () => {
    const result = authToDefinition(filled({ authUrl: 'https://auth.test/authorize' }));
    expect(result).toMatchObject({ auth: { values: { authUrl: '' } } });
  });

  it('conflicts with an Authorization header and is described without values', () => {
    expect(authConflict(filled(), { headers: [{ id: 1, key: 'Authorization', value: 'x', enabled: true }], query: [] })).not.toBeNull();
    expect(describeAuth(filled())).toBe('OAuth 2.0 client credentials (client secret client_secret)');
    expect(describeAuth(filled({ grant: 'authorization_code', secret: '' }))).toBe('OAuth 2.0 authorization code');
  });

  it('sends variables the settings use', () => {
    const built = draftRequest({ ...EMPTY_DRAFT, url: 'https://api.test/x', auth: filled() }, { client_id: 'abc', other: 'no' });
    expect(built).toMatchObject({ variables: { client_id: 'abc' } });
    expect('variables' in built && built.variables).not.toHaveProperty('other');
  });

  it('round-trips through a saved request', () => {
    const draft = { ...EMPTY_DRAFT, url: 'https://api.test/x', auth: filled({ scopes: 'read write' }) };
    const saved = draftToContent(draft);
    expect('content' in saved).toBe(true);
    if ('content' in saved) expect(contentToDraft(saved.content).auth).toEqual(draft.auth);
  });
});

describe('resolveOAuth', () => {
  it('fills variables and tidies them the way the request compiler does', () => {
    const draft = { ...EMPTY_DRAFT, url: 'https://api.test/x', auth: filled({ scopes: '{{scopes}}', clientId: ' {{client_id}} ' }) };
    const target = resolveOAuth(draft, { scopes: 'read   write ', client_id: 'abc' });
    expect(target).toMatchObject({ apiOrigin: 'https://api.test', tokenOrigin: 'https://auth.test', oauth: { scopes: 'read write', clientId: 'abc' } });
  });

  it('is null for another auth type, a missing variable or a value that changes on every send', () => {
    expect(resolveOAuth({ ...EMPTY_DRAFT, url: 'https://api.test/x' })).toBeNull();
    expect(resolveOAuth({ ...EMPTY_DRAFT, url: 'https://api.test/x', auth: filled() })).toBeNull();
    expect(resolveOAuth({ ...EMPTY_DRAFT, url: 'https://api.test/x', auth: filled({ clientId: '{{$guid}}' }) })).toBeNull();
  });
});

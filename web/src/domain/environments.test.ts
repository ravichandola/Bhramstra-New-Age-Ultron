import { describe, expect, it } from 'vitest';
import { isCredentialName } from '@bhramastra/api-core';
import { environmentPlainVariables, mergeVariableScopes, type OpenedEnvironment } from './environments';

const env: OpenedEnvironment = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Staging',
  runner: 'browser',
  allowedHosts: ['api.staging.test'],
  kind: 'staging',
  disposable: false,
  revision: 1,
  headRevision: 1,
  contentHash: 'h',
  createdAt: '',
  createdByName: null,
  values: [
    { key: 'baseUrl', value: 'https://api.staging.test', enabled: true },
    { key: 'apiVersion', value: 'v1', enabled: true },
    { key: 'disabled', value: 'ignored', enabled: false },
    { key: 'token', value: 'must-never-leak', enabled: true },
    { key: 'secretSlot', value: { secret: 'staging_token' }, enabled: true },
  ],
  authProfiles: {},
};

describe('environments domain helpers (WB-ENV-01)', () => {
  it('excludes disabled rows, {secret} slots, and credential-named keys from plain variables', () => {
    expect(environmentPlainVariables(env, isCredentialName)).toEqual({
      baseUrl: 'https://api.staging.test',
      apiVersion: 'v1',
    });
  });

  it('merges draft > local profile > shared environment without letting empty draft values mask lower scopes', () => {
    const merged = mergeVariableScopes(
      { baseUrl: 'https://env.test', apiVersion: 'v1', sharedOnly: 'yes', token: 'env-leak' },
      { baseUrl: 'https://profile.test', profileOnly: 'yes', apiKey: 'prof-leak' },
      [
        ['baseUrl', 'https://draft.test'],
        ['apiVersion', ''],
        ['draftOnly', 'ok'],
      ],
      isCredentialName,
    );
    expect(merged).toEqual({
      baseUrl: 'https://draft.test',
      apiVersion: 'v1',
      sharedOnly: 'yes',
      profileOnly: 'yes',
      draftOnly: 'ok',
    });
  });
});

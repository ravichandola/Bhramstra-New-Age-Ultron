import { beforeEach, describe, expect, it } from 'vitest';
import { draftRequest, EMPTY_DRAFT, previewDraft } from './draftRequest';
import {
  loadActiveProfileId,
  loadProfiles,
  profileVariableMap,
  saveActiveProfileId,
  saveProfiles,
  seedProfilesIfEmpty,
  type VariableProfile,
} from './variableProfiles';
import { buildCurlCommand, resolveInlineUrl } from './workbenchFormat';

const DEV: VariableProfile = {
  id: 'dev',
  name: 'Development',
  variables: [
    { id: 1, key: 'baseUrl', value: 'https://dev.api.test', enabled: true },
    { id: 2, key: 'disabledVar', value: 'ignored', enabled: false },
  ],
};

beforeEach(() => {
  window.localStorage.clear();
});

describe('variableProfiles', () => {
  it('persists profiles and active id per workspace', () => {
    saveProfiles('w1', [DEV]);
    saveActiveProfileId('w1', 'dev');
    expect(loadProfiles('w1')).toEqual([DEV]);
    expect(loadActiveProfileId('w1')).toBe('dev');
    expect(loadProfiles('w2')).toEqual([]);
    expect(loadActiveProfileId('w2')).toBeNull();
  });

  it('seeds defaults only when a workspace has no profiles', () => {
    seedProfilesIfEmpty('w1', [DEV]);
    seedProfilesIfEmpty('w1', [{ id: 'other', name: 'Other', variables: [] }]);
    expect(loadProfiles('w1').map((p) => p.id)).toEqual(['dev']);
  });

  it('lets request draft variables override active profile variables', () => {
    const profileVars = profileVariableMap(DEV);
    expect(profileVars).toEqual({ baseUrl: 'https://dev.api.test' });

    const draft = { ...EMPTY_DRAFT, url: '{{baseUrl}}/items' };
    expect(resolveInlineUrl(draft, profileVars)).toBe('https://dev.api.test/items');
    expect(buildCurlCommand(draft, profileVars)).toBe("curl -X GET 'https://dev.api.test/items'");
    expect(previewDraft(draft, profileVars)).toMatchObject({ origin: 'https://dev.api.test' });

    const overridden = {
      ...draft,
      variables: [{ id: 1, key: 'baseUrl', value: 'https://override.test', enabled: true }],
    };
    const built = draftRequest(overridden, profileVars);
    expect('error' in built).toBe(false);
    if (!('error' in built)) expect(built.variables.baseUrl).toBe('https://override.test');
  });
});

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { draftRequest, EMPTY_DRAFT, previewDraft } from './draftRequest';
import {
  loadActiveProfileId,
  loadProfiles,
  profileVariableMap,
  saveActiveProfileId,
  saveProfiles,
  seedProfilesIfEmpty,
  useVariableProfiles,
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

describe('profiles and credentials', () => {
  const withToken: VariableProfile = {
    id: 'p', name: 'Dev',
    variables: [
      { id: 1, key: 'token', value: 'eyJsecret', enabled: true },
      { id: 2, key: 'baseUrl', value: 'https://dev.api.test', enabled: true },
    ],
  };

  it('keeps the name of a credential-named variable but never its value in storage', () => {
    saveProfiles('w1', [withToken]);
    expect(window.localStorage.getItem('bhramastra:wb:profiles:w1')).not.toContain('eyJsecret');
    const [loaded] = loadProfiles('w1');
    expect(loaded!.variables).toEqual([
      { id: 1, key: 'token', value: '', enabled: true },
      { id: 2, key: 'baseUrl', value: 'https://dev.api.test', enabled: true },
    ]);
  });

  it('blanks a value that an earlier version already stored', () => {
    window.localStorage.setItem('bhramastra:wb:profiles:w1', JSON.stringify([withToken]));
    expect(loadProfiles('w1')[0]!.variables[0]!.value).toBe('');
  });

  it('ignores a stored profile with a malformed row instead of throwing', () => {
    window.localStorage.setItem('bhramastra:wb:profiles:w1', JSON.stringify([{ id: 'x', name: 'Bad', variables: [{ id: 1, value: 'v' }] }, DEV]));
    expect(loadProfiles('w1').map((profile) => profile.id)).toEqual(['dev']);
  });
});

describe('draft variables and profile values', () => {
  const draft = { ...EMPTY_DRAFT, url: '{{baseUrl}}/items', variables: [{ id: 1, key: 'baseUrl', value: '', enabled: true }] };

  it('lets a profile fill a variable the saved request keeps empty', () => {
    const built = draftRequest(draft, { baseUrl: 'https://dev.api.test' });
    expect('variables' in built && built.variables.baseUrl).toBe('https://dev.api.test');
    expect(previewDraft(draft, { baseUrl: 'https://dev.api.test' })).toMatchObject({ origin: 'https://dev.api.test' });
    expect(resolveInlineUrl(draft, { baseUrl: 'https://dev.api.test' })).toContain('https://dev.api.test/items');
  });

  it('lets a draft value with content win over the profile', () => {
    const typed = { ...draft, variables: [{ id: 1, key: 'baseUrl', value: 'https://own.api.test', enabled: true }] };
    expect(previewDraft(typed, { baseUrl: 'https://dev.api.test' })).toMatchObject({ origin: 'https://own.api.test' });
  });
});


describe('useVariableProfiles', () => {
  it('creates, selects, renames, duplicates and deletes, and keeps each workspace apart', () => {
    const { result } = renderHook(() => useVariableProfiles('w1'));
    let created!: VariableProfile;
    act(() => { created = result.current.createProfile('Staging'); });
    expect(result.current.activeProfile?.name).toBe('Staging');
    act(() => result.current.renameProfile(created.id, 'Stage'));
    expect(result.current.profiles[0]!.name).toBe('Stage');
    act(() => { result.current.duplicateProfile(created.id); });
    expect(result.current.profiles.map((p) => p.name)).toEqual(['Stage', 'Stage copy']);
    act(() => result.current.deleteProfile(result.current.activeId!));
    expect(result.current.activeProfile).toBeNull();
    expect(result.current.profiles).toHaveLength(1);
    expect(renderHook(() => useVariableProfiles('w2')).result.current.profiles).toEqual([]);
  });

  it('keeps stored profile names non-empty and ignores blank renames', () => {
    window.localStorage.setItem('bhramastra:wb:profiles:w1', JSON.stringify([{ id: 'empty', name: '   ', variables: [] }]));
    expect(loadProfiles('w1')[0]!.name).toBe('Untitled profile');

    const { result } = renderHook(() => useVariableProfiles('w1'));
    act(() => result.current.renameProfile('empty', ''));
    act(() => result.current.renameProfile('empty', '   '));
    expect(result.current.profiles[0]!.name).toBe('Untitled profile');
  });

  it('writes a value into the active profile, but a credential-named one stays empty', () => {
    const { result } = renderHook(() => useVariableProfiles('w1'));
    let created!: VariableProfile;
    act(() => { created = result.current.createProfile('Dev'); });
    act(() => result.current.upsertProfileVariable(created.id, 'baseUrl', 'https://dev.api.test'));
    act(() => result.current.upsertProfileVariable(created.id, 'token', 'eyJsecret'));
    const rows = result.current.profiles[0]!.variables;
    expect(rows.find((r) => r.key === 'baseUrl')!.value).toBe('https://dev.api.test');
    expect(rows.find((r) => r.key === 'token')!.value).toBe('');
    expect(window.localStorage.getItem('bhramastra:wb:profiles:w1')).not.toContain('eyJsecret');
  });
});

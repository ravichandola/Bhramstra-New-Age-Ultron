import { isCredentialName } from '@bhramastra/api-core';
import { useCallback, useEffect, useState } from 'react';
import type { RequestRow } from './RequestRows';

export interface VariableProfile {
  id: string;
  name: string;
  variables: RequestRow[];
}

const PROFILES_PREFIX = 'bhramastra:wb:profiles:';
const ACTIVE_PREFIX = 'bhramastra:wb:active-profile:';

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

/** A profile is kept in this browser's storage, so a variable named like a credential keeps its name but never its value. */
export function withoutCredentialValues(profiles: VariableProfile[]): VariableProfile[] {
  return profiles.map((profile) => ({
    ...profile,
    variables: profile.variables.map((row) => (isCredentialName(row.key.trim()) && row.value !== '' ? { ...row, value: '' } : row)),
  }));
}

export function loadProfiles(workspaceId: string): VariableProfile[] {
  const data = readJson<unknown>(`${PROFILES_PREFIX}${workspaceId}`, []);
  if (!Array.isArray(data)) return [];
  return withoutCredentialValues(data.filter(
    (entry): entry is VariableProfile =>
      typeof entry === 'object' &&
      entry !== null &&
      typeof (entry as VariableProfile).id === 'string' &&
      typeof (entry as VariableProfile).name === 'string' &&
      Array.isArray((entry as VariableProfile).variables) &&
      (entry as VariableProfile).variables.every((row) => typeof row === 'object' && row !== null && typeof row.key === 'string' && typeof row.value === 'string'),
  ).map((entry) => (entry.name.trim() ? entry : { ...entry, name: 'Untitled profile' })));
}

export function saveProfiles(workspaceId: string, profiles: VariableProfile[]): void {
  writeJson(`${PROFILES_PREFIX}${workspaceId}`, withoutCredentialValues(profiles));
}

export function loadActiveProfileId(workspaceId: string): string | null {
  try {
    return window.localStorage.getItem(`${ACTIVE_PREFIX}${workspaceId}`) || null;
  } catch {
    return null;
  }
}

export function saveActiveProfileId(workspaceId: string, id: string | null): void {
  try {
    const key = `${ACTIVE_PREFIX}${workspaceId}`;
    if (id) window.localStorage.setItem(key, id);
    else window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors.
  }
}

/** Converts enabled profile rows into a plain variable lookup map. */
export function profileVariableMap(profile: VariableProfile | null | undefined): Record<string, string> {
  const map: Record<string, string> = {};
  if (!profile) return map;
  for (const row of profile.variables) {
    const key = row.key.trim();
    if (row.enabled && key && !key.startsWith('$')) {
      map[key] = row.value;
    }
  }
  return map;
}

/** Returns the next unique numeric row id inside a profile. */
export function nextProfileRowId(profile: VariableProfile): number {
  return profile.variables.reduce((max, row) => Math.max(max, row.id), 0) + 1;
}

/** Seeds default profiles for local previews only (never called automatically in production tests). */
export function seedProfilesIfEmpty(workspaceId: string, defaults: VariableProfile[]): void {
  if (loadProfiles(workspaceId).length > 0) return;
  saveProfiles(workspaceId, defaults);
  if (defaults[0]) saveActiveProfileId(workspaceId, defaults[0].id);
}

/** Persistent workspace-scoped Profiles state (reusable variable sets independent of saved requests). */
export function useVariableProfiles(workspaceId: string) {
  const [profiles, setProfiles] = useState<VariableProfile[]>(() => loadProfiles(workspaceId));
  const [activeId, setActiveId] = useState<string | null>(() => loadActiveProfileId(workspaceId));

  useEffect(() => {
    setProfiles(loadProfiles(workspaceId));
    setActiveId(loadActiveProfileId(workspaceId));
  }, [workspaceId]);

  const updateProfiles = useCallback(
    (updater: (current: VariableProfile[]) => VariableProfile[]) => {
      setProfiles((current) => {
        const next = withoutCredentialValues(updater(current));
        saveProfiles(workspaceId, next);
        return next;
      });
    },
    [workspaceId],
  );

  const selectProfile = useCallback(
    (id: string | null) => {
      setActiveId(id);
      saveActiveProfileId(workspaceId, id);
    },
    [workspaceId],
  );

  const activeProfile = profiles.find((p) => p.id === activeId) ?? null;

  const createProfile = useCallback(
    (name: string) => {
      const id = `prof-${crypto.randomUUID?.() ?? Date.now().toString(36)}`;
      const created: VariableProfile = {
        id,
        name: name.trim() || 'New profile',
        variables: [{ id: 1, key: 'baseUrl', value: '', enabled: true }],
      };
      updateProfiles((current) => [...current, created]);
      selectProfile(id);
      return created;
    },
    [updateProfiles, selectProfile],
  );

  const renameProfile = useCallback(
    (id: string, name: string) => {
      if (!name.trim()) return;
      updateProfiles((current) => current.map((p) => (p.id === id ? { ...p, name } : p)));
    },
    [updateProfiles],
  );

  const duplicateProfile = useCallback(
    (id: string) => {
      const source = profiles.find((p) => p.id === id);
      if (!source) return null;
      const copyId = `prof-${crypto.randomUUID?.() ?? Date.now().toString(36)}`;
      const copy: VariableProfile = {
        id: copyId,
        name: `${source.name} copy`,
        variables: source.variables.map((v) => ({ ...v })),
      };
      updateProfiles((current) => [...current, copy]);
      selectProfile(copyId);
      return copy;
    },
    [profiles, updateProfiles, selectProfile],
  );

  const deleteProfile = useCallback(
    (id: string) => {
      updateProfiles((current) => current.filter((p) => p.id !== id));
      if (activeId === id) selectProfile(null);
    },
    [activeId, updateProfiles, selectProfile],
  );

  const setProfileVariables = useCallback(
    (id: string, variables: RequestRow[]) => {
      updateProfiles((current) => current.map((p) => (p.id === id ? { ...p, variables } : p)));
    },
    [updateProfiles],
  );

  const upsertProfileVariable = useCallback(
    (id: string, name: string, value: string) => {
      updateProfiles((current) =>
        current.map((p) => {
          if (p.id !== id) return p;
          const existing = p.variables.find((v) => v.key.trim() === name);
          if (existing) {
            return {
              ...p,
              variables: p.variables.map((v) => (v.id === existing.id ? { ...v, value, enabled: true } : v)),
            };
          }
          return {
            ...p,
            variables: [...p.variables, { id: nextProfileRowId(p), key: name, value, enabled: true }],
          };
        }),
      );
    },
    [updateProfiles],
  );

  return {
    profiles,
    activeProfile,
    activeId: activeProfile?.id ?? null,
    selectProfile,
    createProfile,
    renameProfile,
    duplicateProfile,
    deleteProfile,
    setProfileVariables,
    upsertProfileVariable,
  };
}

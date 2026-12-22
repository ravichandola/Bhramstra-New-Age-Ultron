import { useCallback, useEffect, useState } from 'react';
import { useServices } from '../../application/services';
import type { EnvironmentSaveInput, EnvironmentSaveOutcome, EnvironmentSummary, OpenedEnvironment } from '../../domain/environments';
import { message } from '../../shared/useLoad';

const ACTIVE_ENV_PREFIX = 'bhramastra:wb:active-env:';

function readActiveEnvId(workspaceId: string): string | null {
  try {
    return window.localStorage.getItem(`${ACTIVE_ENV_PREFIX}${workspaceId}`) || null;
  } catch {
    return null;
  }
}

function writeActiveEnvId(workspaceId: string, id: string | null): void {
  try {
    const key = `${ACTIVE_ENV_PREFIX}${workspaceId}`;
    if (id) window.localStorage.setItem(key, id);
    else window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors.
  }
}

/** Manages shared workspace environments (backed by Supabase RPCs when configured). */
export function useSharedEnvironments(workspaceId: string) {
  const { environments } = useServices();
  const [list, setList] = useState<EnvironmentSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(() => readActiveEnvId(workspaceId));
  const [activeEnv, setActiveEnv] = useState<OpenedEnvironment | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!environments) {
      setList([]);
      setActiveEnv(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const items = await environments.list(workspaceId);
      setList(items);
      if (activeId && !items.some((e) => e.id === activeId)) {
        setActiveId(null);
        setActiveEnv(null);
        writeActiveEnvId(workspaceId, null);
      }
    } catch (err) {
      setError(message(err));
    } finally {
      setLoading(false);
    }
  }, [environments, workspaceId, activeId]);

  useEffect(() => {
    const stored = readActiveEnvId(workspaceId);
    setActiveId(stored);
    setActiveEnv(null);
  }, [workspaceId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!environments || !activeId) {
      setActiveEnv(null);
      return;
    }
    let cancelled = false;
    void environments.get(workspaceId, activeId)
      .then((env) => {
        if (!cancelled) setActiveEnv(env);
      })
      .catch(() => {
        if (!cancelled) setActiveEnv(null);
      });
    return () => { cancelled = true; };
  }, [environments, workspaceId, activeId]);

  const select = useCallback((id: string | null) => {
    setActiveId(id);
    writeActiveEnvId(workspaceId, id);
    if (!id) setActiveEnv(null);
  }, [workspaceId]);

  const get = useCallback(async (id: string, revision?: number): Promise<OpenedEnvironment> => {
    if (!environments) throw new Error('Shared environments are unavailable.');
    return environments.get(workspaceId, id, revision);
  }, [environments, workspaceId]);

  const save = useCallback(async (input: EnvironmentSaveInput): Promise<EnvironmentSaveOutcome> => {
    if (!environments) throw new Error('Shared environments are unavailable.');
    const outcome = await environments.save(workspaceId, input);
    if (outcome.status !== 'conflict') {
      await reload();
      if (outcome.environment.id === activeId) setActiveEnv(outcome.environment);
    }
    return outcome;
  }, [environments, workspaceId, reload, activeId]);

  const remove = useCallback(async (id: string): Promise<void> => {
    if (!environments) throw new Error('Shared environments are unavailable.');
    await environments.remove(workspaceId, id);
    if (activeId === id) select(null);
    await reload();
  }, [environments, workspaceId, activeId, select, reload]);

  return {
    available: Boolean(environments),
    list,
    activeId,
    activeEnv: activeEnv?.id === activeId ? activeEnv : null,
    loading,
    error,
    reload,
    select,
    get,
    save,
    remove,
  };
}

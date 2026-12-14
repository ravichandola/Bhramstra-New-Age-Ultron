import { useCallback, useEffect, useState } from 'react';
import { useServices } from '../application/services';
import type { Workspace } from '../domain/workspace';
import { message } from '../shared/useLoad';

/** The signed-in person's workspaces: null while loading. */
export function useWorkspaces(userId: string | undefined) {
  const services = useServices();
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setError(null);
      setWorkspaces(await services.workspaces.mine());
    } catch (err) {
      setError(message(err));
      setWorkspaces([]);
    }
  }, [services]);

  useEffect(() => {
    if (userId) void reload();
    else setWorkspaces(null);
  }, [userId, reload]);

  return { workspaces, error, reload };
}

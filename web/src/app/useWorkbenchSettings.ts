import { useEffect, useMemo, useState } from 'react';
import { useServices } from '../application/services';
import type { WorkbenchAccess, WorkbenchSettings } from '../application/screen';
import { message } from '../shared/useLoad';

/** A flag is usable only for the selected workspace and signed-in person. */
export function useWorkbenchSettings(workspaceId: string | undefined, userId: string | undefined, viewingWorkbench: boolean): WorkbenchSettings {
  const { workspaces } = useServices();
  const [attempt, setAttempt] = useState(0);
  // Identity changes even when the person returns to a workspace with a previous check still pending.
  const scope = useMemo(() => ({ workspaceId, userId, viewingWorkbench, attempt, workspaces }),
    [workspaceId, userId, viewingWorkbench, attempt, workspaces]);
  const [loaded, setLoaded] = useState<{ scope: typeof scope; access: WorkbenchAccess }>();

  useEffect(() => {
    if (!workspaceId || !userId) return;
    let cancelled = false;
    const finish = (access: WorkbenchAccess) => {
      if (!cancelled) setLoaded({ scope, access });
    };
    void workspaces.apiWorkbenchEnabled(workspaceId).then(
      (enabled) => finish({ state: 'ready', enabled }),
      (error: unknown) => finish({ state: 'error', error: message(error) }),
    );
    return () => { cancelled = true; };
  }, [scope, userId, workspaceId, workspaces]);

  return {
    access: loaded?.scope === scope ? loaded.access : { state: 'loading' },
    reload: () => setAttempt((value) => value + 1),
    save: async (enabled) => {
      if (!workspaceId || !userId) return;
      const saved = await workspaces.setApiWorkbenchEnabled(workspaceId, enabled);
      setLoaded((current) => current?.scope === scope ? { scope, access: { state: 'ready', enabled: saved } } : current);
    },
  };
}

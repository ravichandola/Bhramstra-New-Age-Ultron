import { useCallback, useEffect, useState } from 'react';
import { applyExtraction, NO_RUN_VARIABLES, type RunVariables } from '../../domain/runVariables';

/**
 * Values taken from earlier responses, shared by every tab. Memory only: never written to storage. They are dropped
 * when the person signs out or switches workspace, and on reload.
 */
export function useRunVariables(userId: string | undefined, workspaceId: string) {
  const [state, setState] = useState<{ scope: string; variables: RunVariables }>({ scope: `${userId}:${workspaceId}`, variables: NO_RUN_VARIABLES });
  const scope = `${userId}:${workspaceId}`;

  useEffect(() => {
    setState((current) => (current.scope === scope ? current : { scope, variables: NO_RUN_VARIABLES }));
  }, [scope]);

  const record = useCallback(({ variables, secretNames, from }: { variables: Record<string, string>; secretNames: ReadonlySet<string>; from: string }) => {
    setState((current) => ({
      scope: current.scope,
      variables: applyExtraction(current.scope === scope ? current.variables : NO_RUN_VARIABLES, variables, secretNames, from),
    }));
  }, [scope]);

  const clear = useCallback(() => setState({ scope, variables: NO_RUN_VARIABLES }), [scope]);

  return { variables: state.scope === scope ? state.variables : NO_RUN_VARIABLES, record, clear };
}

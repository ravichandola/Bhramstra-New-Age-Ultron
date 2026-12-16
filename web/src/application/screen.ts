import type { Me, Workspace } from '../domain/workspace';

export type PageId = 'overview' | 'cases' | 'members' | 'suites' | 'runs' | 'reports' | 'scans' | 'metrics' | 'ci' | 'connectors' | 'rules' | 'data' | 'activity' | 'features' | 'functional';

/** What every screen gets: the open workspace, your role in it, and a way to reload the workspace list. */
export interface ScreenProps {
  workspace: Workspace;
  me: Me;
  reloadWorkspaces: () => Promise<void>;
  go: (page: PageId) => void;
  /** The run named in the address, on the Reports page. */
  runId?: string;
  /** Features switched off for you here. */
  off?: readonly string[];
}

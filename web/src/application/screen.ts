import type { Me, Workspace } from '../domain/workspace';

export type PageId = 'overview' | 'cases' | 'members' | 'runs' | 'scans' | 'metrics' | 'ci' | 'connectors' | 'rules' | 'data' | 'activity';

/** What every screen gets: the open workspace, your role in it, and a way to reload the workspace list. */
export interface ScreenProps {
  workspace: Workspace;
  me: Me;
  reloadWorkspaces: () => Promise<void>;
  go: (page: PageId) => void;
}

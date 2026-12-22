import type { Me, Workspace } from '../domain/workspace';

export type PageId = 'security' | 'overview' | 'cases' | 'members' | 'suites' | 'runs' | 'reports' | 'scans' | 'metrics' | 'ci' | 'connectors' | 'rules' | 'data' | 'activity' | 'features' | 'functional' | 'workbench' | 'spec-hub' | 'native-git' | 'mock-servers' | 'simulator' | 'api-suites' | 'evidence' | 'workbench-admin';

export type WorkbenchAccess =
  | { state: 'loading' }
  | { state: 'error'; error: string }
  | { state: 'ready'; enabled: boolean };

export interface WorkbenchSettings {
  access: WorkbenchAccess;
  reload: () => void;
  save: (enabled: boolean) => Promise<void>;
}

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
  workbench?: WorkbenchSettings;
  /** True when API Workbench runs distraction-free without the Console sidebar (`#/workbench?focus=1`). */
  standalone?: boolean;
}

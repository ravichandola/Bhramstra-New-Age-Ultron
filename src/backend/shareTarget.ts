import type { OutboxEntry } from './sync';
import type { WorkspaceRole } from './workspaces';

/**
 * Where shared work goes right now: the signed-in person and their open workspace. Null when signed out,
 * in a build without Supabase, or with no workspace, and then everything stays on this computer as before.
 *
 * The stores read this instead of importing the sync store, so there is no import cycle.
 */
export interface ShareTarget {
  workspaceId: string;
  workspaceName: string;
  userId: string;
  userName: string;
  role: WorkspaceRole;
  /** Workspace rules the panel checks before asking the server (the server checks again). */
  allowSelfApproval: boolean;
  approvalsRequired: number;
  attachRecording: boolean;
}

/** A change to send. The workspace defaults to the open one. */
export type SharedChange = Omit<OutboxEntry, 'seq' | 'at' | 'attempts' | 'nextAt' | 'workspaceId'> & { workspaceId?: string };
type Enqueue = (entry: SharedChange) => Promise<void>;

let target: ShareTarget | null = null;
let enqueueFn: Enqueue | null = null;

export function shareTarget(): ShareTarget | null {
  return target;
}

export function setShareTarget(next: ShareTarget | null, enqueue: Enqueue | null): void {
  target = next;
  enqueueFn = next ? enqueue : null;
}

/** Records a change for the workspace. Does nothing when nothing is shared. */
export async function enqueueShared(entry: SharedChange): Promise<void> {
  if (enqueueFn) await enqueueFn(entry);
}

export function canReview(role: WorkspaceRole): boolean {
  return role === 'owner' || role === 'admin' || role === 'reviewer';
}

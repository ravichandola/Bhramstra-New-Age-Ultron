import { ROLE_LABEL, type WorkspaceRole } from '../shared-kernel/workspaces';

export { ROLE_LABEL, type WorkspaceRole };

/** The signed-in person. */
export interface Me {
  id: string;
  name: string;
  email: string;
}

export interface Workspace {
  id: string;
  name: string;
  role: WorkspaceRole;
  memberCount: number;
}

export interface Person {
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  role: WorkspaceRole;
  joinedAt: string;
  lastSignInAt: string | null;
  methods: string[];
}

export interface Settings {
  sign_in_methods: string[];
  allowed_domains: string[];
  workspace_creators: 'owner' | 'admins' | 'anyone';
  approvals_required: number;
  allow_self_approval: boolean;
  attach_recording: boolean;
  keep_run_days: number;
  keep_recording_days: number;
  keep_log_days: number;
}

/** Owners and admins manage the workspace. The database enforces this; here it only decides what to show. */
export const isAdmin = (role: WorkspaceRole): boolean => role === 'owner' || role === 'admin';

export const canReview = (role: WorkspaceRole): boolean => role !== 'tester';

/** Whether `actor` may change or remove `person`: never the owner or themselves, and only the owner touches admins. */
export function canManageMember(actor: { id: string; role: WorkspaceRole }, person: Pick<Person, 'userId' | 'role'>): boolean {
  return person.role !== 'owner' && person.userId !== actor.id && (actor.role === 'owner' || person.role !== 'admin');
}

/** "company.com" from what was typed, or null when it is not a domain. */
export function parseDomain(input: string): string | null {
  const domain = input.trim().toLowerCase().replace(/^@/, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) ? domain : null;
}

export const parseEmails = (input: string): string[] => input.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);

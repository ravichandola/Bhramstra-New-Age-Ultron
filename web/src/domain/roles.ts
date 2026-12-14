import type { WorkspaceRole } from './workspace';

export const ROLES: WorkspaceRole[] = ['owner', 'admin', 'reviewer', 'tester'];
const REVIEWERS: WorkspaceRole[] = ['owner', 'admin', 'reviewer'];
const ADMINS: WorkspaceRole[] = ['owner', 'admin'];
const OWNER: WorkspaceRole[] = ['owner'];

/** What the database allows each role to do. */
export const PERMISSIONS: ReadonlyArray<[string, WorkspaceRole[]]> = [
  ['See test cases, test runs, reports, scans and team metrics', ROLES],
  ['Record and submit test cases', ROLES],
  ['Run automation suites', ROLES],
  ['Approve or send back test cases', REVIEWERS],
  ['Invite people, change roles, remove members', ADMINS],
  ['Sign-in and review rules, CI tokens, connectors, data', ADMINS],
  ['See the activity log', ADMINS],
  ['Add admins, transfer ownership, delete the workspace', OWNER],
];

export const ROLE_SUMMARY: Record<WorkspaceRole, string> = {
  owner: 'Everything, including ownership and deleting the workspace.',
  admin: 'Manages people, rules, connectors and data.',
  reviewer: 'Tests, and approves what others submit.',
  tester: 'Records, submits and runs tests.',
};

export const allowedCount = (role: WorkspaceRole): number => PERMISSIONS.filter(([, roles]) => roles.includes(role)).length;

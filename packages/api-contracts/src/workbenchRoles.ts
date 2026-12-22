/**
 * Canonical API Workbench RBAC matrix (WB-ACC-02).
 * Mirrored in SQL by `private.api_role_allows(role, action)`; `supabase/tests/apiRolesAndActivity.test.ts` fails on drift.
 */
export const WORKBENCH_ROLES = ['owner', 'admin', 'reviewer', 'tester'] as const;
export type WorkbenchRole = (typeof WORKBENCH_ROLES)[number];

export const WORKBENCH_ACTIONS = [
  'request.write',
  'request.run',
  'environment.write',
  'environment.hosts',
  'suite.write',
  'suite.approve',
  'settings.write',
  'secret_ref.write',
] as const;
export type WorkbenchAction = (typeof WORKBENCH_ACTIONS)[number];

export const WORKBENCH_ROLE_MATRIX: Record<WorkbenchAction, readonly WorkbenchRole[]> = {
  'request.write': ['owner', 'admin', 'reviewer', 'tester'],
  'request.run': ['owner', 'admin', 'reviewer', 'tester'],
  'environment.write': ['owner', 'admin', 'reviewer', 'tester'],
  'environment.hosts': ['owner', 'admin'],
  'suite.write': ['owner', 'admin', 'reviewer', 'tester'],
  'suite.approve': ['owner', 'admin', 'reviewer'],
  'settings.write': ['owner', 'admin'],
  'secret_ref.write': ['owner', 'admin'],
};

export function roleAllows(role: WorkbenchRole, action: WorkbenchAction): boolean {
  return WORKBENCH_ROLE_MATRIX[action].includes(role);
}

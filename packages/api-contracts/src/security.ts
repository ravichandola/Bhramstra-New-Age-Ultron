/** Shared vocabulary only. Decisions are made by the database using the verified session. */
export const SECURITY_ACTIONS = [
  'collection.edit', 'revision.approve', 'run.execute', 'run.execute_production',
  'secret.bind', 'secret.use', 'secret.rotate', 'artifact.download', 'audit.read',
  'membership.manage', 'policy.manage', 'retention.manage',
] as const;
export type SecurityAction = typeof SECURITY_ACTIONS[number];

export type SecurityDecision = {
  decision: 'ALLOW' | 'DENY' | 'STEP_UP_REQUIRED';
  reasonCode: string;
  requestId: string;
  policyVersion: number;
};

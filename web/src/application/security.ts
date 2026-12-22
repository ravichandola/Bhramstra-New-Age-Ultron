/** Account MFA is supplied by Auth, never inferred from a workspace role or an SSO login. */
export interface MfaStatus {
  assurance: 'aal1' | 'aal2' | 'unknown';
  factors: { id: string; name: string }[];
}

export interface AccountSecurity {
  status(): Promise<MfaStatus>;
  /** Enrollment material is ephemeral and must never enter application storage or telemetry. */
  enroll(): Promise<{ factorId: string; qrCode: string; secret: string }>;
  verify(factorId: string, code: string): Promise<void>;
}

export interface WorkspaceSecurityStatus {
  sharedExecution: boolean;
  productionExecution: boolean;
  sso: boolean;
  untrustedScripts: boolean;
  policyVersion: number;
}

export interface WorkspaceSecurity {
  status(workspaceId: string): Promise<WorkspaceSecurityStatus>;
}

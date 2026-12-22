/** Server-owned immutable approval. Values and raw responses never appear in public run DTOs. */
export interface ManagedApproval {
  id: string;
  workspaceId: string;
  requestId: string;
  requestRevision: number;
  environmentId: string;
  environmentRevision: number;
  policyVersion: number;
  method: string;
  url: string;
  secretName: string;
  injectionHeader: 'Authorization' | 'X-Api-Key';
  injectionPrefix: '' | 'Bearer ';
  /** Only reviewed finite output vocabularies can leave a credentialed run. */
  outputEnums: Record<string, readonly (string | number | boolean | null)[]>;
}
export interface ManagedDispatch {
  id: string;
  actorId: string;
  workerId: string;
  approval: ManagedApproval;
}

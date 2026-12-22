interface RequestActivityScope {
  workspaceId: string;
  requestId: string;
  revision?: number;
}

export function requestActivityHref({ workspaceId, requestId, revision }: RequestActivityScope): string {
  const params = new URLSearchParams({ workspace: workspaceId, request: requestId });
  if (revision !== undefined) params.set('revision', String(revision));
  return `#/activity?${params}`;
}

export function requestActivityScope(hash: string): RequestActivityScope | null {
  if (!hash.startsWith('#/activity?')) return null;
  const params = new URLSearchParams(hash.slice('#/activity?'.length));
  const workspaceId = params.get('workspace');
  const requestId = params.get('request');
  const encodedRevision = params.get('revision');
  if (!workspaceId || !requestId) return null;
  if (encodedRevision === null) return { workspaceId, requestId };
  const revision = Number(encodedRevision);
  if (!/^[1-9]\d*$/.test(encodedRevision) || !Number.isSafeInteger(revision)) return null;
  return { workspaceId, requestId, revision };
}

/** Where a failure screenshot of a shared run is kept in the workspace bucket. Upload and Jira both use this. */
export function runScreenshotPath(workspaceId: string, runId: string, artifact: { path: string; attempt: number }): string {
  const name = artifact.path.split('/').pop()!.replace(/[^A-Za-z0-9._-]/g, '_');
  return `${workspaceId}/runs/${runId.replace(/[^A-Za-z0-9._-]/g, '_')}/${artifact.attempt}-${name}`;
}

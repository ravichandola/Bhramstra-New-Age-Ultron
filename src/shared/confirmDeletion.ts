/** Keep destructive UI actions explicit and offer an export reminder before deletion. */
export function confirmDeletion(scope: 'scans' | 'session'): boolean {
  const description = scope === 'scans'
    ? 'Delete all saved scans, scan reports, and Deep Scan metrics history?'
    : 'Clear the current recording session, including its actions, checkpoints, and measurements?';

  return window.confirm(
    `${description}\n\nThis cannot be undone. Before deleting, open Metrics and export the reports or measurements you want to keep as a backup.\n\nChoose Cancel to keep your data and take a backup first. Choose OK only if you are sure you want to delete.`
  );
}

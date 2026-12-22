export interface LogEntry {
  id: number;
  kind: 'members' | 'test_cases' | 'rules' | 'sign_in' | 'workspace' | 'suites' | 'runs' | 'retention' | 'scans' | 'settings' | 'ci' | 'connectors' | 'workbench';
  message: string;
  actorId: string | null;
  createdAt: string;
  /** Structured metadata (IDs, revision numbers, changed fields, event name). Never contains request content. */
  detail?: Record<string, unknown>;
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function toCsv(rows: string[][]): string {
  return rows.map((row) => row.map(csvCell).join(',')).join('\n');
}

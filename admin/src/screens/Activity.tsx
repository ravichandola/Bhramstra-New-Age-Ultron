import { useMemo, useState } from 'react';
import type { ScreenProps } from '../App';
import { activity, people, type LogEntry } from '../api';
import { useLoad } from '../useLoad';

const KIND_LABEL: Record<LogEntry['kind'], string> = {
  members: 'Members',
  test_cases: 'Test cases',
  rules: 'Rules',
  sign_in: 'Sign-in',
  workspace: 'Workspace',
  suites: 'Suites',
  runs: 'Runs',
  retention: 'Retention',
  scans: 'Scans',
  settings: 'Shared settings',
  ci: 'CI tokens',
};

function stamp(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function Activity({ workspace }: ScreenProps) {
  const log = useLoad(() => activity(workspace.id, 1000), [workspace.id]);
  const team = useLoad(() => people(workspace.id), [workspace.id]);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<'all' | LogEntry['kind']>('all');

  const names = useMemo(() => new Map((team.data ?? []).map((p) => [p.userId, p.name])), [team.data]);
  const who = (id: string | null) => (id ? names.get(id) ?? 'Former member' : 'System');

  const rows = (log.data ?? []).filter((e) => {
    if (kind !== 'all' && e.kind !== kind) return false;
    const needle = q.trim().toLowerCase();
    return !needle || `${who(e.actorId)} ${e.message}`.toLowerCase().includes(needle);
  });

  const download = () => {
    const lines = [['When', 'Who', 'Type', 'What happened'], ...rows.map((e) => [new Date(e.createdAt).toISOString(), who(e.actorId), KIND_LABEL[e.kind], e.message])];
    const blob = new Blob([lines.map((l) => l.map(csvCell).join(',')).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${workspace.name.replace(/[^\w-]+/g, '-')}-activity.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <>
      <div className="head">
        <div>
          <h1>Activity log</h1>
          <p className="lead">Every change to members, rules and the workspace. Entries cannot be edited or deleted.</p>
        </div>
        <button type="button" className="btn sm" style={{ minHeight: 40 }} onClick={download} disabled={!rows.length}>Download CSV</button>
      </div>

      <div className="row">
        <div className="field" style={{ flex: '2 1 240px' }}>
          <label htmlFor="q">Search</label>
          <input id="q" type="search" className="input sm" style={{ height: 40 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or change" />
        </div>
        <div className="field" style={{ flex: '1 1 180px' }}>
          <label htmlFor="kind">Type</label>
          <select id="kind" className="select sm" style={{ height: 40 }} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="all">All activity</option>
            {Object.entries(KIND_LABEL).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>
        <span className="small muted" style={{ paddingBottom: 10 }}>{rows.length} of {log.data?.length ?? 0} entries</span>
      </div>

      <div className="table-wrap">
        <table className="t" style={{ minWidth: 760 }}>
          <thead>
            <tr>
              <th scope="col" style={{ width: '16%' }}>When</th>
              <th scope="col" style={{ width: '20%' }}>Who</th>
              <th scope="col" style={{ width: '14%' }}>Type</th>
              <th scope="col" style={{ width: '50%' }}>What happened</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id} data-testid="log-row">
                <td className="muted" style={{ whiteSpace: 'nowrap' }}>{stamp(e.createdAt)}</td>
                <td style={{ fontWeight: 600 }}>{who(e.actorId)}</td>
                <td><span className={`pill ${e.kind}`}>{KIND_LABEL[e.kind]}</span></td>
                <td>{e.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {log.data && rows.length === 0 && <p className="empty">Nothing matches. Clear the search or pick All activity.</p>}
        {log.error && <p className="empty note error">{log.error}</p>}
      </div>
      <p className="note">How long entries are kept is set in <a href="#/data">Data and region</a>.</p>
    </>
  );
}

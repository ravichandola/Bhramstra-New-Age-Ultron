import {
  Button, Field, Input, Note, Pill, Select, Table, TableEmpty, TableWrap, TBody, Td, Th, THead, Tr, type BadgeTone,
} from '@bhramastra/ui';
import { useMemo, useState } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { toCsv, type LogEntry } from '../../domain/activity';
import { LoadError, PageHead, ROW } from '../../shared/layout';
import { useLoad } from '../../shared/useLoad';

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
  connectors: 'Connectors',
  workbench: 'API Workbench',
};

/** Colours for some kinds of change, from the shared tones; the rest are accent. */
const KIND_TONE: Partial<Record<LogEntry['kind'], BadgeTone>> = {
  rules: 'warning',
  sign_in: 'success',
  workspace: 'neutral',
};

function stamp(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function ActivityPage({ workspace }: ScreenProps) {
  const { workspaces, members } = useServices();
  const log = useLoad(() => workspaces.activity(workspace.id, 1000), [workspace.id]);
  const team = useLoad(() => members.list(workspace.id), [workspace.id]);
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
    const blob = new Blob([toCsv(lines)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${workspace.name.replace(/[^\w-]+/g, '-')}-activity.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <>
      <PageHead title="Activity log" lead="Every change to members, rules and the workspace. Entries cannot be edited or deleted.">
        <Button size="compact" onClick={download} disabled={!rows.length}>Download CSV</Button>
      </PageHead>

      <div className={ROW}>
        <Field label="Search" id="q" className="flex-[2_1_240px]">
          <Input type="search" size="small" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or change" />
        </Field>
        <Field label="Type" id="kind" className="flex-[1_1_180px]">
          <Select size="small" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="all">All activity</option>
            {Object.entries(KIND_LABEL).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </Select>
        </Field>
        <span className="pb-2 text-[13px] text-muted">{rows.length} of {log.data?.length ?? 0} entries</span>
      </div>

      <TableWrap label="Activity log entries">
        <Table className="min-w-[760px]">
          <THead>
            <Tr>
              <Th className="w-[16%]">When</Th>
              <Th className="w-[20%]">Who</Th>
              <Th className="w-[14%]">Type</Th>
              <Th className="w-[50%]">What happened</Th>
            </Tr>
          </THead>
          <TBody>
            {rows.map((e) => (
              <Tr key={e.id} data-testid="log-row">
                <Td muted className="whitespace-nowrap">{stamp(e.createdAt)}</Td>
                <Td className="font-semibold">{who(e.actorId)}</Td>
                <Td><Pill tone={KIND_TONE[e.kind] ?? 'accent'}>{KIND_LABEL[e.kind]}</Pill></Td>
                <Td>{e.message}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
        {log.data && rows.length === 0 && <TableEmpty>Nothing matches. Clear the search or pick All activity.</TableEmpty>}
        {log.error && <LoadError what="the activity log" error={log.error} stale={log.stale} onRetry={() => void log.reload()} />}
      </TableWrap>
      <Note>How long entries are kept is set in <a href="#/data" className="text-accent-text underline hover:text-text">Data and region</a>.</Note>
    </>
  );
}

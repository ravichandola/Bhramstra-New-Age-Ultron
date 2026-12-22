import type { Capabilities, WorkbenchRunnerState } from '@bhramastra/api-contracts';
import { Button, Note, Table, TableWrap, TBody, Td, Th, THead, Tr } from '@bhramastra/ui';
import { Drawer } from '../../shared/drawer';

const yesNo = (value: boolean): string => (value ? 'Yes' : 'No');

function bytes(value: number): string {
  const mb = value / (1024 * 1024);
  return mb >= 1 ? `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB` : `${Math.round(value / 1024)} KB`;
}

interface Row {
  label: string;
  cell(caps: Capabilities, keyring?: WorkbenchRunnerState['keyring']): string;
}

/** One line per thing a person may need before pressing Send. The words say what happens, not how it is built. */
export const CAPABILITY_ROWS: readonly Row[] = [
  { label: 'Any header, including Host and Cookie', cell: (c) => yesNo(c.forbiddenHeaders) },
  { label: 'Follows redirects and shows each hop', cell: (c) => yesNo(c.redirectHops) },
  { label: 'Keeps cookies between requests', cell: (c) => yesNo(c.cookieJar) },
  { label: 'DNS, TCP and TLS timing', cell: (c) => yesNo(c.phaseTiming) },
  { label: 'HTTP/2', cell: (c) => yesNo(c.http2) },
  { label: 'Largest request body', cell: (c) => bytes(c.maxBodyBytes) },
  { label: 'Reaches addresses on your own network', cell: (c) => yesNo(c.privateNetwork) },
  {
    label: 'Secrets',
    cell: (c, keyring) => c.runner === 'browser'
      ? 'Kept in the extension'
      : keyring === 'available' ? 'Read from this computer\u2019s keyring' : 'Not available yet: a request that needs a secret is not sent',
  },
];

/** What each runner can and cannot do, side by side, so nobody finds out after a failed Send. */
export function RunnersDrawer({ runners, onClose, onRefresh }: {
  runners: readonly WorkbenchRunnerState[];
  onClose: () => void;
  onRefresh?: () => void;
}) {
  const ready = runners.filter((r): r is WorkbenchRunnerState & { capabilities: Capabilities } => r.state === 'ready' && r.capabilities !== undefined);
  const companionReady = ready.some((r) => r.runner === 'companion');
  return (
    <Drawer
      title="Runners"
      onClose={onClose}
      footer={(
        <div className="flex w-full items-center justify-between gap-2">
          {onRefresh ? <Button variant="ghost" onClick={onRefresh}>Check again</Button> : <span />}
          <Button onClick={onClose}>Close</Button>
        </div>
      )}
    >
      <div className="flex flex-col gap-3">
        <TableWrap label="Runner capabilities">
          <Table>
            <THead>
              <Tr>
                <Th>What you can do</Th>
                {ready.map((r) => <Th key={r.runner}>{r.runner === 'browser' ? 'Browser' : 'This computer'}</Th>)}
              </Tr>
            </THead>
            <TBody>
              {CAPABILITY_ROWS.map((row) => (
                <Tr key={row.label}>
                  <Th scope="row">{row.label}</Th>
                  {ready.map((r) => <Td key={r.runner} muted>{row.cell(r.capabilities, r.keyring)}</Td>)}
                </Tr>
              ))}
            </TBody>
          </Table>
        </TableWrap>
        {!companionReady && (
          <Note>
            To send from this computer, install the Bhramastra companion and keep it running, then choose Check again.
            The steps are in the companion guide (docs/companion.md).
          </Note>
        )}
        <Note>You approve each address in the extension before anything is sent, whichever runner you choose.</Note>
      </div>
    </Drawer>
  );
}

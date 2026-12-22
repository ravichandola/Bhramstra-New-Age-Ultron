import { Card, Note, Table, TableEmpty, TableWrap, TBody, Td, Th, THead, Tr } from '@bhramastra/ui';
import { useServices } from '../../../application/services';
import { formatBytes, formatMinutes } from '../../../domain/hostedAdmin';
import { H2, LoadError, Loading } from '../../../shared/layout';
import { useLoad } from '../../../shared/useLoad';

export function UsagePanel({ workspaceId }: { workspaceId: string }) {
  const { hostedAdmin } = useServices();
  const usage = useLoad(async () => (hostedAdmin ? hostedAdmin.usage(workspaceId, 30) : []), [workspaceId]);
  return (
    <Card as="section" aria-labelledby="hosted-usage-title">
      <h2 id="hosted-usage-title" className={H2}>Usage in the last 30 days</h2>
      <Note>Nothing is billed yet. This is what cloud and scheduled runs sent, how long they ran and what they stored.</Note>
      {usage.error && <LoadError what="the usage" error={usage.error} stale={usage.stale} onRetry={() => void usage.reload()} />}
      {!usage.data && !usage.error && <Loading>Loading usage…</Loading>}
      {usage.data && (
        <TableWrap label="Usage by day">
          <Table>
            <THead><Tr><Th>Day</Th><Th align="right">Requests sent</Th><Th align="right">Run minutes</Th><Th align="right">Stored</Th></Tr></THead>
            <TBody>
              {usage.data.map((d) => (
                <Tr key={d.day} data-testid="usage-row">
                  <Th scope="row">{d.day}</Th>
                  <Td align="right">{d.sends}</Td>
                  <Td align="right">{formatMinutes(d.runSeconds)}</Td>
                  <Td align="right">{formatBytes(d.storedBytes)}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          {usage.data.length === 0 && <TableEmpty>No cloud or scheduled runs yet.</TableEmpty>}
        </TableWrap>
      )}
    </Card>
  );
}

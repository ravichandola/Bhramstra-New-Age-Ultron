import { Badge, Button, Card, EmptyState, KpiTile, Note, Table, TableWrap, TBody, Td, Th, THead, Tr } from '@bhramastra/ui';
import { AlertTriangle, CheckCircle2, Lock, Pencil } from 'lucide-react';
import { useState } from 'react';
import type { SpecRevision } from '../../domain/specHub';
import { issueTone, methodToneClass } from './specBadges';

export function SpecOverviewTab({
  revision,
  onOpenEditor,
}: {
  revision: SpecRevision;
  onOpenEditor: () => void;
}) {
  const [severityFilter, setSeverityFilter] = useState<'all' | 'error' | 'warning' | 'info'>('all');
  const { snapshot, validation } = revision;

  const visibleIssues = severityFilter === 'all'
    ? validation.issues
    : validation.issues.filter((i) => i.severity === severityFilter);

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3">
        <KpiTile label="Endpoints" value={snapshot.operations.length} />
        <KpiTile label="API Version" value={`v${snapshot.version}`} />
        <KpiTile label="Validation Errors" value={validation.errors} className={validation.errors > 0 ? 'border-danger/40' : undefined} />
        <KpiTile label="Warnings" value={validation.warnings} className={validation.warnings > 0 ? 'border-warning/40' : undefined} />
      </div>

      {validation.valid ? (
        <Note>
          <span className="flex items-center gap-2">
            <CheckCircle2 size={15} className="text-success" aria-hidden="true" />
            <span>
              Contract validation passed ({snapshot.specVersion}, revision {revision.revision}).
              {validation.warnings > 0 ? ` ${validation.warnings} warning${validation.warnings === 1 ? '' : 's'} to review below.` : ''}
            </span>
          </span>
        </Note>
      ) : (
        <Note tone="error" live="polite">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <AlertTriangle size={15} aria-hidden="true" />
              <span>
                Found {validation.errors} validation {validation.errors === 1 ? 'error' : 'errors'} in this specification.
              </span>
            </span>
            <Button size="small" onClick={onOpenEditor}>
              <Pencil size={13} aria-hidden="true" />
              Fix in editor
            </Button>
          </span>
        </Note>
      )}

      {/* Endpoints table */}
      <section className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="m-0 text-[15px] font-bold text-text">Endpoints blueprint</h2>
          {snapshot.servers.length > 0 && (
            <span className="font-mono text-[12px] text-muted">{snapshot.servers[0]}</span>
          )}
        </div>

        <TableWrap>
          <Table>
            <THead>
              <Tr>
                <Th>Method</Th>
                <Th>Path</Th>
                <Th>Summary</Th>
                <Th>Required inputs</Th>
                <Th>Responses</Th>
              </Tr>
            </THead>
            <TBody>
              {snapshot.operations.length === 0 ? (
                <Tr><Td colSpan={5} muted className="text-center">No endpoints declared yet. Add one in the Editor tab.</Td></Tr>
              ) : (
                snapshot.operations.map((op) => {
                  const reqInputs = [
                    ...op.parameters.filter((p) => p.required).map((p) => p.name),
                    ...op.requestBodyFields.filter((f) => f.required).map((f) => f.name),
                  ];
                  return (
                    <Tr key={`${op.method}:${op.pathTemplate}`}>
                      <Td>
                        <span className={`inline-flex min-w-14 items-center justify-center rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${methodToneClass(op.method)}`}>
                          {op.method}
                        </span>
                      </Td>
                      <Td>
                        <span className="flex items-center gap-1.5 font-mono text-[12.5px] font-medium text-text">
                          {op.pathTemplate}
                          {op.securityRequired && <Lock size={12} className="text-muted" aria-label="Authentication required" />}
                          {op.deprecated && <Badge tone="warning">Deprecated</Badge>}
                        </span>
                      </Td>
                      <Td className="text-muted">{op.summary ?? '—'}</Td>
                      <Td>
                        {reqInputs.length > 0 ? (
                          <span className="font-mono text-[12px] text-text">{reqInputs.join(', ')}</span>
                        ) : (
                          <span className="text-muted">None</span>
                        )}
                      </Td>
                      <Td>
                        <div className="flex flex-wrap gap-1">
                          {op.responses.map((r) => (
                            <Badge key={r.status} tone={/^2/.test(r.status) ? 'success' : /^4|^5/.test(r.status) ? 'warning' : 'neutral'}>
                              {r.status}
                            </Badge>
                          ))}
                        </div>
                      </Td>
                    </Tr>
                  );
                })
              )}
            </TBody>
          </Table>
        </TableWrap>
      </section>

      {/* Validation issues */}
      <section className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="m-0 text-[15px] font-bold text-text">Automatic validation report</h2>
          <div className="flex flex-wrap gap-1.5">
            {(['all', 'error', 'warning', 'info'] as const).map((level) => (
              <Button
                key={level}
                size="small"
                variant={severityFilter === level ? 'primary' : 'ghost'}
                onClick={() => setSeverityFilter(level)}
              >
                {level === 'all'
                  ? `All (${validation.issues.length})`
                  : level === 'error'
                    ? `Errors (${validation.errors})`
                    : level === 'warning'
                      ? `Warnings (${validation.warnings})`
                      : `Info (${validation.infos})`}
              </Button>
            ))}
          </div>
        </div>

        {visibleIssues.length === 0 ? (
          <EmptyState
            testId="spec-validation-empty"
            icon={CheckCircle2}
            title={validation.issues.length === 0 ? 'No validation issues found' : 'No issues match this filter'}
            hint={validation.issues.length === 0 ? 'Every endpoint, parameter, response, and reference passed automatic checks.' : 'Switch filter to inspect other findings.'}
          />
        ) : (
          <div className="flex flex-col gap-2">
            {visibleIssues.map((issue, idx) => (
              <Card key={`${issue.code}-${issue.location}-${idx}`} size="compact" className="flex flex-wrap items-start gap-2.5">
                <Badge tone={issueTone(issue.severity)}>{issue.severity}</Badge>
                <div className="min-w-0 flex-1">
                  <p className="m-0 text-[13px] font-medium text-text">{issue.message}</p>
                  <p className="m-0 mt-0.5 font-mono text-[11.5px] text-muted">
                    {issue.code} · {issue.location}
                  </p>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

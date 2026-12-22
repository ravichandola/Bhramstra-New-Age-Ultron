import { Badge, Button, Card, EmptyState, Field, KpiTile, Note, Select } from '@bhramastra/ui';
import { AlertOctagon, AlertTriangle, ArrowRight, CheckCircle2, GitCompareArrows, RefreshCw, ShieldAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useServices } from '../../application/services';
import type { SpecDocument } from '../../domain/specHub';
import {
  analyzeSpecImpact,
  diffSpecSnapshots,
  type ImpactCandidateRequest,
  type ImpactCandidateSuite,
} from '@bhramastra/api-core';
import { changeLabel, changeTone, methodToneClass } from './specBadges';

const MAX_SCAN_REQUESTS = 100;

export function SpecCompareImpactTab({
  workspaceId,
  spec,
  onOpenWorkbench,
}: {
  workspaceId: string;
  spec: SpecDocument;
  onOpenWorkbench: () => void;
}) {
  const { savedRequests, apiSuites } = useServices();
  const revisions = spec.revisions;
  const latestRev = revisions[revisions.length - 1]!.revision;
  const prevRev = revisions.length >= 2 ? revisions[revisions.length - 2]!.revision : latestRev;

  const [fromRevNum, setFromRevNum] = useState(prevRev);
  const [toRevNum, setToRevNum] = useState(latestRev);
  const [candidates, setCandidates] = useState<ImpactCandidateRequest[]>([]);
  const [suites, setSuites] = useState<ImpactCandidateSuite[]>([]);
  const [loadingImpact, setLoadingImpact] = useState(false);
  const [impactError, setImpactError] = useState<string | null>(null);
  const [scanTick, setScanTick] = useState(0);

  useEffect(() => {
    setFromRevNum(revisions.length >= 2 ? revisions[revisions.length - 2]!.revision : revisions[revisions.length - 1]!.revision);
    setToRevNum(revisions[revisions.length - 1]!.revision);
  }, [spec.id, revisions.length]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let stale = false;
    setLoadingImpact(true);
    setImpactError(null);

    const load = async () => {
      const tree = await savedRequests.tree(workspaceId);
      const targets = tree.requests.slice(0, MAX_SCAN_REQUESTS);
      const openedResults = await Promise.allSettled(targets.map((r) => savedRequests.open(workspaceId, r.id)));
      const loadedRequests: ImpactCandidateRequest[] = [];
      for (const res of openedResults) {
        if (res.status === 'fulfilled' && res.value.content) {
          loadedRequests.push({
            id: res.value.id,
            name: res.value.name,
            content: res.value.content,
          });
        }
      }

      const loadedSuites: ImpactCandidateSuite[] = [];
      if (apiSuites) {
        try {
          const suiteList = await apiSuites.list(workspaceId);
          const suiteResults = await Promise.allSettled(suiteList.slice(0, 50).map((s) => apiSuites.open(workspaceId, s.id)));
          for (const res of suiteResults) {
            if (res.status === 'fulfilled' && res.value.definition) {
              loadedSuites.push({
                id: res.value.id,
                name: res.value.name,
                requestIds: res.value.definition.steps.map((step) => step.requestId),
              });
            }
          }
        } catch {
          // Suites are optional for impact analysis if the migration is unavailable.
        }
      }

      if (!stale) {
        setCandidates(loadedRequests);
        setSuites(loadedSuites);
      }
    };

    load()
      .catch((err) => {
        if (!stale) setImpactError(err instanceof Error ? err.message : 'Could not scan saved requests for impact.');
      })
      .finally(() => {
        if (!stale) setLoadingImpact(false);
      });

    return () => {
      stale = true;
    };
  }, [workspaceId, savedRequests, apiSuites, scanTick]);

  const fromRev = revisions.find((r) => r.revision === fromRevNum) ?? revisions[0]!;
  const toRev = revisions.find((r) => r.revision === toRevNum) ?? revisions[revisions.length - 1]!;

  const diff = useMemo(
    () => diffSpecSnapshots(fromRev.snapshot, toRev.snapshot),
    [fromRev.snapshot, toRev.snapshot],
  );

  const impact = useMemo(
    () => analyzeSpecImpact(diff, candidates, suites),
    [diff, candidates, suites],
  );

  if (revisions.length < 2) {
    return (
      <EmptyState
        testId="spec-compare-empty"
        icon={GitCompareArrows}
        title="Save a second revision to compare versions"
        hint="Edit this specification in the Editor tab or import an updated OpenAPI file. Spec Hub will detect breaking changes, renamed fields (like userId → customerId), and impacted test cases automatically."
      />
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Revision selectors */}
      <Card size="compact" className="flex flex-wrap items-end gap-3">
        <Field label="From revision" className="min-w-[12rem] flex-1">
          <Select
            aria-label="From revision"
            value={String(fromRev.revision)}
            onChange={(e) => setFromRevNum(Number(e.target.value))}
          >
            {revisions.map((r) => (
              <option key={r.revision} value={String(r.revision)}>
                Rev {r.revision} (v{r.version}){r.note ? ` — ${r.note}` : ''}
              </option>
            ))}
          </Select>
        </Field>
        <ArrowRight size={16} className="mb-2.5 text-muted max-sm:hidden" aria-hidden="true" />
        <Field label="To revision" className="min-w-[12rem] flex-1">
          <Select
            aria-label="To revision"
            value={String(toRev.revision)}
            onChange={(e) => setToRevNum(Number(e.target.value))}
          >
            {revisions.map((r) => (
              <option key={r.revision} value={String(r.revision)}>
                Rev {r.revision} (v{r.version}){r.note ? ` — ${r.note}` : ''}
              </option>
            ))}
          </Select>
        </Field>
        <Button size="small" disabled={loadingImpact} onClick={() => setScanTick((n) => n + 1)}>
          <RefreshCw size={13} className={loadingImpact ? 'animate-spin' : ''} aria-hidden="true" />
          Re-scan tests
        </Button>
      </Card>

      {/* Summary tiles */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3">
        <KpiTile label="Breaking changes" value={diff.summary.breaking} className={diff.summary.breaking > 0 ? 'border-danger/40' : undefined} />
        <KpiTile label="Warnings" value={diff.summary.warning} className={diff.summary.warning > 0 ? 'border-warning/40' : undefined} />
        <KpiTile label="Non-breaking" value={diff.summary.nonBreaking} />
        <KpiTile label="Impacted test cases" value={impact.totalImpactedRequests} className={impact.breakingRequestCount > 0 ? 'border-danger/40' : undefined} />
      </div>

      {/* Breaking change banner */}
      {diff.summary.breaking > 0 ? (
        <Note tone="error" live="polite">
          <span className="flex items-center gap-2">
            <AlertOctagon size={15} aria-hidden="true" />
            <span>
              {diff.summary.breaking} breaking {diff.summary.breaking === 1 ? 'change' : 'changes'} detected between Rev {fromRev.revision} and Rev {toRev.revision}.
              {impact.totalImpactedRequests > 0
                ? ` ${impact.totalImpactedRequests} saved test ${impact.totalImpactedRequests === 1 ? 'case' : 'cases'} may be impacted.`
                : ''}
            </span>
          </span>
        </Note>
      ) : diff.changes.length === 0 ? (
        <Note>
          <span className="flex items-center gap-2">
            <CheckCircle2 size={15} className="text-success" aria-hidden="true" />
            <span>No contract differences found between Rev {fromRev.revision} and Rev {toRev.revision}.</span>
          </span>
        </Note>
      ) : null}

      {/* Impacted test cases */}
      <section className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="m-0 text-[15px] font-bold text-text">Impacted test cases &amp; suites</h2>
            <p className="m-0 mt-0.5 text-[12px] text-muted">
              Checked {candidates.length} saved requests and {suites.length} API suites for endpoint, body field, assertion, and extraction impact.
            </p>
          </div>
          <Button size="small" onClick={onOpenWorkbench}>Open API Workbench</Button>
        </div>

        {impactError && <Note tone="error">{impactError}</Note>}

        {impact.requests.length === 0 ? (
          <EmptyState
            testId="spec-impact-empty"
            icon={CheckCircle2}
            title={candidates.length === 0 ? 'No saved API requests to scan yet' : 'No saved test cases impacted'}
            hint={
              candidates.length === 0
                ? 'Generate test cases from the Generate Tests tab or save requests in API Workbench to automatically detect impact on spec changes.'
                : 'None of the scanned requests or assertions reference the modified endpoints or fields.'
            }
          />
        ) : (
          <div className="flex flex-col gap-2.5">
            {impact.requests.map((item) => (
              <Card key={item.requestId} size="compact" className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`inline-flex w-14 flex-none items-center justify-center rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-semibold ${methodToneClass(item.method)}`}>
                    {item.method}
                  </span>
                  <b className="text-[13.5px] text-text">{item.name}</b>
                  <Badge tone={changeTone(item.severity)}>{changeLabel(item.severity)}</Badge>
                  {item.suiteIds.length > 0 && (
                    <Badge tone="neutral">{item.suiteIds.length} {item.suiteIds.length === 1 ? 'suite' : 'suites'}</Badge>
                  )}
                </div>
                <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[12.5px] text-muted">
                  {item.reasons.map((r, idx) => (
                    <li key={`${r.changeId}-${idx}`}>{r.reason}</li>
                  ))}
                </ul>
              </Card>
            ))}

            {impact.suites.length > 0 && (
              <Card size="compact" className="flex flex-col gap-2">
                <b className="flex items-center gap-1.5 text-[13px] text-text">
                  <ShieldAlert size={14} aria-hidden="true" />
                  Impacted API suites ({impact.suites.length})
                </b>
                <div className="flex flex-wrap gap-2">
                  {impact.suites.map((suite) => (
                    <Badge key={suite.suiteId} tone={changeTone(suite.severity)}>
                      {suite.name} ({suite.impactedRequestIds.length})
                    </Badge>
                  ))}
                </div>
              </Card>
            )}
          </div>
        )}
      </section>

      {/* Semantic Diff List */}
      <section className="flex flex-col gap-2.5">
        <h2 className="m-0 text-[15px] font-bold text-text">API version diff ({diff.changes.length})</h2>
        {diff.changes.length === 0 ? (
          <p className="m-0 text-[13px] text-muted">Both revisions declare identical endpoints, fields, parameters, and responses.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {diff.changes.map((change) => (
              <Card key={change.id} size="compact" className="flex flex-wrap items-start gap-2.5">
                <Badge tone={changeTone(change.severity)}>
                  {change.severity === 'breaking' && <AlertTriangle size={11} aria-hidden="true" />}
                  {changeLabel(change.severity)}
                </Badge>
                <span className={`inline-flex w-14 flex-none items-center justify-center rounded border px-1 py-0.5 font-mono text-[10.5px] font-semibold ${methodToneClass(change.method)}`}>
                  {change.method}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="m-0 text-[13px] font-medium text-text">{change.summary}</p>
                  <p className="m-0 mt-0.5 font-mono text-[11.5px] text-muted">
                    {change.pathTemplate}
                    {change.oldName && change.newName ? ` · ${change.oldName} → ${change.newName}` : ''}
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

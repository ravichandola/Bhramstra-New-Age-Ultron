import { Badge, Card, Note } from '@bhramastra/ui';
import type { PublishedSnapshot } from '../../domain/testCase';
import { computeRevisionDiff } from '../../domain/testCaseDiff';
import { H3 } from '../../shared/layout';

/** Shows what changed in this revision compared to the currently approved version. */
export function RevisionDiffCard({
  published,
  current,
}: {
  published: PublishedSnapshot;
  current: Parameters<typeof computeRevisionDiff>[1];
}) {
  const diffs = computeRevisionDiff(published, current);

  return (
    <Card as="section" data-testid="revision-diff-card" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className={H3}>Changes since approved revision {published.revision}</h3>
        <Badge tone="accent">{diffs.length} {diffs.length === 1 ? 'change' : 'changes'}</Badge>
      </div>
      <p className="m-0 text-[12.5px] text-muted">
        Suites continue to run the approved revision until this revision is approved.
      </p>
      {diffs.length === 0 ? (
        <Note>No changes detected.</Note>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {diffs.map((d) => (
            <li key={d.key} className="flex flex-wrap items-center gap-2 rounded-[var(--radius-btn)] border border-line/70 px-3 py-2 text-[13px]">
              <Badge tone={d.tone}>{d.label}</Badge>
              <span className="text-muted">{d.detail}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

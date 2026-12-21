import { Button, Note } from '@bhramastra/ui';
import type { SavedRequestContent } from '@bhramastra/api-contracts';
import { describeChange, diffContent } from '../../domain/requestDiff';
import type { OpenedRequest } from '../../domain/savedRequests';

const SHOWN = 6;

/** Shown when a save found a newer revision: what they changed, and three ways forward. */
export function SaveConflictNote({ theirs, base, busy, onLoadTheirs, onKeepMine, onSaveCopy }: {
  theirs: OpenedRequest;
  /** What this draft was opened from. */
  base: SavedRequestContent | null;
  busy: boolean;
  onLoadTheirs: () => void;
  onKeepMine: () => void;
  onSaveCopy: () => void;
}) {
  const changes = base && theirs.content ? diffContent(base, theirs.content).map(describeChange) : [];
  return (
    <Note tone="error" live="assertive">
      <div className="flex flex-col gap-2">
        <strong>
          {theirs.createdByName ?? 'Someone'} saved a newer version of this request first (revision {theirs.revision}).
        </strong>
        {changes.length > 0 && (
          <ul className="m-0 list-disc pl-5" aria-label="What changed in their version">
            {changes.slice(0, SHOWN).map((line) => <li key={line}>{line}</li>)}
            {changes.length > SHOWN && <li>and {changes.length - SHOWN} more</li>}
          </ul>
        )}
        {!theirs.content && <span>Their version was saved by a newer Console, so it cannot be shown here.</span>}
        <div className="flex flex-wrap gap-2">
          <Button size="small" disabled={busy || !theirs.content} onClick={onLoadTheirs}>Load their version</Button>
          <Button size="small" disabled={busy} onClick={onKeepMine}>Save mine as new revision</Button>
          <Button size="small" disabled={busy} onClick={onSaveCopy}>Save mine as a copy</Button>
        </div>
        <span>Loading their version replaces your edits. Saving yours keeps theirs in the history.</span>
      </div>
    </Note>
  );
}

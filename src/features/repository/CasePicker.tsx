import { Button } from '@bhramastra/ui';
import { PlusCircle } from 'lucide-react';
import { useEffect, useState } from 'react';

export interface Candidate {
  id: string;
  title: string;
  steps: number;
  /** Why this test case cannot be added, shown instead of a checkbox. */
  blocked?: string;
}

interface Props {
  kind: 'manual' | 'automation';
  scopeKey?: string;
  candidates: Candidate[];
  disabled?: boolean;
  onAdd: (ids: string[]) => Promise<void>;
}

/** Authorized test cases that are not in the suite yet. Tick some and add them together. */
export function CasePicker({ kind, scopeKey, candidates, disabled, onAdd }: Props) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const addable = candidates.filter((c) => !c.blocked);
  const addableIds = new Set(addable.map((c) => c.id));
  const selectedIds = [...picked].filter((id) => addableIds.has(id));
  useEffect(() => setPicked(new Set()), [scopeKey]);
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <details className="rounded-[var(--radius-btn)] border border-line bg-bg/40" data-testid={`${kind}-add`}>
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center px-3 text-[12.5px] font-semibold text-accent-text">
        <PlusCircle size={14} className="mr-1.5 shrink-0" aria-hidden="true" />
        Add test cases ({addable.length} available)
      </summary>
      <div className="flex flex-col gap-2 border-t border-line p-3">
        {candidates.length === 0 ? (
          <p className="m-0 text-[12.5px] text-muted" data-testid={`${kind}-add-empty`}>
            No authorized test cases to add. Authorize test cases in Review and they appear here.
          </p>
        ) : (
          <>
            <ul className="m-0 flex max-h-56 list-none flex-col gap-1 overflow-y-auto p-0">
              {candidates.map((c) => (
                <li key={c.id} className="text-[13px]">
                  <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-[var(--radius-btn)] px-2 py-1 hover:bg-card">
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-[var(--accent)]"
                      aria-label={`Select ${c.title}`}
                      data-testid={`${kind}-pick-${c.id}`}
                      disabled={disabled || !!c.blocked}
                      checked={picked.has(c.id) && addableIds.has(c.id)}
                      onChange={() => toggle(c.id)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-text [overflow-wrap:anywhere]" title={c.title}>{c.title}</span>
                      <span className="block text-[11.5px] text-muted">{c.blocked ?? `${c.steps} ${c.steps === 1 ? 'step' : 'steps'}`}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Button
                className="min-h-[44px]"
                data-testid={`${kind}-pick-all`}
                disabled={disabled || addable.length === 0}
                onClick={() => setPicked(selectedIds.length === addable.length ? new Set() : new Set(addable.map((c) => c.id)))}
              >
                {selectedIds.length === addable.length && addable.length > 0 ? 'Clear' : 'Select all'}
              </Button>
              <Button
                className="min-h-[44px] flex-1"
                data-testid={`${kind}-add-selected`}
                disabled={disabled || selectedIds.length === 0}
                onClick={() => void onAdd(selectedIds).then(() => setPicked(new Set()))}
              >
                Add selected ({selectedIds.length})
              </Button>
            </div>
          </>
        )}
      </div>
    </details>
  );
}

import { PlusCircle } from 'lucide-react';
import { useState } from 'react';
import { smallBtn } from './ui';

export interface Candidate {
  id: string;
  title: string;
  steps: number;
  /** Why this test case cannot be added, shown instead of a checkbox. */
  blocked?: string;
}

interface Props {
  kind: 'manual' | 'automation';
  candidates: Candidate[];
  disabled?: boolean;
  onAdd: (ids: string[]) => Promise<void>;
}

/** Authorized test cases that are not in the suite yet. Tick some and add them together. */
export function CasePicker({ kind, candidates, disabled, onAdd }: Props) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const addable = candidates.filter((c) => !c.blocked);
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <details className="rounded-[var(--radius-btn)] border border-line bg-bg/40" data-testid={`${kind}-add`}>
      <summary className="cursor-pointer list-none px-3 py-2.5 text-[12.5px] font-semibold text-text">
        <PlusCircle size={14} className="mr-1.5 inline text-accent-text" aria-hidden="true" />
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
                <li key={c.id} className="flex items-start gap-2.5 py-1 text-[13px]">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]"
                    aria-label={`Select ${c.title}`}
                    data-testid={`${kind}-pick-${c.id}`}
                    disabled={disabled || !!c.blocked}
                    checked={picked.has(c.id)}
                    onChange={() => toggle(c.id)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-text" title={c.title}>{c.title}</span>
                    <span className="block text-[11.5px] text-muted">{c.blocked ?? `${c.steps} ${c.steps === 1 ? 'step' : 'steps'}`}</span>
                  </span>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <button
                type="button"
                className={smallBtn}
                data-testid={`${kind}-pick-all`}
                disabled={disabled || addable.length === 0}
                onClick={() => setPicked(picked.size === addable.length ? new Set() : new Set(addable.map((c) => c.id)))}
              >
                {picked.size === addable.length && addable.length > 0 ? 'Clear' : 'Select all'}
              </button>
              <button
                type="button"
                className={`${smallBtn} flex-1`}
                data-testid={`${kind}-add-selected`}
                disabled={disabled || picked.size === 0}
                onClick={() => void onAdd([...picked]).then(() => setPicked(new Set()))}
              >
                Add selected ({picked.size})
              </button>
            </div>
          </>
        )}
      </div>
    </details>
  );
}

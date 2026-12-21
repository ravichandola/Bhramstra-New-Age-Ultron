import { Trash2 } from 'lucide-react';
import { useId } from 'react';

export interface RequestRow {
  id: number;
  key: string;
  value: string;
  enabled: boolean;
}

interface RequestRowsProps {
  title: string;
  item: string;
  rows: RequestRow[];
  onChange: (rows: RequestRow[]) => void;
  onAdd: () => void;
  toggleRows?: boolean;
}

/** Minimalist hairline key-value editor matching the Obsidian IDE mockup. */
export function RequestRows({ title, item, rows, onChange, onAdd, toggleRows = true }: RequestRowsProps) {
  const headingId = useId();
  const change = (id: number, patch: Partial<Pick<RequestRow, 'key' | 'value' | 'enabled'>>) => {
    onChange(rows.map((row) => row.id === id ? { ...row, ...patch } : row));
  };

  return (
    <fieldset aria-labelledby={headingId} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
      <div className="mb-1 flex items-center justify-between gap-2">
        <span id={headingId} className="text-[11px] font-semibold uppercase tracking-wider text-wb-dim">{title}</span>
        <button
          type="button"
          onClick={onAdd}
          className="rounded-md border-0 bg-transparent px-2 py-1 text-[12px] font-medium text-wb-muted transition hover:bg-wb-elevated hover:text-wb-accent-soft"
        >
          + Add Row
          <span className="sr-only"> ({item})</span>
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="m-0 rounded-xl border border-dashed border-wb-line px-3 py-6 text-center text-[12px] text-wb-dim">
          No {title.toLowerCase()} yet. Click <strong className="text-wb-muted">+ Add Row</strong> to add one.
        </p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {rows.map((row, index) => {
            const label = `${item} ${index + 1}`;
            return (
              <div
                key={row.id}
                className="group flex items-center gap-2 rounded-xl border border-wb-line bg-wb-panel/70 p-1.5 transition hover:border-wb-line-strong focus-within:border-wb-accent/45"
              >
                {toggleRows && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={row.enabled}
                    aria-label={`Enable ${label}`}
                    onClick={() => change(row.id, { enabled: !row.enabled })}
                    className={`relative ml-1 flex h-4 w-7 flex-none items-center rounded-full border-0 p-0.5 transition ${row.enabled ? 'bg-wb-accent' : 'bg-wb-line-strong'}`}
                  >
                    <span
                      className={`size-3 rounded-full bg-wb-on-accent transition-transform ${row.enabled ? 'translate-x-3' : 'translate-x-0'}`}
                    />
                  </button>
                )}
                <input
                  type="text"
                  aria-label={`${label} name`}
                  value={row.key}
                  placeholder="Key"
                  onChange={(event) => change(row.id, { key: event.target.value })}
                  className="min-w-0 flex-1 border-0 border-r border-wb-line bg-transparent px-2 py-1 font-mono text-[12px] text-wb-text outline-none placeholder:text-wb-dim"
                />
                <input
                  type="text"
                  aria-label={`${label} value`}
                  value={row.value}
                  placeholder="Value"
                  autoComplete="off"
                  onChange={(event) => change(row.id, { value: event.target.value })}
                  className="min-w-0 flex-1 border-0 bg-transparent px-2 py-1 font-mono text-[12px] text-wb-muted outline-none placeholder:text-wb-dim focus:text-wb-text"
                />
                <button
                  type="button"
                  aria-label={`Remove ${label}`}
                  title="Delete"
                  onClick={() => onChange(rows.filter((entry) => entry.id !== row.id))}
                  className="flex size-7 flex-none items-center justify-center rounded-lg border-0 bg-transparent text-wb-dim opacity-60 transition hover:bg-wb-method-delete/12 hover:text-wb-method-delete focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                >
                  <Trash2 size={14} aria-hidden="true" />
                  <span className="sr-only">Remove</span>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}

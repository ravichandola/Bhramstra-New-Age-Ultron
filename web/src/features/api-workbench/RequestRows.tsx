import { Trash2 } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';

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
  /** Optional hook to append a row with a draft-unique ID when typing in the starter row. */
  onQuickAdd?: (patch: Partial<Pick<RequestRow, 'key' | 'value'>>) => number;
  toggleRows?: boolean;
}

/** Instant-editable Obsidian card table with an always-ready ghost starter row and continuous focus handoff. */
export function RequestRows({ title, item, rows, onChange, onAdd, onQuickAdd, toggleRows = true }: RequestRowsProps) {
  const headingId = useId();
  const inputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const pendingFocusRef = useRef<{ id: number; field: 'key' | 'value' } | null>(null);

  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    const el = inputRefs.current.get(`${pending.id}:${pending.field}`);
    if (!el) return;
    pendingFocusRef.current = null;
    el.focus();
    const len = el.value.length;
    el.setSelectionRange(len, len);
  }, [rows]);

  const setInputRef = (id: number, field: 'key' | 'value') => (el: HTMLInputElement | null) => {
    const mapKey = `${id}:${field}`;
    if (el) inputRefs.current.set(mapKey, el);
    else inputRefs.current.delete(mapKey);
  };

  const change = (id: number, patch: Partial<Pick<RequestRow, 'key' | 'value' | 'enabled'>>) => {
    onChange(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const promoteGhost = (field: 'key' | 'value', nextValue: string) => {
    if (!nextValue) return;
    const patch = field === 'key' ? { key: nextValue } : { value: nextValue };
    if (onQuickAdd) {
      const createdId = onQuickAdd(patch);
      pendingFocusRef.current = { id: createdId, field };
      return;
    }
    const nextId = rows.reduce((max, r) => Math.max(max, r.id), 0) + 1;
    pendingFocusRef.current = { id: nextId, field };
    onChange([...rows, { id: nextId, key: '', value: '', enabled: true, ...patch }]);
  };

  const gridCols = toggleRows
    ? 'grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)_2rem]'
    : 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2rem]';

  return (
    <fieldset aria-labelledby={headingId} className="m-0 flex min-w-0 flex-col gap-2.5 border-0 p-0">
      <div className="flex items-center justify-between gap-2">
        <span id={headingId} className="text-[11px] font-semibold uppercase tracking-wider text-wb-dim">
          {title}
        </span>
        <button
          type="button"
          onClick={onAdd}
          className="rounded-md border border-wb-line bg-wb-elevated/70 px-2.5 py-1 text-[11.5px] font-medium text-wb-muted transition hover:border-wb-line-strong hover:bg-wb-elevated hover:text-wb-accent-soft"
        >
          + Add Row
          <span className="sr-only"> ({item})</span>
        </button>
      </div>

      <div className="wb-glass-bar overflow-hidden rounded-xl border border-wb-line bg-wb-panel/65">
        {/* Column headers */}
        <div className={`grid ${gridCols} items-center gap-2 border-b border-wb-line bg-wb-elevated/45 px-3 py-2 font-mono text-[10px] font-semibold uppercase tracking-wider text-wb-dim`}>
          {toggleRows && <span aria-hidden="true" />}
          <span>Key</span>
          <span>Value</span>
          <span className="sr-only">Actions</span>
        </div>

        <div className="divide-y divide-wb-line/60">
          {rows.map((row, index) => {
            const label = `${item} ${index + 1}`;
            return (
              <div
                key={row.id}
                className={`group grid ${gridCols} items-center gap-2 px-3 py-1.5 transition hover:bg-wb-elevated/45 focus-within:bg-wb-elevated/60`}
              >
                {toggleRows && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={row.enabled}
                    aria-label={`Enable ${label}`}
                    onClick={() => change(row.id, { enabled: !row.enabled })}
                    className={`relative flex h-4 w-7 flex-none items-center rounded-full border-0 p-0.5 transition ${
                      row.enabled ? 'bg-wb-accent wb-dot-accent-glow' : 'bg-wb-line-strong'
                    }`}
                  >
                    <span
                      className={`size-3 rounded-full bg-wb-on-accent transition-transform ${
                        row.enabled ? 'translate-x-3' : 'translate-x-0'
                      }`}
                    />
                  </button>
                )}
                <input
                  ref={setInputRef(row.id, 'key')}
                  type="text"
                  aria-label={`${label} name`}
                  value={row.key}
                  placeholder="key"
                  onChange={(event) => change(row.id, { key: event.target.value })}
                  className="min-w-0 border-0 border-r border-wb-line/70 bg-transparent py-1 pr-2 font-mono text-[12px] text-wb-text outline-none placeholder:text-wb-dim/65"
                />
                <input
                  ref={setInputRef(row.id, 'value')}
                  type="text"
                  aria-label={`${label} value`}
                  value={row.value}
                  placeholder="value"
                  autoComplete="off"
                  onChange={(event) => change(row.id, { value: event.target.value })}
                  className="min-w-0 border-0 bg-transparent py-1 font-mono text-[12px] text-wb-muted outline-none placeholder:text-wb-dim/65 focus:text-wb-text"
                />
                <button
                  type="button"
                  aria-label={`Remove ${label}`}
                  title="Delete"
                  onClick={() => onChange(rows.filter((entry) => entry.id !== row.id))}
                  className="flex size-7 items-center justify-center rounded-lg border-0 bg-transparent text-wb-dim opacity-60 transition hover:bg-wb-method-delete/12 hover:text-wb-method-delete focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                >
                  <Trash2 size={13} aria-hidden="true" />
                  <span className="sr-only">Remove</span>
                </button>
              </div>
            );
          })}

          {/* Always-ready ghost starter row — start typing without clicking + Add Row */}
          <div className={`grid ${gridCols} items-center gap-2 px-3 py-1.5 opacity-75 transition focus-within:bg-wb-elevated/45 focus-within:opacity-100`}>
            {toggleRows && <span className="h-4 w-7 rounded-full border border-wb-line-strong/80" aria-hidden="true" />}
            <input
              type="text"
              aria-label={`New ${item} name`}
              value=""
              placeholder="key"
              onChange={(event) => promoteGhost('key', event.target.value)}
              className="min-w-0 border-0 border-r border-wb-line/60 bg-transparent py-1 pr-2 font-mono text-[12px] text-wb-text outline-none placeholder:text-wb-dim/80"
            />
            <input
              type="text"
              aria-label={`New ${item} value`}
              value=""
              placeholder="value"
              autoComplete="off"
              onChange={(event) => promoteGhost('value', event.target.value)}
              className="min-w-0 border-0 bg-transparent py-1 font-mono text-[12px] text-wb-muted outline-none placeholder:text-wb-dim/80"
            />
            <span aria-hidden="true" />
          </div>
        </div>
      </div>
    </fieldset>
  );
}

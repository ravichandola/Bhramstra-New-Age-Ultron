import { ArrowLeft, ArrowRight, Plus, Save, Search, Terminal, Upload, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { SavedTree } from '../../domain/savedRequests';
import { methodBadgeClass, requestNameIncludesMethod, stripLeadingMethodPrefix } from './workbenchFormat';

interface PaletteItem {
  id: string;
  label: string;
  detail: string;
  method?: string;
  run: () => void;
}

/** Keyboard-first Obsidian command palette (Cmd/Ctrl+K) built on the native modal `<dialog>`. */
export function CommandPalette({ open, tree, onClose, onOpenRequest, onNewRequest, onSave, onImport, onCopyCurl, onCloseTab, onNextTab, onPrevTab }: {
  open: boolean;
  tree: SavedTree | null;
  onClose: () => void;
  onOpenRequest: (id: string) => void;
  onNewRequest: () => void;
  onSave: () => void;
  onImport?: () => void;
  onCopyCurl?: () => void;
  onCloseTab?: () => void;
  onNextTab?: () => void;
  onPrevTab?: () => void;
}) {
  const titleId = useId();
  const listboxId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const optionRefs = useRef<Array<HTMLLIElement | null>>([]);
  const pressedOutsideRef = useRef(false);
  const inputSourceRef = useRef<'keyboard' | 'pointer'>('keyboard');
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      setQuery('');
      setActiveIndex(0);
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  const folderNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const folder of tree?.folders ?? []) map.set(folder.id, folder.name);
    return map;
  }, [tree]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const actions: PaletteItem[] = [
      { id: 'action:new', label: 'New request', detail: 'Open a new tab (⌘T)', run: onNewRequest },
      { id: 'action:save', label: 'Save request', detail: 'Save current draft (⌘S)', run: onSave },
      ...(onCopyCurl ? [{ id: 'action:copy-curl', label: 'Copy as cURL', detail: 'Copy POSIX command with secret placeholders', run: onCopyCurl }] : []),
      ...(onCloseTab ? [{ id: 'action:close-tab', label: 'Close tab', detail: 'Close the active tab (⌘W)', run: onCloseTab }] : []),
      ...(onNextTab ? [{ id: 'action:next-tab', label: 'Next tab', detail: 'Switch tab (Ctrl+Tab)', run: onNextTab }] : []),
      ...(onPrevTab ? [{ id: 'action:prev-tab', label: 'Previous tab', detail: 'Switch tab (Ctrl+Shift+Tab)', run: onPrevTab }] : []),
      ...(onImport ? [{ id: 'action:import', label: 'Import OpenAPI, Postman or cURL…', detail: 'Preview before saving', run: onImport }] : []),
    ];
    const requests: PaletteItem[] = (tree?.requests ?? []).map((request) => ({
      id: `req:${request.id}`,
      label: request.name,
      detail: folderNames.get(request.folderId) ?? 'Saved request',
      method: request.method,
      run: () => onOpenRequest(request.id),
    }));
    const all = [...requests, ...actions];
    if (!q) return all;
    return all.filter((item) =>
      item.label.toLowerCase().includes(q) ||
      item.detail.toLowerCase().includes(q) ||
      (item.method?.toLowerCase().includes(q) ?? false)
    );
  }, [query, tree, folderNames, onNewRequest, onSave, onOpenRequest, onImport, onCopyCurl, onCloseTab, onNextTab, onPrevTab]);

  const safeIndex = items.length > 0 ? Math.min(activeIndex, items.length - 1) : -1;
  const activeOptionId = safeIndex >= 0 ? `${listboxId}-opt-${safeIndex}` : undefined;

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open || safeIndex < 0 || inputSourceRef.current !== 'keyboard') return;
    optionRefs.current[safeIndex]?.scrollIntoView?.({ block: 'nearest' });
  }, [open, safeIndex, items.length]);

  const runItem = (item: PaletteItem | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      inputSourceRef.current = 'keyboard';
      setActiveIndex((idx) => (items.length ? (idx + 1) % items.length : 0));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      inputSourceRef.current = 'keyboard';
      setActiveIndex((idx) => (items.length ? (idx - 1 + items.length) % items.length : 0));
    } else if (event.key === 'Enter' && items.length > 0) {
      event.preventDefault();
      runItem(items[safeIndex] ?? items[0]);
    }
  };

  const isOutside = (event: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={(event) => {
        event.currentTarget.returnValue = '';
        onClose();
      }}
      onPointerDown={(event) => {
        pressedOutsideRef.current = isOutside(event);
      }}
      onPointerUp={(event) => {
        if (pressedOutsideRef.current && isOutside(event)) event.currentTarget.close();
      }}
      className="wb-glass-bar m-auto mt-[14vh] w-[min(92vw,32rem)] overflow-hidden rounded-2xl border border-wb-line bg-wb-panel p-0 text-wb-text backdrop:bg-scrim backdrop:backdrop-blur-xs"
    >
      <h1 id={titleId} className="sr-only">Search requests and commands</h1>
      <div className="flex items-center gap-2.5 border-b border-wb-line px-4 py-3">
        <Search size={16} className="flex-none text-wb-muted" aria-hidden="true" />
        <input
          type="search"
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeOptionId}
          aria-label="Search requests or commands"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onInputKeyDown}
          placeholder="Jump to request or run command..."
          className="min-w-0 flex-1 border-0 bg-transparent text-[13.5px] text-wb-text outline-none placeholder:text-wb-dim"
        />
        <kbd className="flex-none rounded border border-wb-line bg-wb-elevated px-1.5 py-0.5 font-mono text-[10px] text-wb-muted">ESC</kbd>
      </div>
      <ul id={listboxId} role="listbox" aria-label="Matching requests and commands" className="wb-scroll m-0 max-h-72 list-none overflow-y-auto p-2">
        {items.length === 0 ? (
          <li role="presentation" className="px-3 py-6 text-center text-[12px] text-wb-dim">No matching requests or commands.</li>
        ) : (
          items.map((item, index) => {
            const active = index === safeIndex;
            return (
              <li
                key={item.id}
                ref={(el) => { optionRefs.current[index] = el; }}
                id={`${listboxId}-opt-${index}`}
                role="option"
                aria-selected={active}
                onMouseEnter={() => {
                  inputSourceRef.current = 'pointer';
                  setActiveIndex(index);
                }}
                onClick={() => runItem(item)}
                className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-wb-elevated aria-[selected=true]:bg-wb-elevated"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  {item.method ? (
                    <span className={`inline-flex w-12 flex-none items-center justify-center rounded px-1 py-0.5 font-mono text-[9px] font-semibold leading-tight tracking-tight ${methodBadgeClass(item.method)}`}>
                      {item.method}
                    </span>
                  ) : item.id === 'action:save' ? (
                    <Save size={14} className="flex-none text-wb-accent-soft" aria-hidden="true" />
                  ) : item.id === 'action:import' ? (
                    <Upload size={14} className="flex-none text-wb-accent-soft" aria-hidden="true" />
                  ) : item.id === 'action:copy-curl' ? (
                    <Terminal size={14} className="flex-none text-wb-accent-soft" aria-hidden="true" />
                  ) : item.id === 'action:close-tab' ? (
                    <X size={14} className="flex-none text-wb-accent-soft" aria-hidden="true" />
                  ) : item.id === 'action:next-tab' ? (
                    <ArrowRight size={14} className="flex-none text-wb-accent-soft" aria-hidden="true" />
                  ) : item.id === 'action:prev-tab' ? (
                    <ArrowLeft size={14} className="flex-none text-wb-accent-soft" aria-hidden="true" />
                  ) : (
                    <Plus size={14} className="flex-none text-wb-accent-soft" aria-hidden="true" />
                  )}
                  <span className={`min-w-0 truncate font-medium text-wb-text ${item.method && requestNameIncludesMethod(item.label, item.method) ? 'font-mono text-[12px]' : 'text-[12.5px]'}`}>
                    {item.method ? stripLeadingMethodPrefix(item.label, item.method) : item.label}
                  </span>
                </span>
                <span className="flex-none text-[10.5px] text-wb-dim">{item.detail}</span>
              </li>
            );
          })
        )}
      </ul>
    </dialog>
  );
}

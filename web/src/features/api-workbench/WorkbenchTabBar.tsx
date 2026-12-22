import { Menu, MenuContent, MenuItem, MenuTrigger } from '@bhramastra/ui';
import { ChevronDown, Plus, X } from 'lucide-react';
import { useRef, type KeyboardEvent } from 'react';
import type { WorkbenchTab } from '../../application/workbenchTabs';
import type { Draft } from './draftRequest';
import { methodBadgeClass, methodTextClass, stripLeadingMethodPrefix } from './workbenchFormat';

/** Horizontal open-requests tab strip with keyboard navigation, dirty/conflict indicators, and an overflow menu. */
export function WorkbenchTabBar({ tabs, activeId, onSelect, onClose, onNew }: {
  tabs: readonly WorkbenchTab<Draft>[];
  activeId: string;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onNew: () => void;
}) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft' && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const nextIndex = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? tabs.length - 1
        : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    const nextTab = tabs[nextIndex];
    if (!nextTab) return;
    onSelect(nextTab.id);
    tabRefs.current[nextIndex]?.focus();
  };

  return (
    <div className="flex h-9 flex-none items-center border-b border-wb-line bg-wb-panel/60 px-2">
      <div
        role="tablist"
        aria-label="Open requests"
        className="wb-scroll flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
      >
        {tabs.map((tab, index) => {
          const selected = tab.id === activeId;
          const statusTitle = tab.deletedElsewhere
            ? 'Deleted by someone else (opened as unsaved copy)'
            : tab.changedElsewhere
              ? 'Changed by someone else (save to review conflict)'
              : tab.dirty
                ? 'Unsaved changes'
                : undefined;
          return (
            <div
              key={tab.id}
              className={`group relative flex h-7 max-w-[13rem] flex-none items-center rounded-md border text-[11.5px] transition ${
                selected
                  ? 'border-wb-line-strong bg-wb-elevated text-wb-text after:absolute after:inset-x-2 after:-bottom-[5px] after:h-[2px] after:rounded-full after:bg-wb-accent'
                  : 'border-transparent bg-transparent text-wb-muted hover:bg-wb-elevated/60 hover:text-wb-text'
              }`}
            >
              <button
                ref={(el) => { tabRefs.current[index] = el; }}
                type="button"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                title={statusTitle ? `${tab.title} — ${statusTitle}` : tab.title}
                onKeyDown={(event) => onTabKeyDown(event, index)}
                onClick={() => onSelect(tab.id)}
                className="flex h-full min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent pl-2 pr-1 text-left text-inherit outline-none focus-visible:ring-1 focus-visible:ring-wb-accent/55"
              >
                <span className={`flex-none rounded px-1 py-px font-mono text-[9.5px] font-semibold ${methodBadgeClass(tab.draft.method)}`}>
                  {tab.draft.method.toUpperCase()}
                </span>
                <span className="min-w-0 truncate">{stripLeadingMethodPrefix(tab.title, tab.draft.method)}</span>
                {(tab.dirty || tab.changedElsewhere || tab.deletedElsewhere) && (
                  <span
                    aria-label={statusTitle}
                    className={`size-1.5 flex-none rounded-full ${tab.deletedElsewhere ? 'bg-wb-method-delete' : 'bg-wb-method-post'
                      }`}
                  />
                )}
              </button>
              <button
                type="button"
                aria-label={`Close ${tab.title}`}
                title={`Close ${tab.title}`}
                onClick={() => onClose(tab.id)}
                className="mr-0.5 flex size-5 flex-none items-center justify-center rounded border-0 bg-transparent p-0 text-wb-dim opacity-70 transition hover:bg-wb-hover hover:text-wb-text focus-visible:opacity-100"
              >
                <X size={11} aria-hidden="true" />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          aria-label="New tab"
          title="New tab (⌘T)"
          onClick={onNew}
          className="ml-0.5 flex size-7 flex-none items-center justify-center rounded-md border-0 bg-transparent text-wb-muted transition hover:bg-wb-hover hover:text-wb-text"
        >
          <Plus size={14} aria-hidden="true" />
        </button>
      </div>

      {tabs.length > 1 && (
        <div className="ml-1 flex flex-none items-center border-l border-wb-line pl-1">
          <Menu>
            <MenuTrigger asChild>
              <button
                type="button"
                aria-label="All open tabs"
                title="All open tabs"
                className="flex size-7 items-center justify-center rounded-md border-0 bg-transparent text-wb-muted transition hover:bg-wb-hover hover:text-wb-text"
              >
                <ChevronDown size={13} aria-hidden="true" />
              </button>
            </MenuTrigger>
            <MenuContent>
              {tabs.map((tab) => (
                <MenuItem key={tab.id} onSelect={() => onSelect(tab.id)}>
                  <span className="flex min-w-0 items-center gap-2">
                    <span className={`font-mono text-[9.5px] font-semibold ${methodTextClass(tab.draft.method)}`}>
                      {tab.draft.method.toUpperCase()}
                    </span>
                    <span className="max-w-[14rem] truncate">{stripLeadingMethodPrefix(tab.title, tab.draft.method)}</span>
                    {tab.dirty && <span className="size-1.5 flex-none rounded-full bg-wb-method-post" aria-hidden="true" />}
                  </span>
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        </div>
      )}
    </div>
  );
}

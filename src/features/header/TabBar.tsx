import { type KeyboardEvent, useRef } from 'react';
import type { LucideIcon } from 'lucide-react';

interface TabItem<Id extends string> {
  id: Id;
  label: string;
  icon?: LucideIcon;
}

interface TabBarProps<Id extends string> {
  label: string;
  tabs: readonly TabItem<Id>[];
  selected: Id;
  onSelect: (id: Id) => void;
  compact?: boolean;
}

export function TabBar<Id extends string>({
  label, tabs, selected, onSelect, compact = false,
}: TabBarProps<Id>) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = tabs.findIndex((tab) => tab.id === selected);
    let nextIndex: number;
    switch (event.key) {
      case 'ArrowRight': nextIndex = (index + 1) % tabs.length; break;
      case 'ArrowLeft': nextIndex = (index - 1 + tabs.length) % tabs.length; break;
      case 'Home': nextIndex = 0; break;
      case 'End': nextIndex = tabs.length - 1; break;
      default: return;
    }

    const target = tabs[nextIndex];
    if (!target) return;
    event.preventDefault();
    onSelect(target.id);
    tabRefs.current[nextIndex]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label={label}
      onKeyDown={handleKeyDown}
      className={compact
        ? 'theme-surface flex shrink-0 items-center gap-5 border-b border-line bg-bg px-5'
        : `theme-surface mx-3 my-2 grid shrink-0 ${
            tabs.length === 4 ? 'grid-cols-4' : tabs.length === 2 ? 'grid-cols-2' : 'grid-cols-3'
          } gap-1 rounded-[var(--radius-card)] border border-line bg-card p-1`}
    >
      {tabs.map((tab, index) => {
        const active = selected === tab.id;
        const Icon = tab.icon;
        return (
          <button
            key={tab.id}
            ref={(element) => { tabRefs.current[index] = element; }}
            id={`tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={active ? `panel-${tab.id}` : undefined}
            tabIndex={active ? 0 : -1}
            data-testid={`tab-${tab.id}`}
            onClick={() => onSelect(tab.id)}
            className={compact
              ? `theme-surface flex min-h-[40px] items-center text-[13px] hover:text-text ${active ? 'font-semibold text-accent-text' : 'text-muted'}`
              : `theme-surface flex min-h-[44px] min-w-0 items-center justify-center gap-1 rounded-[var(--radius-btn)] px-1 text-[12px] font-semibold after:hidden ${active ? 'bg-accent text-accent-ink' : 'text-muted hover:bg-bg hover:text-text'}`}
          >
            {Icon && <Icon size={14} className="shrink-0" aria-hidden="true" />}
            <span className="truncate">{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}

import { type KeyboardEvent, useRef } from 'react';
import { useSessionStore } from '../../store/useSessionStore';
import type { TabId } from '../../types/session';

interface TabItem {
  id: TabId;
  label: string;
}

const TABS: TabItem[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'actions', label: 'Actions' },
  { id: 'metrics', label: 'Metrics' },
  { id: 'export', label: 'Export' },
  { id: 'scan', label: 'Scan' },
];

export function TabBar() {
  const activeTab = useSessionStore((state) => state.activeTab);
  const setActiveTab = useSessionStore((state) => state.setActiveTab);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = TABS.findIndex((t) => t.id === activeTab);
    if (currentIndex === -1) return;

    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + TABS.length) % TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = TABS.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    const target = TABS[nextIndex];
    if (target) {
      setActiveTab(target.id);
      tabRefs.current[nextIndex]?.focus();
    }
  };

  return (
    <nav aria-label="Panel sections" className="theme-surface shrink-0 border-b border-line bg-bg px-3">
      <div
        role="tablist"
        aria-label="Session views"
        onKeyDown={handleKeyDown}
        className="flex items-stretch justify-between gap-1"
      >
        {TABS.map((tab, idx) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[idx] = el;
              }}
              id={`tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              data-testid={`tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={`theme-surface flex min-h-[44px] flex-1 items-center justify-center whitespace-nowrap px-1.5 text-[12.5px] font-medium transition-colors ${
                selected ? 'text-text font-semibold' : 'text-muted hover:text-text'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

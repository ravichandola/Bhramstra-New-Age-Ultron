import { useVirtualizer } from '@tanstack/react-virtual';
import { useRef } from 'react';
import type { ActionItem } from '../../types/session';
import { ActionRow } from './ActionRow';

interface VirtualizedActionListProps {
  actions: ActionItem[];
  expandedIds: Set<string>;
  onToggle: (id: string) => void;
}

export function VirtualizedActionList({
  actions,
  expandedIds,
  onToggle,
}: VirtualizedActionListProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const virtualizer = useVirtualizer({
    count: actions.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 58,
    overscan: 8,
  });

  return (
    <div
      ref={scrollRef}
      data-testid="virtualized-actions-list"
      className="h-[380px] overflow-y-auto pr-1"
    >
      <div
        className="relative w-full"
        style={{ height: `${virtualizer.getTotalSize()}px` }}
      >
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const action = actions[virtualRow.index];
          if (!action) return null;
          return (
            <div
              key={action.id}
              ref={virtualizer.measureElement}
              data-index={virtualRow.index}
              className="absolute left-0 top-0 w-full pb-2"
              style={{ transform: `translateY(${virtualRow.start}px)` }}
            >
              <ActionRow
                action={action}
                expanded={expandedIds.has(action.id)}
                onToggle={onToggle}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

import { type KeyboardEvent, useRef } from 'react';
import type { LucideIcon } from 'lucide-react';

export interface NavItem<Id extends string> {
  id: Id;
  label: string;
  icon: LucideIcon;
  /** Small count shown on the icon, e.g. number of captured steps. */
  badge?: number;
  /** Pulsing dot, used for "recording in progress". */
  live?: boolean;
}

interface BottomNavProps<Id extends string> {
  items: readonly NavItem<Id>[];
  selected: Id;
  onSelect: (id: Id) => void;
}

/**
 * Primary navigation. One tap, one destination — each label says what you will
 * *do* there. The active pill slides between items.
 */
export function BottomNav<Id extends string>({ items, selected, onSelect }: BottomNavProps<Id>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const index = Math.max(0, items.findIndex((item) => item.id === selected));

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % items.length; break;
      case 'ArrowLeft': next = (index - 1 + items.length) % items.length; break;
      case 'Home': next = 0; break;
      case 'End': next = items.length - 1; break;
      default: return;
    }
    const target = items[next];
    if (!target) return;
    event.preventDefault();
    onSelect(target.id);
    refs.current[next]?.focus();
  };

  return (
    <nav className="theme-surface shrink-0 border-t border-line bg-card/90 px-2 pb-2 pt-1.5 backdrop-blur">
      <div
        role="tablist"
        aria-label="Tools"
        onKeyDown={onKeyDown}
        className="relative grid"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      >
        <span
          aria-hidden="true"
          className="nav-indicator pointer-events-none absolute inset-y-0 left-0 rounded-[var(--radius-btn)] bg-accent/15"
          style={{ width: `${100 / items.length}%`, transform: `translateX(${index * 100}%)` }}
        />
        {items.map((item, i) => {
          const active = item.id === selected;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              ref={(el) => { refs.current[i] = el; }}
              id={`tab-${item.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={active ? `panel-${item.id}` : undefined}
              tabIndex={active ? 0 : -1}
              data-testid={`tab-${item.id}`}
              onClick={() => onSelect(item.id)}
              className={`relative z-10 flex min-h-[52px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-[var(--radius-btn)] text-[11px] font-semibold transition-colors after:hidden ${
                active ? 'text-accent-text' : 'text-muted hover:text-text'
              }`}
            >
              <span className="relative">
                <Icon size={19} strokeWidth={active ? 2.4 : 2} aria-hidden="true" className="transition-transform duration-200" style={{ transform: active ? 'translateY(-1px) scale(1.08)' : undefined }} />
                {item.live && (
                  <span aria-hidden="true" className="recording-dot recording-ring absolute -right-1 -top-0.5 h-2 w-2 rounded-full" />
                )}
                {!item.live && item.badge ? (
                  <span aria-hidden="true" className="animate-pop absolute -right-3 -top-1.5 min-w-[16px] rounded-full bg-accent px-1 text-center text-[9.5px] font-bold leading-4 text-accent-ink">
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                ) : null}
              </span>
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

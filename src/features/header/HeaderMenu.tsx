import { confirmDeletion } from '../../shared/confirmDeletion';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Copy, MoreVertical, RotateCcw, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useSessionStore } from '../../store/useSessionStore';

export function HeaderMenu() {
  const session = useSessionStore((state) => state.session);
  const resetSession = useSessionStore((state) => state.resetSession);
  const loadDemoSession = useSessionStore((state) => state.loadDemoSession);
  const [copied, setCopied] = useState(false);

  const isActive =
    session?.status === 'recording' || session?.status === 'paused';

  const handleCopyId = async () => {
    if (!session) return;
    try {
      await navigator.clipboard.writeText(session.id);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label="More options"
          data-testid="header-menu-trigger"
          className="theme-surface -mr-1.5 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[var(--radius-btn)] text-muted hover:bg-card hover:text-text"
        >
          <MoreVertical size={17} aria-hidden="true" />
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-50 min-w-[196px] rounded-[var(--radius-card)] border border-line bg-card p-1.5 shadow-lg"
        >
          <DropdownMenu.Item
            disabled={isActive}
            onSelect={() => void loadDemoSession()}
            className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[var(--radius-btn)] px-3 text-[13px] text-text outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 data-[highlighted]:bg-bg"
          >
            <Sparkles size={15} className="text-accent-text" aria-hidden="true" />
            <span>Load demo session</span>
          </DropdownMenu.Item>

          <DropdownMenu.Item
            disabled={!session}
            onSelect={() => void handleCopyId()}
            className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[var(--radius-btn)] px-3 text-[13px] text-text outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 data-[highlighted]:bg-bg"
          >
            <Copy size={15} className="text-muted" aria-hidden="true" />
            <span>{copied ? 'Session ID copied' : 'Copy session ID'}</span>
          </DropdownMenu.Item>

          <DropdownMenu.Separator className="my-1 h-px bg-line" />

          <DropdownMenu.Item
            disabled={!session || isActive}
            onSelect={() => { if (confirmDeletion('session')) void resetSession(); }}
            className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[var(--radius-btn)] px-3 text-[13px] text-danger outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 data-[highlighted]:bg-bg"
          >
            <RotateCcw size={15} aria-hidden="true" />
            <span>Clear session</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

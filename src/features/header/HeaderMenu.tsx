import { confirmAndDelete } from '../../shared/confirm';
import { requestDeleteEverything } from '../feedback/deleteEverythingFlow';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Copy, MoreVertical, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useSessionStore } from '../../store/useSessionStore';

export function HeaderMenu() {
  const session = useSessionStore((state) => state.session);
  const resetSession = useSessionStore((state) => state.resetSession);
  const loadDemoSession = useSessionStore((state) => state.loadDemoSession);
  const actionCount = useSessionStore((state) => state.actions.length);
  const checkpointCount = useSessionStore((state) => state.checkpoints.length);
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
            onSelect={() => void confirmAndDelete({
              title: 'Clear this session?',
              description: 'The current recording is removed from this panel.',
              details: [`${actionCount} recorded ${actionCount === 1 ? 'step' : 'steps'} and ${checkpointCount} ${checkpointCount === 1 ? 'checkpoint' : 'checkpoints'}`, 'Its performance measurements'],
              confirmLabel: 'Clear session',
            }, resetSession, 'Session cleared')}
            className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[var(--radius-btn)] px-3 text-[13px] text-danger outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 data-[highlighted]:bg-bg"
          >
            <RotateCcw size={15} aria-hidden="true" />
            <span>Clear session</span>
          </DropdownMenu.Item>

          <DropdownMenu.Item
            data-testid="delete-all-menu-item"
            onSelect={() => void requestDeleteEverything()}
            className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[var(--radius-btn)] px-3 text-[13px] font-semibold text-danger outline-none data-[highlighted]:bg-danger/10"
          >
            <Trash2 size={15} aria-hidden="true" />
            <span>Delete all data…</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

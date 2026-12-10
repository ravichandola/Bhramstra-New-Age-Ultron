import { confirmAndDelete } from '../../shared/confirm';
import { requestDeleteEverything } from '../feedback/deleteEverythingFlow';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Copy, LogIn, LogOut, MoreVertical, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { METHOD_LABEL } from '../../auth/providers';
import { signInEnabled, useAuthStore } from '../../store/useAuthStore';
import { useState } from 'react';
import { useSessionStore } from '../../store/useSessionStore';

export function HeaderMenu() {
  const session = useSessionStore((state) => state.session);
  const resetSession = useSessionStore((state) => state.resetSession);
  const loadDemoSession = useSessionStore((state) => state.loadDemoSession);
  const actionCount = useSessionStore((state) => state.actions.length);
  const checkpointCount = useSessionStore((state) => state.checkpoints.length);
  const [copied, setCopied] = useState(false);
  const profile = useAuthStore((state) => state.profile);
  const authStatus = useAuthStore((state) => state.status);
  const signOut = useAuthStore((state) => state.signOut);

  const isActive =
    session?.status === 'recording' || session?.status === 'paused';
  const signedIn = signInEnabled() && authStatus === 'signedIn';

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
          aria-label={signedIn && profile ? `Account (${profile.name}) and more options` : 'More options'}
          data-testid="header-menu-trigger"
          className="theme-surface -mr-1.5 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[var(--radius-btn)] text-muted hover:bg-card hover:text-text"
        >
          {signedIn && profile ? <AccountAvatar name={profile.name} url={profile.avatarUrl} /> : <MoreVertical size={17} aria-hidden="true" />}
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-50 min-w-[196px] rounded-[var(--radius-card)] border border-line bg-card p-1.5 shadow-lg"
        >
          {signInEnabled() && profile && (
            <div className="px-3 pb-2 pt-1.5" data-testid="account-summary">
              <p className="truncate text-[13px] font-semibold text-text">{profile.name}</p>
              <p className="truncate text-[11.5px] text-muted">
                {profile.email ?? `Signed in with ${METHOD_LABEL[profile.method]}`}
              </p>
            </div>
          )}
          {signInEnabled() && (authStatus === 'signedIn' || authStatus === 'guest') && (
            <DropdownMenu.Item
              data-testid="account-menu-item"
              onSelect={() => void signOut()}
              className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[var(--radius-btn)] px-3 text-[13px] text-text outline-none data-[highlighted]:bg-bg"
            >
              {authStatus === 'signedIn' ? <LogOut size={15} className="text-muted" aria-hidden="true" /> : <LogIn size={15} className="text-muted" aria-hidden="true" />}
              <span>{authStatus === 'signedIn' ? 'Sign out' : 'Sign in'}</span>
            </DropdownMenu.Item>
          )}
          {signInEnabled() && (authStatus === 'signedIn' || authStatus === 'guest') && <DropdownMenu.Separator className="my-1 h-px bg-line" />}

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

/** The signed-in person's picture, or their initials, as the menu button. */
function AccountAvatar({ name, url }: { name: string; url?: string }) {
  const [broken, setBroken] = useState(false);
  const initials = name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('');
  return (
    <span data-testid="header-avatar" className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-full border border-accent/60 bg-accent/15 text-[11px] font-bold text-accent-text">
      {url && !broken ? <img src={url} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" onError={() => setBroken(true)} /> : initials}
    </span>
  );
}

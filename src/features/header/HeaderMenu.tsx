import { confirmAndDelete } from '../../shared/confirm';
import { requestDeleteEverything } from '../feedback/deleteEverythingFlow';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, Copy, ExternalLink, LogIn, LogOut, MailPlus, MoreVertical, Plus, RotateCcw, Sparkles, Trash2, X } from 'lucide-react';
import { METHOD_LABEL } from '../../auth/providers';
import { signInEnabled, useAuthStore } from '../../store/useAuthStore';
import { useState } from 'react';
import { useSessionStore } from '../../store/useSessionStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { ROLE_LABEL } from '../../backend/workspaces';
import { adminConsoleUrl, openAdminConsole } from '../../backend/adminConsole';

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
  const workspaces = useWorkspaceStore((state) => state.workspaces);
  const invites = useWorkspaceStore((state) => state.invites);
  const activeId = useWorkspaceStore((state) => state.activeId);
  const workspaceError = useWorkspaceStore((state) => state.error);
  const workspacesLoading = useWorkspaceStore((state) => state.loading);
  const switchTo = useWorkspaceStore((state) => state.switchTo);
  const join = useWorkspaceStore((state) => state.join);
  const decline = useWorkspaceStore((state) => state.decline);
  const createTeam = useWorkspaceStore((state) => state.createTeam);
  const refreshWorkspaces = useWorkspaceStore((state) => state.refresh);

  const isActive =
    session?.status === 'recording' || session?.status === 'paused';
  const signedIn = signInEnabled() && authStatus === 'signedIn';
  const adminUrl = adminConsoleUrl();
  const managesAWorkspace = workspaces.some((ws) => ws.role === 'owner' || ws.role === 'admin');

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
    <DropdownMenu.Root onOpenChange={(open) => { if (open && signedIn) void refreshWorkspaces(); }}>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={signedIn && profile
            ? `Account (${profile.name})${invites.length ? `, ${invites.length} workspace ${invites.length === 1 ? 'invite' : 'invites'}` : ''} and more options`
            : 'More options'}
          data-testid="header-menu-trigger"
          className="theme-surface -mr-1.5 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[var(--radius-btn)] text-muted hover:bg-card hover:text-text"
        >
          {signedIn && profile ? <AccountAvatar name={profile.name} url={profile.avatarUrl} alert={invites.length > 0} /> : <MoreVertical size={17} aria-hidden="true" />}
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
          {signedIn && profile && (
            <div data-testid="workspace-section">
              {invites.map((invite) => (
                <DropdownMenu.Group key={invite.id} className="mx-1 mb-1 rounded-[var(--radius-btn)] border border-accent/40 bg-accent/5 p-1">
                  <DropdownMenu.Label className="px-2 pb-1 pt-1 text-[12px] text-muted">
                    {invite.invitedBy} invited you to <span className="font-semibold text-text">{invite.workspaceName}</span> as {ROLE_LABEL[invite.role]}
                  </DropdownMenu.Label>
                  <DropdownMenu.Item data-testid="invite-join" onSelect={() => void join(invite.id)} className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[var(--radius-btn)] px-3 text-[13px] text-text outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 data-[highlighted]:bg-bg">
                    <MailPlus size={15} className="text-accent-text" aria-hidden="true" />
                    <span>Join {invite.workspaceName}</span>
                  </DropdownMenu.Item>
                  <DropdownMenu.Item data-testid="invite-decline" onSelect={() => void decline(invite.id)} className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[var(--radius-btn)] px-3 text-[13px] text-text outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 data-[highlighted]:bg-bg">
                    <X size={15} className="text-muted" aria-hidden="true" />
                    <span>Decline</span>
                  </DropdownMenu.Item>
                </DropdownMenu.Group>
              ))}
              {workspaces.length > 0 ? (
                <DropdownMenu.RadioGroup value={activeId ?? ''} onValueChange={(id) => void switchTo(id)}>
                  <DropdownMenu.Label className="px-3 pb-0.5 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Workspace</DropdownMenu.Label>
                  {workspaces.map((ws) => (
                    <DropdownMenu.RadioItem key={ws.id} value={ws.id} disabled={!ws.signInAllowed} data-testid="workspace-item" className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[var(--radius-btn)] px-3 text-[13px] text-text outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 data-[highlighted]:bg-bg">
                      <span className="flex w-[15px] justify-center">
                        <DropdownMenu.ItemIndicator><Check size={15} className="text-accent-text" aria-hidden="true" /></DropdownMenu.ItemIndicator>
                      </span>
                      <span className="min-w-0 flex-1 truncate">{ws.name}</span>
                      <span className="text-[11.5px] text-muted">{ws.signInAllowed ? ROLE_LABEL[ws.role] : 'Sign-in method off'}</span>
                    </DropdownMenu.RadioItem>
                  ))}
                </DropdownMenu.RadioGroup>
              ) : (
                !workspacesLoading && invites.length === 0 && (
                  <DropdownMenu.Item data-testid="workspace-create" onSelect={() => void createTeam(profile.name)} className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[var(--radius-btn)] px-3 text-[13px] text-text outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 data-[highlighted]:bg-bg">
                    <Plus size={15} className="text-muted" aria-hidden="true" />
                    <span>Create a team workspace</span>
                  </DropdownMenu.Item>
                )
              )}
              {adminUrl && managesAWorkspace && (
                <DropdownMenu.Item data-testid="open-admin-console" onSelect={() => openAdminConsole(adminUrl)} className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[var(--radius-btn)] px-3 text-[13px] text-text outline-none data-[highlighted]:bg-bg">
                  <ExternalLink size={15} className="text-muted" aria-hidden="true" />
                  <span>Open Admin Console</span>
                </DropdownMenu.Item>
              )}
              {workspaceError && (
                <p role="alert" data-testid="workspace-error" className="px-3 pb-1 pt-1 text-[12px] text-danger">{workspaceError}</p>
              )}
              <DropdownMenu.Separator className="my-1 h-px bg-line" />
            </div>
          )}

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
function AccountAvatar({ name, url, alert }: { name: string; url?: string; alert?: boolean }) {
  const [broken, setBroken] = useState(false);
  const initials = name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('');
  return (
    <span className="relative">
    <span data-testid="header-avatar" className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-full border border-accent/60 bg-accent/15 text-[11px] font-bold text-accent-text">
      {url && !broken ? <img src={url} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" onError={() => setBroken(true)} /> : initials}
    </span>
    {alert && <span data-testid="header-invite-dot" aria-hidden="true" className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-bg bg-accent" />}
    </span>
  );
}

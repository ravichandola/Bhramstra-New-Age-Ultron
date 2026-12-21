import { confirmAction, confirmAndDelete } from '../../shared/confirm';
import { requestDeleteEverything } from '../feedback/deleteEverythingFlow';
import {
  Avatar,
  Menu,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from '@bhramastra/ui';
import { Copy, ExternalLink, LogIn, LogOut, MailPlus, MoreVertical, Plus, RotateCcw, ShieldCheck, Sparkles, Trash2, X } from 'lucide-react';
import { METHOD_LABEL } from '../../auth/providers';
import { signInEnabled, useAuthStore } from '../../store/useAuthStore';
import { useState } from 'react';
import { useSyncStore } from '../../store/useSyncStore';
import { useSessionStore } from '../../store/useSessionStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { ROLE_LABEL } from '../../backend/workspaces';
import { adminConsoleUrl, openAdminConsole } from '../../backend/adminConsole';
import { consoleBridgeOrigin } from '../../apiWorkbench/consoleBridgeOrigin';

export function HeaderMenu() {
  const session = useSessionStore((state) => state.session);
  const resetSession = useSessionStore((state) => state.resetSession);
  const loadDemoSession = useSessionStore((state) => state.loadDemoSession);
  const actionCount = useSessionStore((state) => state.actions.length);
  const checkpointCount = useSessionStore((state) => state.checkpoints.length);
  const unsent = useSyncStore((state) => state.pending);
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
  const workbenchBridge = consoleBridgeOrigin(import.meta.env.WXT_ADMIN_URL, import.meta.env.WXT_WORKBENCH_BRIDGE) !== undefined;
  const managesAWorkspace = workspaces.some((ws) => ws.role === 'owner' || ws.role === 'admin');

  /**
   * Signing out swaps the whole panel for the login screen, so while a recording is live or changes are waiting to
   * be sent we ask first and say what stays behind. (Unlike "Clear session" it destroys nothing, so it asks and
   * does not disable.)
   */
  const handleAccount = async () => {
    if (authStatus === 'signedIn' && (isActive || unsent > 0)) {
      const details = [
        ...(isActive ? [`A recording is ${session?.status === 'paused' ? 'paused' : 'running'} with ${actionCount} ${actionCount === 1 ? 'step' : 'steps'}. It keeps going, but you cannot see or stop it until you sign in again.`] : []),
        ...(unsent > 0 ? [`${unsent} ${unsent === 1 ? 'change has' : 'changes have'} not been sent to the workspace yet. They are sent after you sign in again.`] : []),
      ];
      const ok = await confirmAction({ title: 'Sign out now?', description: 'The panel switches to the sign-in screen.', details, confirmLabel: 'Sign out', tone: 'warning' });
      if (!ok) return;
    }
    await signOut();
  };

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
    <Menu onOpenChange={(open) => { if (open && signedIn) void refreshWorkspaces(); }}>
      <MenuTrigger asChild>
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
      </MenuTrigger>

      <MenuContent>
        {signInEnabled() && profile && (
          <div className="px-3 pb-2 pt-1.5" data-testid="account-summary">
            <p className="truncate text-[13px] font-semibold text-text">{profile.name}</p>
            <p className="truncate text-[11.5px] text-muted">
              {profile.email ?? `Signed in with ${METHOD_LABEL[profile.method]}`}
            </p>
          </div>
        )}
        {signInEnabled() && (authStatus === 'signedIn' || authStatus === 'guest') && (
          <MenuItem data-testid="account-menu-item" icon={authStatus === 'signedIn' ? LogOut : LogIn} onSelect={() => void handleAccount()}>
            {authStatus === 'signedIn' ? 'Sign out' : 'Sign in'}
          </MenuItem>
        )}
        {signInEnabled() && (authStatus === 'signedIn' || authStatus === 'guest') && <MenuSeparator />}
        {signedIn && profile && (
          <div data-testid="workspace-section">
            {invites.map((invite) => (
              <MenuGroup key={invite.id} className="mx-1 mb-1 rounded-[var(--radius-btn)] border border-accent/40 bg-accent/5 p-1">
                <div className="px-2 pb-1 pt-1 text-[12px] text-muted">
                  {invite.invitedBy} invited you to <span className="font-semibold text-text">{invite.workspaceName}</span> as {ROLE_LABEL[invite.role]}
                </div>
                <MenuItem data-testid="invite-join" icon={MailPlus} iconClassName="text-accent-text" onSelect={() => void join(invite.id)}>
                  Join {invite.workspaceName}
                </MenuItem>
                <MenuItem data-testid="invite-decline" icon={X} onSelect={() => void decline(invite.id)}>
                  Decline
                </MenuItem>
              </MenuGroup>
            ))}
            {workspaces.length > 0 ? (
              <MenuRadioGroup value={activeId ?? ''} onValueChange={(id) => void switchTo(id)}>
                <MenuLabel>Workspace</MenuLabel>
                {workspaces.map((ws) => (
                  <MenuRadioItem
                    key={ws.id}
                    value={ws.id}
                    disabled={!ws.signInAllowed}
                    data-testid="workspace-item"
                    detail={ws.signInAllowed ? ROLE_LABEL[ws.role] : 'Sign-in method off'}
                  >
                    {ws.name}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            ) : (
              !workspacesLoading && invites.length === 0 && (
                <MenuItem data-testid="workspace-create" icon={Plus} onSelect={() => void createTeam(profile.name)}>
                  Create a team workspace
                </MenuItem>
              )
            )}
            {adminUrl && managesAWorkspace && (
              <MenuItem data-testid="open-admin-console" icon={ExternalLink} onSelect={() => openAdminConsole(adminUrl)}>
                Open Admin Console
              </MenuItem>
            )}
            {workbenchBridge && signedIn && (
              <MenuItem
                data-testid="open-approved-destinations"
                icon={ShieldCheck}
                onSelect={() => void chrome.tabs.create({ url: chrome.runtime.getURL('/workbench-approval.html') })}
              >
                Approved API destinations
              </MenuItem>
            )}
            {workspaceError && (
              <p role="alert" data-testid="workspace-error" className="px-3 pb-1 pt-1 text-[12px] text-danger">{workspaceError}</p>
            )}
            <MenuSeparator />
          </div>
        )}

        <MenuItem disabled={isActive} icon={Sparkles} iconClassName="text-accent-text" onSelect={() => void loadDemoSession()}>
          Load demo session
        </MenuItem>

        <MenuItem disabled={!session} icon={Copy} onSelect={() => void handleCopyId()}>
          {copied ? 'Session ID copied' : 'Copy session ID'}
        </MenuItem>

        <MenuSeparator />

        <MenuItem
          tone="danger"
          icon={RotateCcw}
          disabled={!session || isActive}
          onSelect={() => void confirmAndDelete({
            title: 'Clear this session?',
            description: 'The current recording is removed from this panel.',
            details: [`${actionCount} recorded ${actionCount === 1 ? 'step' : 'steps'} and ${checkpointCount} ${checkpointCount === 1 ? 'checkpoint' : 'checkpoints'}`, 'Its performance measurements'],
            confirmLabel: 'Clear session',
          }, resetSession, 'Session cleared')}
        >
          Clear session
        </MenuItem>

        <MenuItem data-testid="delete-all-menu-item" tone="danger" icon={Trash2} className="font-semibold" onSelect={() => void requestDeleteEverything()}>
          Delete all data…
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

/** The signed-in person's picture, or their initials, as the menu button. */
function AccountAvatar({ name, url, alert }: { name: string; url?: string; alert?: boolean }) {
  return (
    <span className="relative">
      <Avatar name={name} src={url} size="small" data-testid="header-avatar" />
      {alert && <span data-testid="header-invite-dot" aria-hidden="true" className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-bg bg-accent" />}
    </span>
  );
}

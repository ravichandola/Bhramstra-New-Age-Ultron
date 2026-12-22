import { roleAllows, type WorkbenchRole } from '@bhramastra/api-contracts';
import { isCredentialName } from '@bhramastra/api-core';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@bhramastra/ui';
import { ArrowLeft, Check, Clock, Cookie, ExternalLink, History, Menu as MenuIcon, MoreVertical, Save, Search, Upload, X, Zap } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ExtensionConnectionStatus } from '../../application/ports';
import { useServices } from '../../application/services';
import { environmentPlainVariables } from '../../domain/environments';
import { folderOptions } from '../../domain/savedRequests';
import { useFeedback } from '../../shared/feedback';
import { CommandPalette } from './CommandPalette';
import { CookiesDrawer } from './CookiesDrawer';
import { FocusLaunchSplash } from './FocusLaunchSplash';
import { useCookieJar } from './cookieJarStorage';
import { CONNECTION_MESSAGE } from './connectionMessages';
import { cloneDraft, type Draft } from './draftRequest';
import { ImportModal } from './ImportModal';
import { ProfilesManagerModal } from './ProfilesManagerModal';
import { ProfileSwitcher } from './ProfileSwitcher';
import { RequestEditor } from './RequestEditor';
import { HistoryDrawer } from './HistoryDrawer';
import { RevisionsDrawer } from './RevisionsDrawer';
import { SaveConflictNote } from './SaveConflictNote';
import { SaveRequestDrawer } from './SaveRequestDrawer';
import { SavedRequestsPanel, type RecentRunItem } from './SavedRequestsPanel';
import { useSavedActions } from './useSavedActions';
import { useSharedEnvironments } from './useSharedEnvironments';
import type { WorkbenchSend } from './useWorkbenchSend';
import type { WorkbenchSecrets } from './useWorkbenchSecrets';
import { useWorkbenchTabs } from './useWorkbenchTabs';
import { useVariableProfiles, type VariableProfile } from './variableProfiles';
import { useRunVariables } from './useRunVariables';
import { buildCurlCommand, type CurlShell } from './workbenchFormat';
import { WorkbenchTabBar } from './WorkbenchTabBar';

/** Sleek full-height Obsidian API Workbench: single 52px header, 260px sidebar, edge-to-edge split pane. */
export function SavedWorkbench({ workspaceId, workspaceRole = 'tester', userId, send, secrets, standalone = false, onExitStandalone }: {
  workspaceId: string;
  workspaceRole?: WorkbenchRole;
  userId?: string;
  send: WorkbenchSend;
  /** Asks the extension which secrets are set. */
  secrets?: WorkbenchSecrets;
  /** True when opened in a distraction-free tab without the Console sidebar. */
  standalone?: boolean;
  /** Returns to the full Admin Console layout from standalone mode. */
  onExitStandalone?: () => void;
}) {
  const { workbenchConnection } = useServices();
  const { toast } = useFeedback();
  const doc = useWorkbenchTabs(workspaceId, userId);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [profilesOpen, setProfilesOpen] = useState(false);
  const [cookiesOpen, setCookiesOpen] = useState(false);
  const [sendHistoryOpen, setSendHistoryOpen] = useState(false);
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [extStatus, setExtStatus] = useState<ExtensionConnectionStatus | 'checking' | null>(null);
  const [recentHistory, setRecentHistory] = useState<RecentRunItem[]>([]);
  // Snapshot of the draft actually passed to send.send(), so edits or switching requests mid-flight never corrupt Recent.
  const pendingSentDraftRef = useRef<Draft | null>(null);
  const pendingSentTabIdRef = useRef<string | null>(null);
  const historySeqRef = useRef(0);
  const profileStore = useVariableProfiles(workspaceId);
  const runVars = useRunVariables(userId, workspaceId);
  const sharedEnvs = useSharedEnvironments(workspaceId);
  const sharedEnvVars = useMemo(
    () => environmentPlainVariables(sharedEnvs.activeEnv, isCredentialName),
    [sharedEnvs.activeEnv],
  );
  const canManageHosts = roleAllows(workspaceRole, 'environment.hosts');
  const canManageAuthProfiles = roleAllows(workspaceRole, 'secret_ref.write');
  const cookieJar = useCookieJar(userId, workspaceId, profileStore.activeProfile?.id ?? null);
  const actions = useSavedActions(workspaceId, doc);
  const { opened, dirty, saving, unreadable } = doc;

  const shareProfile = async (profile: VariableProfile): Promise<boolean> => {
    let droppedCredentials = 0;
    const values = profile.variables
      .filter((row) => row.key.trim() !== '')
      .map((row) => {
        const key = row.key.trim();
        if (isCredentialName(key) && row.value.trim() !== '') {
          droppedCredentials += 1;
          return { key, value: '', enabled: row.enabled };
        }
        return { key, value: row.value, enabled: row.enabled };
      });
    try {
      const outcome = await sharedEnvs.save({
        id: null,
        name: profile.name.trim() || 'Shared environment',
        runner: 'browser',
        allowedHosts: [],
        kind: 'development',
        disposable: false,
        values,
        authProfiles: {},
      });
      if (outcome.status !== 'conflict') {
        sharedEnvs.select(outcome.environment.id);
        toast(
          droppedCredentials > 0
            ? `Shared "${profile.name}". Dropped ${droppedCredentials} credential value${droppedCredentials === 1 ? '' : 's'} — use secret references instead.`
            : `Shared "${profile.name}" with the workspace.`,
        );
        return true;
      }
      return false;
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not share this profile.', 'error');
      return false;
    }
  };

  const save = () => (opened ? void doc.save() : setSaveAsOpen(true));

  const SHELL_LABEL: Record<CurlShell, string> = { posix: 'POSIX', powershell: 'PowerShell', cmd: 'cmd.exe' };
  const handleCurlCopied = (shell: CurlShell, ok: boolean) => {
    toast(ok ? `Copied cURL (${SHELL_LABEL[shell]})` : 'Could not copy cURL to clipboard.', ok ? undefined : 'error');
  };
  const copyCurlFromPalette = async () => {
    const vars = Object.fromEntries(
      (profileStore.activeProfile?.variables ?? [])
        .filter((v) => v.enabled && v.key.trim() && !v.key.trim().startsWith('$'))
        .map((v) => [v.key.trim(), v.value]),
    );
    const command = buildCurlCommand(doc.draft, vars, 'posix', sharedEnvs.activeEnv?.authProfiles);
    try {
      await navigator.clipboard.writeText(command);
      handleCurlCopied('posix', true);
    } catch {
      handleCurlCopied('posix', false);
    }
  };

  useEffect(() => {
    if (!opened && historyOpen) setHistoryOpen(false);
  }, [opened, historyOpen]);

  // Record finished sends in the sidebar Recent list and active tab summary using the captured request snapshot.
  useEffect(() => {
    const { phase, result } = send.state;
    if (phase === 'done') {
      const sent = pendingSentDraftRef.current;
      const sentTabId = pendingSentTabIdRef.current;
      pendingSentDraftRef.current = null;
      pendingSentTabIdRef.current = null;
      if (result?.outcome !== 'response') return;
      if (sentTabId) {
        doc.recordResponseSummary(sentTabId, { status: result.status, elapsedMs: send.elapsedMs, truncated: result.truncated });
      }
      if (!sent) return;
      const status = result.status;
      const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const id = `recent-${++historySeqRef.current}`;
      setRecentHistory((prev) => [{ id, method: sent.method, url: sent.url || '—', status, time, draft: sent }, ...prev].slice(0, 20));
      return;
    }
    if (phase === 'idle' || phase === 'refused' || phase === 'interrupted' || phase === 'unavailable' || phase === 'incompatible' || phase === 'invalid') {
      pendingSentDraftRef.current = null;
      pendingSentTabIdRef.current = null;
    }
  }, [send.state.phase, send.state.result, send.elapsedMs, doc.recordResponseSummary]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey && !event.metaKey && !event.altKey && event.key === 'Tab') {
        event.preventDefault();
        if (event.shiftKey) doc.prevTab();
        else doc.nextTab();
        return;
      }
      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (key === 's') {
        event.preventDefault();
        if (!unreadable && !saving) save();
      } else if (key === 'k') {
        event.preventDefault();
        setPaletteOpen((current) => !current);
      } else if (key === 't') {
        event.preventDefault();
        void doc.newRequest();
      } else if (key === 'w') {
        event.preventDefault();
        doc.closeActiveTab();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  async function checkExtension() {
    if (!workbenchConnection || !userId) return;
    setExtStatus('checking');
    try {
      setExtStatus(await workbenchConnection.check(userId, workspaceId));
    } catch {
      setExtStatus('check_failed');
    }
  }

  const extDotClass = extStatus === 'ready'
    ? 'bg-wb-method-get wb-dot-glow'
    : extStatus === 'checking'
      ? 'bg-wb-method-post animate-pulse'
      : extStatus
        ? 'bg-wb-method-delete'
        : 'bg-wb-method-get/70';

  const extLabel = extStatus === 'checking'
    ? 'Checking…'
    : extStatus === 'ready'
      ? 'Extension ready'
      : extStatus
        ? 'Extension issue'
        : 'Check extension';

  const extShortLabel = extStatus === 'checking'
    ? 'Checking…'
    : extStatus === 'ready'
      ? 'Ready'
      : extStatus
        ? 'Issue'
        : 'Extension';

  const hasExtensionCheck = Boolean(workbenchConnection && userId);

  useEffect(() => {
    if (!overflowOpen || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(min-width: 1536px)');
    const closeIfWide = () => { if (query.matches) setOverflowOpen(false); };
    closeIfWide();
    query.addEventListener?.('change', closeIfWide);
    return () => query.removeEventListener?.('change', closeIfWide);
  }, [overflowOpen]);

  const topHeader = (
    <header className="relative z-40 flex h-[52px] flex-none flex-nowrap items-center justify-between gap-3 border-b border-wb-line bg-wb-panel/85 px-3 backdrop-blur-xl sm:px-4">
      {/* Left: Toggle + Non-shrinking Brand + Truncating Request Title */}
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <button
          type="button"
          aria-label="Toggle saved requests"
          aria-expanded={!sidebarHidden}
          title={sidebarHidden ? 'Show sidebar' : 'Hide sidebar'}
          onClick={() => setSidebarHidden((hidden) => !hidden)}
          className="flex size-8 flex-none items-center justify-center rounded-lg border-0 bg-transparent text-wb-muted transition hover:bg-wb-hover hover:text-wb-text"
        >
          <MenuIcon size={16} aria-hidden="true" />
        </button>

        <div className="flex flex-none items-center gap-2">
          <span className="wb-btn-send flex size-6 flex-none items-center justify-center rounded-md">
            <Zap size={13} aria-hidden="true" />
          </span>
          <span className="whitespace-nowrap text-[13.5px] font-semibold tracking-tight text-wb-text">API Workbench</span>
          <span className="hidden flex-none rounded-full border border-wb-accent/25 bg-wb-accent/15 px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider text-wb-accent-end sm:inline-block">
            BETA
          </span>
        </div>

        <span className="mx-0.5 hidden h-4 w-px flex-none bg-wb-line-strong md:block" aria-hidden="true" />
        <h2 className="m-0 hidden min-w-0 max-w-[14rem] truncate text-[12.5px] font-medium text-wb-muted md:block">
          {opened ? opened.name : 'New request'}
        </h2>
        {opened && (
          <span className="hidden flex-none whitespace-nowrap rounded-full border border-wb-line bg-wb-elevated px-2 py-0.5 font-mono text-[10px] text-wb-muted xl:inline-block">
            <span aria-hidden="true">Rev {opened.revision}</span>
            <span className="sr-only">Revision {opened.revision}</span>
          </span>
        )}
        {dirty && (
          <span
            title="Unsaved changes"
            className="hidden size-2 flex-none rounded-full bg-wb-method-post ring-2 ring-wb-method-post/20 sm:inline-block"
          >
            <span className="sr-only">Unsaved changes</span>
          </span>
        )}
      </div>

      {/* Center: Compact Command Palette Trigger */}
      <button
        type="button"
        onClick={() => setPaletteOpen(true)}
        className="hidden w-48 flex-none items-center justify-between gap-2 rounded-lg border border-wb-line bg-wb-obsidian/75 px-3 py-1.5 text-[12px] text-wb-muted transition hover:border-wb-line-strong hover:bg-wb-elevated lg:flex xl:w-52 2xl:w-64"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Search size={13} className="flex-none text-wb-dim" aria-hidden="true" />
          <span className="truncate whitespace-nowrap">Search requests…</span>
        </span>
        <kbd className="flex-none rounded border border-wb-line bg-wb-elevated px-1.5 py-0.5 font-mono text-[10px] text-wb-muted">⌘K</kbd>
      </button>

      {/* Right: Extension + Import/Cookies + Overflow (History/Sends/Save as below 2xl) | Profile + Save */}
      <div className="flex flex-none items-center gap-1.5">
        {hasExtensionCheck && (
          <button
            type="button"
            disabled={extStatus === 'checking'}
            aria-label={extLabel}
            title={extStatus && extStatus !== 'checking' ? CONNECTION_MESSAGE[extStatus] : 'Check browser extension connection'}
            onClick={() => void checkExtension()}
            className="hidden flex-none items-center gap-1.5 whitespace-nowrap rounded-full border border-wb-line bg-wb-elevated px-2.5 py-1 text-[11px] font-medium text-wb-muted transition hover:border-wb-line-strong hover:text-wb-text xl:inline-flex"
          >
            <span className={`size-1.5 flex-none rounded-full ${extDotClass}`} aria-hidden="true" />
            <span>{extShortLabel}</span>
          </button>
        )}

        {opened && (
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            className="hidden flex-none items-center gap-1.5 whitespace-nowrap rounded-lg border border-transparent bg-transparent px-2 py-1 text-[11.5px] font-medium text-wb-muted transition hover:bg-wb-elevated hover:text-wb-text 2xl:inline-flex"
          >
            <History size={13} aria-hidden="true" />
            History
          </button>
        )}

        <button
          type="button"
          onClick={() => setSendHistoryOpen(true)}
          className="hidden flex-none items-center gap-1.5 whitespace-nowrap rounded-lg border border-transparent bg-transparent px-2 py-1 text-[11.5px] font-medium text-wb-muted transition hover:bg-wb-elevated hover:text-wb-text 2xl:inline-flex"
        >
          <Clock size={13} aria-hidden="true" />
          Sends
        </button>

        <button
          type="button"
          onClick={() => setImportOpen(true)}
          className="hidden flex-none items-center gap-1.5 whitespace-nowrap rounded-lg border border-transparent bg-transparent px-2 py-1 text-[11.5px] font-medium text-wb-muted transition hover:bg-wb-elevated hover:text-wb-text xl:inline-flex"
        >
          <Upload size={13} aria-hidden="true" />
          Import
        </button>

        <button
          type="button"
          onClick={() => setCookiesOpen(true)}
          className="hidden flex-none items-center gap-1.5 whitespace-nowrap rounded-lg border border-transparent bg-transparent px-2 py-1 text-[11.5px] font-medium text-wb-muted transition hover:bg-wb-elevated hover:text-wb-text xl:inline-flex"
        >
          <Cookie size={13} aria-hidden="true" />
          <span>Cookies{cookieJar.cookies.length > 0 ? ` (${cookieJar.cookies.length})` : ''}</span>
        </button>

        {opened && (
          <button
            type="button"
            disabled={saving || unreadable}
            onClick={() => setSaveAsOpen(true)}
            className="hidden flex-none whitespace-nowrap rounded-lg border border-transparent bg-transparent px-2 py-1 text-[11.5px] font-medium text-wb-muted transition hover:bg-wb-elevated hover:text-wb-text 2xl:inline-flex"
          >
            Save as…
          </button>
        )}

        <Menu open={overflowOpen} onOpenChange={setOverflowOpen}>
          <MenuTrigger asChild>
            <button
              type="button"
              aria-label="More actions"
              title="More actions"
              className="flex size-8 flex-none items-center justify-center rounded-lg border border-wb-line bg-wb-elevated text-wb-muted transition hover:border-wb-line-strong hover:bg-wb-hover hover:text-wb-text 2xl:hidden"
            >
              <MoreVertical size={15} aria-hidden="true" />
            </button>
          </MenuTrigger>
          <MenuContent>
            {hasExtensionCheck && (
              <MenuItem
                disabled={extStatus === 'checking'}
                title={extStatus && extStatus !== 'checking' ? CONNECTION_MESSAGE[extStatus] : 'Check browser extension connection'}
                onSelect={() => void checkExtension()}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className={`size-2 flex-none rounded-full ${extDotClass}`} aria-hidden="true" />
                  <span className="min-w-0 truncate">{extLabel}</span>
                </span>
              </MenuItem>
            )}
            {hasExtensionCheck && <MenuSeparator />}
            <MenuItem icon={Clock} onSelect={() => setSendHistoryOpen(true)}>
              Send history
            </MenuItem>
            <MenuItem icon={Upload} onSelect={() => setImportOpen(true)}>
              Import…
            </MenuItem>
            <MenuItem icon={Cookie} onSelect={() => setCookiesOpen(true)}>
              Cookies{cookieJar.cookies.length > 0 ? ` (${cookieJar.cookies.length})` : ''}
            </MenuItem>
            {opened && (
              <MenuItem icon={History} onSelect={() => setHistoryOpen(true)}>
                History
              </MenuItem>
            )}
            {opened && (
              <MenuItem disabled={saving || unreadable} onSelect={() => setSaveAsOpen(true)}>
                Save as…
              </MenuItem>
            )}
          </MenuContent>
        </Menu>

        <span className="mx-0.5 hidden h-4 w-px flex-none bg-wb-line-strong sm:block" aria-hidden="true" />

        <ProfileSwitcher
          profiles={profileStore.profiles}
          activeProfile={profileStore.activeProfile}
          onSelect={profileStore.selectProfile}
          onManage={() => setProfilesOpen(true)}
          sharedEnvironments={sharedEnvs.available ? sharedEnvs.list : undefined}
          activeSharedId={sharedEnvs.activeId}
          onSelectShared={sharedEnvs.available ? sharedEnvs.select : undefined}
        />

        <button
          type="button"
          disabled={saving || unreadable}
          onClick={save}
          className={`inline-flex flex-none items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11.5px] font-medium text-wb-text transition disabled:opacity-50 ${
            dirty
              ? 'border-wb-method-post/40 bg-wb-method-post/12 hover:bg-wb-method-post/18'
              : 'border-wb-line bg-wb-elevated hover:bg-wb-hover'
          }`}
        >
          {dirty ? <Save size={13} className="text-wb-method-post" aria-hidden="true" /> : <Check size={13} className="text-wb-method-get" aria-hidden="true" />}
          <span>{saving ? 'Saving…' : 'Save'}</span>
        </button>

        {standalone ? (
          onExitStandalone && (
            <button
              type="button"
              onClick={onExitStandalone}
              aria-label="Back to Console"
              title="Show Console sidebar"
              className="group flex size-8 flex-none items-center justify-center rounded-lg border border-wb-line bg-wb-elevated text-wb-muted transition hover:border-wb-accent/45 hover:bg-wb-hover hover:text-wb-text"
            >
              <ArrowLeft size={14} aria-hidden="true" className="transition-transform duration-150 group-hover:-translate-x-0.5" />
            </button>
          )
        ) : (
          <a
            href="#/workbench?focus=1"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open API Workbench in new tab"
            title="Open in separate distraction-free tab"
            className="group flex size-8 flex-none items-center justify-center rounded-lg border border-wb-line bg-wb-elevated text-wb-muted no-underline transition hover:border-wb-accent/45 hover:bg-wb-hover hover:text-wb-accent-soft"
          >
            <ExternalLink size={14} aria-hidden="true" className="transition-transform duration-150 group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
          </a>
        )}
      </div>
    </header>
  );

  return (
    <div
      data-wb-focus={standalone ? 'true' : undefined}
      className="wb-shell wb-focus-shell flex h-full min-h-[calc(100vh-1rem)] w-full flex-col overflow-hidden"
    >
      {standalone && <FocusLaunchSplash />}
      {standalone && <span className="wb-focus-beam" aria-hidden="true" />}
      {topHeader}

      {extStatus && extStatus !== 'checking' && extStatus !== 'ready' && (
        <div role="status" className="border-b border-wb-method-post/25 bg-wb-method-post/10 px-4 py-1.5 text-[11.5px] text-wb-method-post">
          {CONNECTION_MESSAGE[extStatus]}
        </div>
      )}

      {unreadable && (
        <div role="alert" className="border-b border-wb-method-delete/30 bg-wb-method-delete/10 px-4 py-2 text-[12px] text-wb-method-delete">
          This version was saved by a newer Console. Reload the page to open it.
        </div>
      )}

      {doc.conflict && opened && (
        <div className="border-b border-wb-line bg-wb-panel p-3">
          <SaveConflictNote
            theirs={doc.conflict}
            base={opened.content}
            busy={saving}
            onLoadTheirs={doc.loadTheirs}
            onKeepMine={() => void doc.keepMine()}
            onSaveCopy={() => setSaveAsOpen(true)}
          />
        </div>
      )}

      <div className="wb-focus-body flex min-h-0 flex-1 overflow-hidden">
        {!sidebarHidden && (
          <SavedRequestsPanel
            state={doc.tree}
            openId={opened?.id ?? null}
            onOpen={(id) => void doc.openRequest(id)}
            onNew={() => void doc.newRequest()}
            onAction={actions.run}
            onOpenPalette={() => setPaletteOpen(true)}
            history={recentHistory}
            onSelectHistory={(item) => void doc.openDraft(cloneDraft(item.draft))}
          />
        )}

        <div className="wb-focus-workspace flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <WorkbenchTabBar
            tabs={doc.tabs}
            activeId={doc.activeId}
            onSelect={doc.selectTab}
            onClose={(id) => void doc.closeTab(id)}
            onNew={() => void doc.newRequest()}
          />
          {doc.restoredNotice && (
            <div role="status" className="flex items-center justify-between gap-2 border-b border-wb-line bg-wb-elevated/70 px-4 py-1.5 text-[11.5px] text-wb-muted">
              <span>{doc.restoredNotice}</span>
              <button
                type="button"
                aria-label="Dismiss restore notice"
                onClick={doc.dismissRestoredNotice}
                className="flex size-5 flex-none items-center justify-center rounded border-0 bg-transparent p-0 text-wb-dim hover:text-wb-text"
              >
                <X size={12} aria-hidden="true" />
              </button>
            </div>
          )}
          {doc.activeTab.deletedElsewhere && (
            <div role="status" className="border-b border-wb-method-delete/30 bg-wb-method-delete/10 px-4 py-1.5 text-[11.5px] text-wb-method-delete">
              This saved request was removed from the workspace. Save this tab to keep a copy.
            </div>
          )}
          {doc.activeTab.changedElsewhere && !doc.conflict && (
            <div role="status" className="border-b border-wb-method-post/25 bg-wb-method-post/10 px-4 py-1.5 text-[11.5px] text-wb-method-post">
              This request was changed by someone else since you last opened it. Save to review the conflict.
            </div>
          )}
          <RequestEditor
            draft={doc.draft}
            onChange={doc.setDraft}
            send={send}
            onSendStarted={(sentDraft) => {
              pendingSentDraftRef.current = sentDraft;
              pendingSentTabIdRef.current = doc.activeId;
            }}
            onCopyCurl={handleCurlCopied}
            secrets={secrets}
            readOnly={unreadable}
            requestKey={doc.activeId}
            activeProfile={profileStore.activeProfile}
            sharedEnvVars={sharedEnvVars}
            authProfiles={sharedEnvs.activeEnv?.authProfiles}
            allowedHosts={sharedEnvs.activeEnv?.allowedHosts}
            environmentKind={sharedEnvs.activeEnv?.kind}
            environmentName={sharedEnvs.activeEnv?.name}
            onUpdateProfileVariable={(name, value) => {
              if (profileStore.activeProfile) profileStore.upsertProfileVariable(profileStore.activeProfile.id, name, value);
            }}
            onOpenProfiles={() => setProfilesOpen(true)}
            runVariables={runVars.variables}
            onChecked={runVars.record}
            onClearRunVariables={runVars.clear}
          />
        </div>
      </div>

      {actions.dialog}
      {historyOpen && opened && (
        <RevisionsDrawer
          workspaceId={workspaceId}
          requestId={opened.id}
          headRevision={opened.headRevision}
          dirty={dirty}
          canViewActivity={workspaceRole === 'owner' || workspaceRole === 'admin'}
          onRestore={doc.restore}
          onClose={() => setHistoryOpen(false)}
        />
      )}
      {sendHistoryOpen && (
        <HistoryDrawer
          workspaceId={workspaceId}
          local={recentHistory}
          canDeleteAny={roleAllows(workspaceRole, 'settings.write')}
          onOpenDraft={(draft) => void doc.openDraft(draft)}
          onClose={() => setSendHistoryOpen(false)}
        />
      )}
      {saveAsOpen && (
        <SaveRequestDrawer
          folders={doc.tree.data ? folderOptions(doc.tree.data) : []}
          defaultName={opened ? `${opened.name} copy` : ''}
          saving={saving}
          onSave={doc.saveAs}
          onClose={() => setSaveAsOpen(false)}
        />
      )}
      <CommandPalette
        open={paletteOpen}
        tree={doc.tree.data}
        onClose={() => setPaletteOpen(false)}
        onOpenRequest={(id) => void doc.openRequest(id)}
        onNewRequest={() => void doc.newRequest()}
        onSave={() => { if (!unreadable && !saving) save(); }}
        onImport={() => setImportOpen(true)}
        onCopyCurl={() => void copyCurlFromPalette()}
        onCloseTab={doc.closeActiveTab}
        onNextTab={doc.nextTab}
        onPrevTab={doc.prevTab}
      />
      <ImportModal
        open={importOpen}
        workspaceId={workspaceId}
        userId={userId}
        tree={doc.tree.data}
        onClose={() => setImportOpen(false)}
        onImported={() => doc.tree.reload()}
      />
      {cookiesOpen && (
        <CookiesDrawer
          profileName={profileStore.activeProfile?.name ?? null}
          cookies={cookieJar.cookies}
          onDelete={cookieJar.deleteCookie}
          onClearAll={cookieJar.clearAll}
          onClose={() => setCookiesOpen(false)}
        />
      )}
      <ProfilesManagerModal
        open={profilesOpen}
        profiles={profileStore.profiles}
        activeId={profileStore.activeId}
        onClose={() => setProfilesOpen(false)}
        onSelect={profileStore.selectProfile}
        onCreate={profileStore.createProfile}
        onRename={profileStore.renameProfile}
        onDuplicate={profileStore.duplicateProfile}
        onDelete={profileStore.deleteProfile}
        onChangeVariables={profileStore.setProfileVariables}
        shared={sharedEnvs.available ? {
          list: sharedEnvs.list,
          activeId: sharedEnvs.activeId,
          canManageHosts,
          canManageAuthProfiles,
          loading: sharedEnvs.loading,
          onSelect: sharedEnvs.select,
          onLoad: sharedEnvs.get,
          onSave: sharedEnvs.save,
          onDelete: sharedEnvs.remove,
          onShareProfile: shareProfile,
        } : undefined}
      />
    </div>
  );
}

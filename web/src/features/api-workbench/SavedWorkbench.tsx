import { Check, History, Menu as MenuIcon, Save, Search, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ExtensionConnectionStatus } from '../../application/ports';
import { useServices } from '../../application/services';
import { folderOptions } from '../../domain/savedRequests';
import { CommandPalette } from './CommandPalette';
import { CONNECTION_MESSAGE } from './connectionMessages';
import { ProfilesManagerModal } from './ProfilesManagerModal';
import { ProfileSwitcher } from './ProfileSwitcher';
import { RequestEditor } from './RequestEditor';
import { RevisionsDrawer } from './RevisionsDrawer';
import { SaveConflictNote } from './SaveConflictNote';
import { SaveRequestDrawer } from './SaveRequestDrawer';
import { SavedRequestsPanel, type RecentRunItem } from './SavedRequestsPanel';
import { useRequestDocument } from './useRequestDocument';
import { useSavedActions } from './useSavedActions';
import type { WorkbenchSend } from './useWorkbenchSend';
import type { WorkbenchSecrets } from './useWorkbenchSecrets';
import { useVariableProfiles } from './variableProfiles';

/** Sleek full-height Obsidian API Workbench: single 52px header, 260px sidebar, edge-to-edge split pane. */
export function SavedWorkbench({ workspaceId, userId, send, secrets }: {
  workspaceId: string;
  userId?: string;
  send: WorkbenchSend;
  /** Asks the extension which secrets are set. */
  secrets?: WorkbenchSecrets;
}) {
  const { workbenchConnection } = useServices();
  const doc = useRequestDocument(workspaceId);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [profilesOpen, setProfilesOpen] = useState(false);
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [extStatus, setExtStatus] = useState<ExtensionConnectionStatus | 'checking' | null>(null);
  const [recentHistory, setRecentHistory] = useState<RecentRunItem[]>([]);
  const profileStore = useVariableProfiles(workspaceId);
  const actions = useSavedActions(workspaceId, doc);
  const { opened, dirty, saving, unreadable } = doc;

  const save = () => (opened ? void doc.save() : setSaveAsOpen(true));

  // Record finished sends in the sidebar History list.
  useEffect(() => {
    if (send.state.phase !== 'done' || send.state.result?.outcome !== 'response') return;
    const status = send.state.result.status;
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setRecentHistory((prev) => [{ method: doc.draft.method, url: doc.draft.url || '—', status, time }, ...prev].slice(0, 20));
  }, [send.state.phase, send.state.result]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (key === 's') {
        event.preventDefault();
        if (!unreadable && !saving) save();
      } else if (key === 'k') {
        event.preventDefault();
        setPaletteOpen((current) => !current);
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

  const topHeader = (
    <header className="relative z-40 flex h-[52px] flex-none items-center justify-between gap-3 border-b border-wb-line bg-wb-panel/80 px-3 backdrop-blur-xl sm:px-4">
      {/* Left: Toggle + Brand + Open Request */}
      <div className="flex min-w-0 items-center gap-2.5">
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
          <span className="wb-btn-send flex size-6 items-center justify-center rounded-md">
            <Zap size={13} aria-hidden="true" />
          </span>
          <span className="text-[13.5px] font-semibold tracking-tight text-wb-text">API Workbench</span>
          <span className="hidden rounded-full border border-wb-accent/25 bg-wb-accent/15 px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider text-wb-accent-end sm:inline-block">
            BETA
          </span>
        </div>

        <span className="hidden h-4 w-px bg-wb-line-strong md:block" aria-hidden="true" />
        <h2 className="m-0 hidden min-w-0 truncate text-[12.5px] font-medium text-wb-muted md:block">
          {opened ? opened.name : 'New request'}
        </h2>
        {opened && (
          <span className="hidden flex-none rounded-full border border-wb-line bg-wb-elevated px-2 py-0.5 font-mono text-[10px] text-wb-muted lg:inline-block">
            Revision {opened.revision}
          </span>
        )}
        {dirty && (
          <span className="hidden flex-none rounded-full border border-wb-method-post/25 bg-wb-method-post/12 px-2 py-0.5 text-[10px] font-semibold text-wb-method-post sm:inline-block">
            Unsaved changes
          </span>
        )}
      </div>

      {/* Center: Clickable Command Palette Trigger */}
      <button
        type="button"
        onClick={() => setPaletteOpen(true)}
        className="hidden w-64 items-center justify-between rounded-lg border border-wb-line bg-wb-obsidian/70 px-3 py-1.5 text-[12px] text-wb-muted transition hover:border-wb-line-strong hover:bg-wb-elevated lg:flex xl:w-80"
      >
        <span className="flex items-center gap-2">
          <Search size={13} className="text-wb-dim" aria-hidden="true" />
          <span>Search requests or press ⌘K...</span>
        </span>
        <kbd className="rounded border border-wb-line bg-wb-elevated px-1.5 py-0.5 font-mono text-[10px] text-wb-muted">⌘K</kbd>
      </button>

      {/* Right: Extension status pill + Save / History / Save as */}
      <div className="flex flex-none items-center gap-1.5">
        {workbenchConnection && userId && (
          <button
            type="button"
            disabled={extStatus === 'checking'}
            title={extStatus && extStatus !== 'checking' ? CONNECTION_MESSAGE[extStatus] : 'Check browser extension connection'}
            onClick={() => void checkExtension()}
            className="hidden items-center gap-1.5 rounded-full border border-wb-line bg-wb-elevated px-2.5 py-1 text-[11px] font-medium text-wb-muted transition hover:border-wb-line-strong hover:text-wb-text xl:inline-flex"
          >
            <span className={`size-1.5 rounded-full ${extDotClass}`} aria-hidden="true" />
            <span>{extLabel}</span>
          </button>
        )}

        {opened && (
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            className="hidden items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 py-1 text-[11.5px] font-medium text-wb-muted transition hover:bg-wb-elevated hover:text-wb-text sm:inline-flex"
          >
            <History size={13} aria-hidden="true" />
            History
          </button>
        )}

        {opened && (
          <button
            type="button"
            disabled={saving || unreadable}
            onClick={() => setSaveAsOpen(true)}
            className="hidden rounded-lg border border-transparent bg-transparent px-2.5 py-1 text-[11.5px] font-medium text-wb-muted transition hover:bg-wb-elevated hover:text-wb-text md:inline-flex"
          >
            Save as…
          </button>
        )}

        <ProfileSwitcher
          profiles={profileStore.profiles}
          activeProfile={profileStore.activeProfile}
          onSelect={profileStore.selectProfile}
          onManage={() => setProfilesOpen(true)}
        />

        <button
          type="button"
          disabled={saving || unreadable}
          onClick={save}
          className="inline-flex items-center gap-1.5 rounded-lg border border-wb-line bg-wb-elevated px-2.5 py-1 text-[11.5px] font-medium text-wb-text transition hover:bg-wb-hover disabled:opacity-50"
        >
          {dirty ? <Save size={13} className="text-wb-method-post" aria-hidden="true" /> : <Check size={13} className="text-wb-method-get" aria-hidden="true" />}
          <span>{saving ? 'Saving…' : 'Save'}</span>
        </button>
      </div>
    </header>
  );

  return (
    <div className="wb-shell flex h-full min-h-[calc(100vh-1rem)] w-full flex-col overflow-hidden">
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

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {!sidebarHidden && (
          <SavedRequestsPanel
            state={doc.tree}
            openId={opened?.id ?? null}
            onOpen={(id) => void doc.openRequest(id)}
            onNew={() => void doc.newRequest()}
            onAction={actions.run}
            onOpenPalette={() => setPaletteOpen(true)}
            history={recentHistory}
            onSelectHistory={(item) => doc.setDraft({ ...doc.draft, method: item.method, url: item.url })}
          />
        )}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <RequestEditor
            draft={doc.draft}
            onChange={doc.setDraft}
            send={send}
            secrets={secrets}
            activeProfile={profileStore.activeProfile}
            onUpdateProfileVariable={(name, value) => {
              if (profileStore.activeProfile) profileStore.upsertProfileVariable(profileStore.activeProfile.id, name, value);
            }}
            onOpenProfiles={() => setProfilesOpen(true)}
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
          onRestore={doc.restore}
          onClose={() => setHistoryOpen(false)}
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
      />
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
      />
    </div>
  );
}

import { Badge, Button, Note } from '@bhramastra/ui';
import { useEffect, useState } from 'react';
import { folderOptions } from '../../domain/savedRequests';
import { H2 } from '../../shared/layout';
import { RequestEditor } from './RequestEditor';
import { RevisionsDrawer } from './RevisionsDrawer';
import { SaveConflictNote } from './SaveConflictNote';
import { SaveRequestDrawer } from './SaveRequestDrawer';
import { SavedRequestsPanel } from './SavedRequestsPanel';
import { useRequestDocument } from './useRequestDocument';
import { useSavedActions } from './useSavedActions';
import type { WorkbenchSend } from './useWorkbenchSend';
import type { WorkbenchSecrets } from './useWorkbenchSecrets';

/** The saved-requests panel beside the editor, with Save and Save as for the request being edited. */
export function SavedWorkbench({ workspaceId, send, secrets }: { workspaceId: string; send: WorkbenchSend; secrets?: WorkbenchSecrets }) {
  const doc = useRequestDocument(workspaceId);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const actions = useSavedActions(workspaceId, doc);
  const { opened, dirty, saving, unreadable } = doc;

  const save = () => (opened ? void doc.save() : setSaveAsOpen(true));
  // Cmd or Ctrl+S saves instead of the browser's own dialog.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (!unreadable && !saving) save();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const toolbar = (
    <div className="flex flex-wrap items-center gap-3">
      <h2 className={`${H2} min-w-0 truncate`}>{opened ? opened.name : 'New request'}</h2>
      {opened && <Badge size="small" mono>Revision {opened.revision}</Badge>}
      {dirty && <Badge tone="warning" size="small">Unsaved changes</Badge>}
      <span className="flex-1" />
      <Button size="small" disabled={saving || unreadable} onClick={save}>{saving ? 'Saving…' : 'Save'}</Button>
      {opened && <Button size="small" onClick={() => setHistoryOpen(true)}>History</Button>}
      {opened && <Button size="small" disabled={saving || unreadable} onClick={() => setSaveAsOpen(true)}>Save as…</Button>}
    </div>
  );

  return (
    <div className="grid gap-6 min-[860px]:grid-cols-[minmax(220px,280px)_minmax(0,1fr)]">
      <SavedRequestsPanel state={doc.tree} openId={opened?.id ?? null} onOpen={(id) => void doc.openRequest(id)} onNew={() => void doc.newRequest()} onAction={actions.run} />
      <div className="flex min-w-0 flex-col gap-4">
        {unreadable && <Note tone="error">This version was saved by a newer Console. Reload the page to open it.</Note>}
        {doc.conflict && opened && (
          <SaveConflictNote
            theirs={doc.conflict}
            base={opened.content}
            busy={saving}
            onLoadTheirs={doc.loadTheirs}
            onKeepMine={() => void doc.keepMine()}
            onSaveCopy={() => setSaveAsOpen(true)}
          />
        )}
        <RequestEditor draft={doc.draft} onChange={doc.setDraft} send={send} secrets={secrets} toolbar={toolbar} />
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
    </div>
  );
}

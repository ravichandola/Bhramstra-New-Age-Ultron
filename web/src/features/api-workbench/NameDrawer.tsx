import { Button, Field, Input, Select } from '@bhramastra/ui';
import { useState, type FormEvent } from 'react';
import type { FolderOption } from '../../domain/savedRequests';
import { Drawer } from '../../shared/drawer';

/** Asks for one name: a new collection or folder, a rename, a copy. */
export function NameDrawer({ title, label, initial, confirm, busy, onSubmit, onClose }: {
  title: string;
  label: string;
  initial: string;
  confirm: string;
  busy: boolean;
  onSubmit: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial);
  const [touched, setTouched] = useState(false);

  function submit(event: FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (name.trim()) onSubmit(name.trim());
  }

  return (
    <Drawer
      title={title}
      onClose={onClose}
      footer={(
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="name-form" variant="primary" disabled={busy}>{busy ? 'Saving…' : confirm}</Button>
        </div>
      )}
    >
      <form id="name-form" onSubmit={submit}>
        <Field label={label} error={touched && !name.trim() ? 'Enter a name.' : undefined}>
          <Input value={name} maxLength={200} autoFocus onFocus={(event) => event.target.select()} onChange={(event) => setName(event.target.value)} />
        </Field>
      </form>
    </Drawer>
  );
}

/** Picks the folder a request moves to. */
export function MoveDrawer({ folders, currentId, busy, onSubmit, onClose }: {
  folders: FolderOption[];
  currentId: string;
  busy: boolean;
  onSubmit: (folderId: string) => void;
  onClose: () => void;
}) {
  const [folderId, setFolderId] = useState(currentId);
  return (
    <Drawer
      title="Move request"
      onClose={onClose}
      footer={(
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="move-form" variant="primary" disabled={busy || folderId === currentId}>{busy ? 'Moving…' : 'Move request'}</Button>
        </div>
      )}
    >
      <form id="move-form" onSubmit={(event) => { event.preventDefault(); if (folderId !== currentId) onSubmit(folderId); }}>
        <Field label="Folder">
          <Select value={folderId} onChange={(event) => setFolderId(event.target.value)}>
            {folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.path}</option>)}
          </Select>
        </Field>
      </form>
    </Drawer>
  );
}

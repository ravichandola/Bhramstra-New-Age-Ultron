import { Button, Field, Input, Select } from '@bhramastra/ui';
import { useState, type FormEvent } from 'react';
import type { FolderOption } from '../../domain/savedRequests';
import { Drawer } from '../../shared/drawer';
import type { SaveTarget } from './useRequestDocument';

/** Names a new saved request and picks where it goes. With no collection yet, it also names the first one. */
export function SaveRequestDrawer({ folders, defaultName, saving, onSave, onClose }: {
  folders: FolderOption[];
  defaultName: string;
  saving: boolean;
  onSave: (target: SaveTarget) => Promise<boolean>;
  onClose: () => void;
}) {
  const [name, setName] = useState(defaultName);
  const [folderId, setFolderId] = useState(folders[0]?.id ?? '');
  const [collection, setCollection] = useState('My requests');
  const [touched, setTouched] = useState(false);
  const first = folders.length === 0;
  const nameError = touched && !name.trim() ? 'Enter a name.' : undefined;
  const collectionError = touched && first && !collection.trim() ? 'Enter a name for the collection.' : undefined;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (!name.trim() || (first && !collection.trim())) return;
    if (await onSave({ name: name.trim(), folderId: first ? null : folderId, collectionName: collection.trim() })) onClose();
  }

  return (
    <Drawer
      title="Save request"
      lead="Saved requests are shared with this workspace."
      onClose={onClose}
      footer={(
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="save-request-form" variant="primary" disabled={saving}>{saving ? 'Saving…' : 'Save request'}</Button>
        </div>
      )}
    >
      <form id="save-request-form" onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Name" error={nameError}>
          <Input value={name} maxLength={200} autoFocus onChange={(event) => setName(event.target.value)} />
        </Field>
        {first ? (
          <Field label="Collection" hint="The first collection for this workspace." error={collectionError}>
            <Input value={collection} maxLength={200} onChange={(event) => setCollection(event.target.value)} />
          </Field>
        ) : (
          <Field label="Folder">
            <Select value={folderId} onChange={(event) => setFolderId(event.target.value)}>
              {folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.path}</option>)}
            </Select>
          </Field>
        )}
        <p className="m-0 text-[12px] text-muted">
          Variable values are shared with workspace members. Values of token, password, key and similar variables are not saved.
        </p>
      </form>
    </Drawer>
  );
}

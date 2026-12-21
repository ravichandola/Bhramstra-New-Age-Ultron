import { Button, Note } from '@bhramastra/ui';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { Drawer } from '../../shared/drawer';

export type ExportFormat = 'postman_v2_1';

/** Slugifies a folder name into a safe filename without path separators. */
export function exportFileName(name: string, format: ExportFormat): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'collection';
  return format === 'postman_v2_1' ? `${slug}.postman_collection.json` : `${slug}.json`;
}

/** Triggers a browser JSON download using a Blob and temporary `<a download>` element. */
export function downloadJsonFile(fileName: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Export dialog for downloading a collection or folder without secret values or file bytes. */
export function ExportCollectionDrawer({ folderName, requestCount, busy, onExport, onClose }: {
  folderName: string;
  requestCount: number;
  busy: boolean;
  onExport: (format: ExportFormat) => void;
  onClose: () => void;
}) {
  const [format, setFormat] = useState<ExportFormat>('postman_v2_1');

  return (
    <Drawer
      title={`Export "${folderName}"`}
      onClose={onClose}
      footer={(
        <div className="flex w-full items-center justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || requestCount === 0} onClick={() => onExport(format)}>
            <Download size={14} aria-hidden="true" />
            {busy ? 'Exporting…' : 'Export JSON'}
          </Button>
        </div>
      )}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="wb-export-format" className="text-[12px] font-medium text-text">Format</label>
          <select
            id="wb-export-format"
            value={format}
            onChange={(event) => setFormat(event.target.value as ExportFormat)}
            className="rounded-lg border border-line bg-card px-3 py-2 text-[13px] text-text outline-none focus:border-accent"
          >
            <option value="postman_v2_1">Postman Collection v2.1 (JSON)</option>
          </select>
        </div>
        <p className="m-0 text-[13px] text-muted">
          Includes {requestCount} {requestCount === 1 ? 'request' : 'requests'} and all nested folders under{' '}
          <strong className="text-text">{folderName}</strong>.
        </p>
        <Note>
          Secret values and local file bytes are never exported. Authentication settings become empty{' '}
          <code>{'{{variable}}'}</code> placeholders you can fill in after importing.
        </Note>
      </div>
    </Drawer>
  );
}

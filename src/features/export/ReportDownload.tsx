import { Download } from 'lucide-react';
import { useId, useState } from 'react';
import { downloadFile } from '../../services/exportService';
import { ExportPreview } from './ExportPreview';

export interface ExportFormat {
  extension: string;
  label: string;
  mimeType: string;
  serialize: () => string;
}

export function ReportDownload({ filenameBase, formats, testIdPrefix = 'export' }: {
  filenameBase: string;
  formats: [ExportFormat, ...ExportFormat[]];
  /** Starts every test id here, so two downloads on one screen can be told apart. */
  testIdPrefix?: string;
}) {
  const formatId = useId();
  const [extension, setExtension] = useState(formats[0].extension);
  const [downloaded, setDownloaded] = useState('');
  const format = formats.find((option) => option.extension === extension) ?? formats[0];
  const title = `${filenameBase}.${format.extension}`;
  const content = format.serialize();
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  const exportReport = async () => {
    if (exporting) return;
    setExporting(true);
    setError('');
    try {
      await downloadFile(title, content, format.mimeType);
      setDownloaded(title);
    } catch {
      setError('The report could not be downloaded. Try again.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      {formats.length > 1 && (
      <fieldset disabled={exporting} data-testid={`${testIdPrefix}-format`} className="m-0 grid min-w-0 grid-cols-2 gap-2 border-0 p-0">
        <legend className="mb-1.5 text-[12px] font-semibold text-muted">File format</legend>
        {formats.map((format) => (
          <label key={format.extension} className="relative min-w-0">
            <input
              type="radio"
              name={formatId}
              value={format.extension}
              checked={extension === format.extension}
              onChange={() => {
                setExtension(format.extension);
                setDownloaded('');
                setError('');
              }}
              className="peer sr-only"
            />
            <span className="theme-surface flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 py-2 text-[12px] text-muted peer-checked:border-accent peer-checked:bg-accent/10 peer-checked:text-text peer-focus-visible:outline peer-focus-visible:outline-accent peer-disabled:cursor-not-allowed peer-disabled:opacity-50">
              <span aria-hidden="true" className="size-3 shrink-0 rounded-full border border-current">
                {extension === format.extension && <span className="m-0.5 block size-1.5 rounded-full bg-accent-text" />}
              </span>
              {format.label}
            </span>
          </label>
        ))}
      </fieldset>
      )}
      <button
        type="button"
        data-testid={`${testIdPrefix}-download-btn`}
        disabled={exporting}
        onClick={() => void exportReport()}
        className="theme-surface inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[var(--radius-btn)] bg-accent px-3 text-[13px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-45"
      >
        <Download size={15} aria-hidden="true" />
        {exporting ? 'Exporting…' : 'Export'}
      </button>
      {error && <p role="alert" className="m-0 text-[12px] text-danger">{error}</p>}
      {downloaded && (
        <p role="status" data-testid={`${testIdPrefix}-status`} className="m-0 text-[12px] text-success [overflow-wrap:anywhere]">
          Exported {downloaded}
        </p>
      )}
      <ExportPreview key={title} title={title} content={content} testId={`${testIdPrefix}-preview`} />
    </div>
  );
}

import { Paperclip, Trash2, X } from 'lucide-react';
import { useId } from 'react';
import type { DraftMultipartPart } from './draftRequest';
import { formatBytesCompact } from './workbenchFormat';

const MAX_MB = 25;
const MAX_BYTES = MAX_MB * 1024 * 1024;

interface MultipartPartsEditorProps {
  parts: DraftMultipartPart[];
  disabled?: boolean;
  onChange: (parts: DraftMultipartPart[]) => void;
  onAdd: () => void;
}

/** Editor for multipart/form-data text and file parts. Picked files stay in page memory only and are never saved. */
export function MultipartPartsEditor({ parts, disabled = false, onChange, onAdd }: MultipartPartsEditorProps) {
  const headingId = useId();
  const update = (id: number, patch: Partial<DraftMultipartPart>) => {
    onChange(parts.map((part) => (part.id === id ? { ...part, ...patch } : part)));
  };

  const totalBytes = parts.reduce(
    (sum, part) => sum + (part.enabled && part.kind === 'file' && part.file ? part.file.size : 0),
    0,
  );
  const overLimit = totalBytes > MAX_BYTES;

  return (
    <fieldset aria-labelledby={headingId} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span id={headingId} className="text-[11px] font-semibold uppercase tracking-wider text-wb-dim">Form parts</span>
          {totalBytes > 0 && (
            <span
              role="status"
              aria-live="polite"
              className={`rounded-full px-2 py-0.5 font-mono text-[10.5px] ${
                overLimit
                  ? 'border border-wb-method-delete/30 bg-wb-method-delete/10 text-wb-method-delete'
                  : 'bg-wb-elevated text-wb-muted'
              }`}
            >
              {formatBytesCompact(totalBytes)} / {MAX_MB} MB
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onAdd}
          className="rounded-md border-0 bg-transparent px-2 py-1 text-[12px] font-medium text-wb-muted transition hover:bg-wb-elevated hover:text-wb-accent-soft focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-wb-accent/55"
        >
          + Add Part
        </button>
      </div>

      <p className="m-0 text-[11.5px] text-wb-dim">
        Files stay in this browser tab only and are never saved with the request.
      </p>

      {parts.length === 0 ? (
        <p className="m-0 rounded-xl border border-dashed border-wb-line px-3 py-6 text-center text-[12px] text-wb-dim">
          No form parts yet. Click <strong className="text-wb-muted">+ Add Part</strong> to add a text or file field.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {parts.map((part, index) => {
            const label = `Part ${index + 1}`;
            const inputId = `${headingId}-file-${part.id}`;
            return (
              <div
                key={part.id}
                className="group flex flex-wrap items-center gap-2 rounded-xl border border-wb-line bg-wb-panel/70 p-2 transition hover:border-wb-line-strong focus-within:border-wb-accent/45"
              >
                <button
                  type="button"
                  role="switch"
                  aria-checked={part.enabled}
                  aria-label={`Enable ${label}`}
                  onClick={() => update(part.id, { enabled: !part.enabled })}
                  className={`relative flex h-4 w-7 flex-none items-center rounded-full border-0 p-0.5 transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-wb-accent/55 ${part.enabled ? 'bg-wb-accent' : 'bg-wb-line-strong'}`}
                >
                  <span
                    className={`size-3 rounded-full bg-wb-on-accent transition-transform ${part.enabled ? 'translate-x-3' : 'translate-x-0'}`}
                  />
                </button>

                <input
                  type="text"
                  aria-label={`${label} name`}
                  value={part.key}
                  placeholder="Field name"
                  onChange={(event) => update(part.id, { key: event.target.value })}
                  className="min-w-[8rem] flex-1 rounded-md border border-wb-line bg-wb-obsidian/60 px-2 py-1 font-mono text-[12px] text-wb-text outline-none placeholder:text-wb-dim focus:border-wb-accent/55"
                />

                <select
                  aria-label={`${label} type`}
                  value={part.kind}
                  onChange={(event) => {
                    const nextKind = event.target.value === 'file' ? 'file' : 'text';
                    update(part.id, {
                      kind: nextKind,
                      ...(nextKind === 'text' ? { file: undefined, fileRef: '' } : { value: '' }),
                    });
                  }}
                  className="rounded-md border border-wb-line bg-wb-panel px-2 py-1 text-[12px] text-wb-text outline-none focus:border-wb-accent/55"
                >
                  <option value="text" className="bg-wb-panel">Text</option>
                  <option value="file" className="bg-wb-panel">File</option>
                </select>

                {part.kind === 'text' ? (
                  <input
                    type="text"
                    aria-label={`${label} value`}
                    value={part.value}
                    placeholder="Value (supports {{var}})"
                    autoComplete="off"
                    onChange={(event) => update(part.id, { value: event.target.value })}
                    className="min-w-[10rem] flex-[1.5] rounded-md border border-wb-line bg-wb-obsidian/60 px-2 py-1 font-mono text-[12px] text-wb-muted outline-none placeholder:text-wb-dim focus:border-wb-accent/55 focus:text-wb-text"
                  />
                ) : (
                  <div className="flex min-w-[12rem] flex-[1.5] flex-wrap items-center gap-1.5">
                    <label
                      htmlFor={inputId}
                      className={`inline-flex items-center gap-1.5 rounded-md border border-wb-line bg-wb-elevated px-2.5 py-1 text-[11.5px] font-medium text-wb-text transition focus-within:ring-1 focus-within:ring-wb-accent/45 ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-wb-hover'}`}
                    >
                      <Paperclip size={12} aria-hidden="true" className="text-wb-muted" />
                      <span>{part.file ? 'Change file…' : 'Choose file…'}</span>
                      <input
                        id={inputId}
                        type="file"
                        aria-label={`${part.file ? 'Change file…' : 'Choose file…'} (${label})`}
                        className="sr-only"
                        onChange={(event) => {
                          const picked = event.target.files?.[0];
                          event.target.value = '';
                          if (!picked) return;
                          update(part.id, {
                            file: picked,
                            fileRef: picked.name,
                            contentType: part.contentType || picked.type || 'application/octet-stream',
                          });
                        }}
                      />
                    </label>
                    {part.file ? (
                      <span className="inline-flex min-w-0 items-center gap-1 rounded-md bg-wb-obsidian/70 px-2 py-0.5 font-mono text-[11px] text-wb-text">
                        <span className="max-w-[10rem] truncate">{part.file.name}</span>
                        <span className="flex-none text-wb-dim">({formatBytesCompact(part.file.size)})</span>
                        <button
                          type="button"
                          aria-label={`Clear file for ${label}`}
                          onClick={() => update(part.id, { file: undefined })}
                          className="flex size-5 items-center justify-center rounded border-0 bg-transparent p-0 text-wb-dim hover:text-wb-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-wb-accent/55"
                        >
                          <X size={11} aria-hidden="true" />
                        </button>
                      </span>
                    ) : part.fileRef ? (
                      <span className="truncate font-mono text-[11px] text-wb-dim">Hint: {part.fileRef}</span>
                    ) : null}
                  </div>
                )}

                <input
                  type="text"
                  aria-label={`${label} content type`}
                  value={part.contentType}
                  placeholder={part.kind === 'file' ? 'application/octet-stream' : 'Content-Type (optional)'}
                  onChange={(event) => update(part.id, { contentType: event.target.value })}
                  className="w-36 rounded-md border border-wb-line bg-wb-obsidian/60 px-2 py-1 font-mono text-[11px] text-wb-muted outline-none placeholder:text-wb-dim focus:border-wb-accent/55 focus:text-wb-text"
                />

                <button
                  type="button"
                  aria-label={`Remove ${label}`}
                  title="Delete"
                  onClick={() => onChange(parts.filter((entry) => entry.id !== part.id))}
                  className="flex size-8 flex-none items-center justify-center rounded-lg border-0 bg-transparent text-wb-dim opacity-70 transition hover:bg-wb-method-delete/12 hover:text-wb-method-delete focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-wb-accent/55"
                >
                  <Trash2 size={14} aria-hidden="true" />
                  <span className="sr-only">Remove</span>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}

import { SPEC_HUB_LIMITS, type SpecSnapshot, type SpecValidationReport } from '@bhramastra/api-contracts';
import { Badge, Button, Field, Input, Note, Textarea } from '@bhramastra/ui';
import { AlertTriangle, CheckCircle2, FileUp, Globe, Loader2, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import { parseSpecWithHash, type SpecFormat } from '../../domain/specHub';
import { useSpecUrlFetch } from '../api-workbench/useSpecUrlFetch';

export interface SpecImportSubmission {
  title: string;
  source: string;
  format: SpecFormat;
  note: string;
  snapshot: SpecSnapshot;
  validation: SpecValidationReport;
  contentHash: string;
}

/**
 * Import dialog for Swagger 2.0 / OpenAPI 3.0 / 3.1 specs (file upload, paste, or URL fetch).
 * Parses and validates strictly in the browser before creating a spec or saving a new revision.
 */
export function SpecImportModal({
  open,
  mode,
  defaultTitle,
  workspaceId,
  userId,
  onClose,
  onSubmit,
}: {
  open: boolean;
  mode: 'create' | 'revision';
  defaultTitle?: string;
  workspaceId: string;
  userId?: string;
  onClose: () => void;
  onSubmit: (submission: SpecImportSubmission) => Promise<void>;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const closingFromPropRef = useRef(false);

  const [specUrl, setSpecUrl] = useState('');
  const [source, setSource] = useState('');
  const [title, setTitle] = useState(defaultTitle ?? '');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<{
    format: SpecFormat;
    snapshot: SpecSnapshot;
    validation: SpecValidationReport;
    contentHash: string;
  } | null>(null);

  const urlFetch = useSpecUrlFetch(userId, workspaceId);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      setError(null);
      setPreview(null);
      setSaving(false);
      setTitle(defaultTitle ?? '');
      setNote(mode === 'revision' ? 'Imported updated specification' : 'Initial import');
      urlFetch.clearError();
      if (!dialog.open) dialog.showModal();
    } else {
      urlFetch.cancel();
      if (dialog.open) {
        closingFromPropRef.current = true;
        dialog.close();
      }
    }
  }, [open, defaultTitle, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const validateSource = async (raw: string) => {
    setError(null);
    const parsed = await parseSpecWithHash(raw);
    if (!parsed.ok) {
      setPreview(null);
      setError(parsed.error);
      return;
    }
    setPreview({
      format: parsed.format,
      snapshot: parsed.snapshot,
      validation: parsed.validation,
      contentHash: parsed.contentHash,
    });
    if (mode === 'create' && !title.trim()) {
      setTitle(parsed.snapshot.title);
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    urlFetch.cancel();
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > SPEC_HUB_LIMITS.maxBytes) {
      setError(`File is too large. Maximum supported size is ${Math.round(SPEC_HUB_LIMITS.maxBytes / (1024 * 1024))} MB.`);
      return;
    }
    try {
      const text = await file.text();
      setSource(text);
      await validateSource(text);
    } catch {
      setError('Could not read the selected file.');
    }
  };

  const handleFetchUrl = async () => {
    setError(null);
    const fetched = await urlFetch.fetchUrl(specUrl);
    if (fetched === null) return;
    setSource(fetched.text);
    await validateSource(fetched.text);
  };

  const handleSave = async () => {
    if (!preview || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        title: title.trim() || preview.snapshot.title,
        source,
        format: preview.format,
        note: note.trim(),
        snapshot: preview.snapshot,
        validation: preview.validation,
        contentHash: preview.contentHash,
      });
      setSource('');
      setSpecUrl('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save specification.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={() => {
        urlFetch.cancel();
        if (closingFromPropRef.current) {
          closingFromPropRef.current = false;
          return;
        }
        onClose();
      }}
      className="m-auto w-[min(94vw,46rem)] overflow-hidden rounded-[var(--radius-card)] border border-line bg-card p-0 text-text shadow-soft backdrop:bg-scrim backdrop:backdrop-blur-xs"
    >
      <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div>
          <h2 id={titleId} className="m-0 text-[16px] font-bold text-text">
            {mode === 'revision' ? 'Import new specification revision' : 'Import OpenAPI / Swagger specification'}
          </h2>
          <p className="m-0 mt-0.5 text-[12.5px] text-muted">
            Parsed and validated locally in your browser. External $ref links are never followed.
          </p>
        </div>
        <button
          type="button"
          aria-label="Close import dialog"
          disabled={saving}
          onClick={() => {
            urlFetch.cancel();
            onClose();
          }}
          className="flex size-8 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-muted hover:bg-bg hover:text-text disabled:opacity-40"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="flex max-h-[75vh] flex-col gap-4 overflow-y-auto p-5">
        {!preview ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.yaml,.yml,application/json,application/yaml,text/yaml"
                aria-label="Upload OpenAPI or Swagger file"
                onChange={(e) => void handleFileChange(e)}
                className="sr-only"
              />
              <Button size="small" onClick={() => fileInputRef.current?.click()}>
                <FileUp size={14} aria-hidden="true" />
                Choose JSON / YAML file
              </Button>
              <span className="text-[12px] text-muted">Swagger 2.0, OpenAPI 3.0, or 3.1 (max 2 MB)</span>
            </div>

            <Field label="Or fetch from URL">
              <div className="flex flex-wrap gap-2">
                <Input
                  type="url"
                  value={specUrl}
                  onChange={(e) => setSpecUrl(e.target.value)}
                  placeholder="https://api.example.com/openapi.yaml"
                  className="min-w-[14rem] flex-1 font-mono text-[12.5px]"
                />
                {urlFetch.state.phase === 'fetching' ? (
                  <Button size="small" onClick={urlFetch.cancel}>
                    <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                    Cancel
                  </Button>
                ) : (
                  <Button size="small" onClick={() => void handleFetchUrl()}>
                    <Globe size={14} aria-hidden="true" />
                    Fetch URL
                  </Button>
                )}
              </div>
              {urlFetch.state.phase === 'error' && (
                <p role="alert" className="m-0 mt-1 text-[12px] text-danger">{urlFetch.state.message}</p>
              )}
            </Field>

            <Field label="Or paste OpenAPI / Swagger (YAML or JSON)">
              <Textarea
                rows={10}
                value={source}
                onChange={(e) => setSource(e.target.value)}
                spellCheck={false}
                placeholder={'openapi: 3.0.3\ninfo:\n  title: Login API\n  version: 1.0.0\npaths:\n  /api/login:\n    post:\n      summary: Sign in'}
                className="font-mono text-[12.5px] leading-5"
              />
            </Field>

            {error && <Note tone="error" live="assertive">{error}</Note>}

            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <Button onClick={onClose}>Cancel</Button>
              <Button variant="primary" onClick={() => void validateSource(source)}>
                Validate &amp; preview
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="neutral">{preview.snapshot.specVersion}</Badge>
              <Badge tone="neutral">v{preview.snapshot.version}</Badge>
              <Badge tone="neutral">{preview.snapshot.operations.length} endpoints</Badge>
              {preview.validation.valid ? (
                <Badge tone="success">
                  <CheckCircle2 size={12} aria-hidden="true" />
                  Valid contract
                </Badge>
              ) : (
                <Badge tone="danger">
                  <AlertTriangle size={12} aria-hidden="true" />
                  {preview.validation.errors} {preview.validation.errors === 1 ? 'error' : 'errors'}
                </Badge>
              )}
              {preview.validation.warnings > 0 && (
                <Badge tone="warning">{preview.validation.warnings} warnings</Badge>
              )}
            </div>

            {mode === 'create' && (
              <Field label="Specification name">
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={SPEC_HUB_LIMITS.maxTitleChars}
                />
              </Field>
            )}

            <Field label="Revision note (optional)">
              <Input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={SPEC_HUB_LIMITS.maxNoteChars}
                placeholder="What changed in this version?"
              />
            </Field>

            {preview.validation.issues.length > 0 && (
              <div className="flex max-h-48 flex-col gap-1.5 overflow-y-auto rounded-[var(--radius-btn)] border border-line bg-bg p-3">
                {preview.validation.issues.slice(0, 20).map((issue, idx) => (
                  <div key={`${issue.code}-${issue.location}-${idx}`} className="flex items-start gap-2 text-[12px]">
                    <Badge tone={issue.severity === 'error' ? 'danger' : issue.severity === 'warning' ? 'warning' : 'neutral'}>
                      {issue.severity}
                    </Badge>
                    <span className="min-w-0 flex-1 text-text">{issue.message}</span>
                  </div>
                ))}
                {preview.validation.issues.length > 20 && (
                  <p className="m-0 text-[11.5px] text-muted">
                    +{preview.validation.issues.length - 20} more issues visible in Overview &amp; Validation.
                  </p>
                )}
              </div>
            )}

            {error && <Note tone="error" live="assertive">{error}</Note>}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
              <Button disabled={saving} onClick={() => setPreview(null)}>Back</Button>
              <div className="flex gap-2">
                <Button disabled={saving} onClick={onClose}>Cancel</Button>
                <Button variant="primary" disabled={saving} onClick={() => void handleSave()}>
                  {saving ? 'Saving…' : mode === 'revision' ? 'Save as new revision' : 'Save specification'}
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}

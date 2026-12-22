import type { SpecField, SpecMethod, SpecOperationSnapshot, SpecSnapshot, SpecValidationReport } from '@bhramastra/api-contracts';
import { Badge, Button, Card, Field, Input, Note, Select, Textarea } from '@bhramastra/ui';
import { AlertTriangle, CheckCircle2, Code2, Download, ListPlus, Plus, Save, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  convertSpecFormat,
  parseAndValidateSpec,
  parseSpecWithHash,
  serializeSnapshot,
  type SpecFormat,
} from '../../domain/specHub';
import { methodToneClass } from './specBadges';

const METHODS: SpecMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const FIELD_TYPES = ['string', 'number', 'integer', 'boolean', 'object', 'array'] as const;

function bumpMinorVersion(version: string): string {
  const parts = version.split('.');
  if (parts.length === 3 && parts.every((p) => /^\d+$/.test(p))) {
    return `${parts[0]}.${Number(parts[1]) + 1}.0`;
  }
  return version;
}

function downloadTextFile(filename: string, text: string, mime: string) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Dual-mode specification editor:
 * 1. Structured Blueprint editor for fast collaborative API design (no YAML required)
 * 2. Raw YAML / JSON editor with live automatic validation and revision saving
 */
export function SpecEditorTab({
  source,
  format,
  snapshot,
  validation,
  onSaveRevision,
}: {
  source: string;
  format: SpecFormat;
  snapshot: SpecSnapshot;
  validation: SpecValidationReport;
  onSaveRevision: (input: {
    source: string;
    format: SpecFormat;
    note: string;
    snapshot: SpecSnapshot;
    validation: SpecValidationReport;
    contentHash: string;
  }) => Promise<void>;
}) {
  const [mode, setMode] = useState<'structured' | 'source'>('structured');
  const [draftFormat, setDraftFormat] = useState<SpecFormat>(format);
  const [draftSource, setDraftSource] = useState(source);
  const [draftSnapshot, setDraftSnapshot] = useState<SpecSnapshot>(snapshot);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [note, setNote] = useState('');
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveValidation, setLiveValidation] = useState<SpecValidationReport>(validation);
  const [saving, setSaving] = useState(false);

  // Sync editor state when the user picks a different spec or revision.
  useEffect(() => {
    setDraftFormat(format);
    setDraftSource(source);
    setDraftSnapshot(snapshot);
    setLiveValidation(validation);
    setLiveError(null);
    setNote('');
    setSelectedIdx(0);
  }, [source, format, snapshot, validation]);

  const activeOp: SpecOperationSnapshot | undefined = draftSnapshot.operations[selectedIdx];

  const syncFromSource = (text: string) => {
    setDraftSource(text);
    const parsed = parseAndValidateSpec(text);
    if (!parsed.ok) {
      setLiveError(parsed.error);
      return;
    }
    setLiveError(null);
    setDraftSnapshot(parsed.snapshot);
    setLiveValidation(parsed.validation);
  };

  const updateSnapshot = (next: SpecSnapshot) => {
    setDraftSnapshot(next);
    const serialized = serializeSnapshot(next, draftFormat);
    setDraftSource(serialized);
    const parsed = parseAndValidateSpec(serialized);
    if (parsed.ok) {
      setLiveError(null);
      setLiveValidation(parsed.validation);
    }
  };

  const updateOp = (patch: Partial<SpecOperationSnapshot>) => {
    if (!activeOp) return;
    const ops = draftSnapshot.operations.map((op, i) => (i === selectedIdx ? { ...op, ...patch } : op));
    updateSnapshot({ ...draftSnapshot, operations: ops });
  };

  const addEndpoint = () => {
    const nextOp: SpecOperationSnapshot = {
      method: 'POST',
      pathTemplate: `/api/resource-${draftSnapshot.operations.length + 1}`,
      summary: 'New endpoint',
      tags: ['General'],
      deprecated: false,
      securityRequired: false,
      securitySchemes: [],
      parameters: [],
      requestBodyContentType: 'application/json',
      requestBodyRequired: true,
      requestBodyFields: [{ name: 'name', type: 'string', required: true }],
      responses: [{ status: '200', description: 'OK', contentType: 'application/json', fields: [{ name: 'id', type: 'string', required: true }] }],
    };
    const nextOps = [...draftSnapshot.operations, nextOp];
    updateSnapshot({ ...draftSnapshot, operations: nextOps });
    setSelectedIdx(nextOps.length - 1);
  };

  const removeEndpoint = (idx: number) => {
    const nextOps = draftSnapshot.operations.filter((_, i) => i !== idx);
    updateSnapshot({ ...draftSnapshot, operations: nextOps });
    setSelectedIdx(Math.max(0, Math.min(selectedIdx, nextOps.length - 1)));
  };

  const updateReqField = (idx: number, patch: Partial<SpecField>) => {
    if (!activeOp) return;
    const fields = activeOp.requestBodyFields.map((f, i) => (i === idx ? { ...f, ...patch } : f));
    updateOp({ requestBodyFields: fields, requestBodyContentType: activeOp.requestBodyContentType || 'application/json' });
  };

  const updateRespField = (respIdx: number, fieldIdx: number, patch: Partial<SpecField>) => {
    if (!activeOp) return;
    const responses = activeOp.responses.map((r, ri) => (
      ri === respIdx
        ? { ...r, fields: r.fields.map((f, fi) => (fi === fieldIdx ? { ...f, ...patch } : f)) }
        : r
    ));
    updateOp({ responses });
  };

  const handleToggleFormat = (nextFormat: SpecFormat) => {
    if (nextFormat === draftFormat) return;
    const converted = convertSpecFormat(draftSource, nextFormat);
    if (!converted.ok) {
      setLiveError(converted.error);
      return;
    }
    setDraftFormat(nextFormat);
    setDraftSource(converted.text);
    setLiveError(null);
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const parsed = await parseSpecWithHash(draftSource);
      if (!parsed.ok) {
        setLiveError(parsed.error);
        return;
      }
      await onSaveRevision({
        source: draftSource,
        format: parsed.format,
        note: note.trim(),
        snapshot: parsed.snapshot,
        validation: parsed.validation,
        contentHash: parsed.contentHash,
      });
      setNote('');
    } finally {
      setSaving(false);
    }
  };

  const slug = draftSnapshot.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'api-spec';

  return (
    <div className="flex flex-col gap-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="small" variant={mode === 'structured' ? 'primary' : 'ghost'} onClick={() => setMode('structured')}>
            <ListPlus size={14} aria-hidden="true" />
            Structured blueprint
          </Button>
          <Button size="small" variant={mode === 'source' ? 'primary' : 'ghost'} onClick={() => setMode('source')}>
            <Code2 size={14} aria-hidden="true" />
            OpenAPI source ({draftFormat.toUpperCase()})
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {liveValidation.valid ? (
            <Badge tone="success">
              <CheckCircle2 size={12} aria-hidden="true" />
              Valid
            </Badge>
          ) : (
            <Badge tone="danger">
              <AlertTriangle size={12} aria-hidden="true" />
              {liveValidation.errors} errors
            </Badge>
          )}
          <Button
            size="small"
            onClick={() => downloadTextFile(
              `${slug}.${draftFormat}`,
              draftSource,
              draftFormat === 'json' ? 'application/json' : 'application/yaml',
            )}
          >
            <Download size={13} aria-hidden="true" />
            Download {draftFormat.toUpperCase()}
          </Button>
        </div>
      </div>

      {/* Save bar */}
      <Card size="compact" className="flex flex-wrap items-end gap-3">
        <Field label="API version" className="w-28">
          <Input
            value={draftSnapshot.version}
            onChange={(e) => updateSnapshot({ ...draftSnapshot, version: e.target.value })}
            aria-label="API version"
          />
        </Field>
        <Button size="small" onClick={() => updateSnapshot({ ...draftSnapshot, version: bumpMinorVersion(draftSnapshot.version) })}>
          Bump minor
        </Button>
        <Field label="Revision note" className="min-w-[14rem] flex-1">
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Renamed userId to customerId in /api/login response"
            aria-label="Revision note"
          />
        </Field>
        <Button variant="primary" disabled={saving || Boolean(liveError)} onClick={() => void handleSave()}>
          <Save size={14} aria-hidden="true" />
          {saving ? 'Saving…' : 'Save new revision'}
        </Button>
      </Card>

      {liveError && <Note tone="error" live="assertive">{liveError}</Note>}

      {mode === 'source' ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-medium text-muted">Edit raw OpenAPI / Swagger specification</span>
            <div className="flex gap-1.5">
              <Button size="small" variant={draftFormat === 'yaml' ? 'primary' : 'ghost'} onClick={() => handleToggleFormat('yaml')}>YAML</Button>
              <Button size="small" variant={draftFormat === 'json' ? 'primary' : 'ghost'} onClick={() => handleToggleFormat('json')}>JSON</Button>
            </div>
          </div>
          <Textarea
            rows={20}
            value={draftSource}
            onChange={(e) => syncFromSource(e.target.value)}
            spellCheck={false}
            aria-label="OpenAPI specification source"
            className="font-mono text-[12.5px] leading-5"
          />
        </div>
      ) : (
        <div className="grid grid-cols-[minmax(220px,280px)_minmax(0,1fr)] items-start gap-4 max-[860px]:grid-cols-1">
          {/* Endpoint list */}
          <Card size="compact" className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <b className="text-[13px] text-text">Endpoints ({draftSnapshot.operations.length})</b>
              <Button size="small" onClick={addEndpoint}>
                <Plus size={13} aria-hidden="true" />
                Add
              </Button>
            </div>
            <div className="flex flex-col gap-1">
              {draftSnapshot.operations.map((op, idx) => (
                <button
                  key={`${op.method}:${op.pathTemplate}:${idx}`}
                  type="button"
                  onClick={() => setSelectedIdx(idx)}
                  className={`flex cursor-pointer items-center gap-2 rounded-[var(--radius-btn)] border px-2.5 py-2 text-left text-[12.5px] ${
                    idx === selectedIdx
                      ? 'border-accent/60 bg-accent/10 text-text'
                      : 'border-transparent bg-transparent text-muted hover:bg-bg hover:text-text'
                  }`}
                >
                  <span className={`inline-flex w-12 flex-none items-center justify-center rounded border px-1 py-0.5 font-mono text-[10px] font-semibold ${methodToneClass(op.method)}`}>
                    {op.method}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-mono">{op.pathTemplate}</span>
                </button>
              ))}
            </div>
          </Card>

          {/* Active endpoint editor */}
          {activeOp ? (
            <Card className="flex flex-col gap-4">
              <div className="flex flex-wrap items-end gap-3">
                <Field label="Method" className="w-28">
                  <Select
                    aria-label="Endpoint method"
                    value={activeOp.method}
                    onChange={(e) => updateOp({ method: e.target.value as SpecMethod })}
                  >
                    {METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                  </Select>
                </Field>
                <Field label="Path" className="min-w-[12rem] flex-1">
                  <Input
                    aria-label="Endpoint path"
                    value={activeOp.pathTemplate}
                    onChange={(e) => updateOp({ pathTemplate: e.target.value.startsWith('/') ? e.target.value : `/${e.target.value}` })}
                    className="font-mono"
                  />
                </Field>
                <Button size="small" variant="danger" onClick={() => removeEndpoint(selectedIdx)} aria-label="Delete endpoint">
                  <Trash2 size={14} aria-hidden="true" />
                </Button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Summary">
                  <Input
                    aria-label="Endpoint summary"
                    value={activeOp.summary ?? ''}
                    onChange={(e) => updateOp({ summary: e.target.value || undefined })}
                  />
                </Field>
                <Field label="Tags (comma separated)">
                  <Input
                    aria-label="Endpoint tags"
                    value={activeOp.tags.join(', ')}
                    onChange={(e) => updateOp({ tags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean) })}
                  />
                </Field>
              </div>

              {/* Request fields */}
              <div className="flex flex-col gap-2 border-t border-line pt-3">
                <div className="flex items-center justify-between gap-2">
                  <b className="text-[13px] text-text">Request body fields</b>
                  <Button
                    size="small"
                    onClick={() => updateOp({
                      requestBodyContentType: activeOp.requestBodyContentType || 'application/json',
                      requestBodyFields: [...activeOp.requestBodyFields, { name: `field${activeOp.requestBodyFields.length + 1}`, type: 'string', required: false }],
                    })}
                  >
                    <Plus size={13} aria-hidden="true" />
                    Add field
                  </Button>
                </div>
                {activeOp.requestBodyFields.length === 0 ? (
                  <p className="m-0 text-[12px] text-muted">No request body fields defined.</p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {activeOp.requestBodyFields.map((field, fIdx) => (
                      <div key={fIdx} className="flex flex-wrap items-center gap-2">
                        <Input
                          aria-label={`Request field ${fIdx + 1} name`}
                          value={field.name}
                          onChange={(e) => updateReqField(fIdx, { name: e.target.value })}
                          className="min-w-[9rem] flex-1 font-mono text-[12.5px]"
                        />
                        <Select
                          aria-label={`Request field ${fIdx + 1} type`}
                          value={field.type}
                          onChange={(e) => updateReqField(fIdx, { type: e.target.value })}
                          className="w-28"
                        >
                          {FIELD_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                        </Select>
                        <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-muted">
                          <input
                            type="checkbox"
                            checked={field.required}
                            onChange={(e) => updateReqField(fIdx, { required: e.target.checked })}
                          />
                          Required
                        </label>
                        <Button
                          size="small"
                          onClick={() => updateOp({ requestBodyFields: activeOp.requestBodyFields.filter((_, i) => i !== fIdx) })}
                          aria-label={`Remove request field ${field.name}`}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Response statuses & fields */}
              <div className="flex flex-col gap-3 border-t border-line pt-3">
                <div className="flex items-center justify-between gap-2">
                  <b className="text-[13px] text-text">Responses</b>
                  <Button
                    size="small"
                    onClick={() => updateOp({
                      responses: [...activeOp.responses, { status: '400', description: 'Bad Request', contentType: 'application/json', fields: [] }],
                    })}
                  >
                    <Plus size={13} aria-hidden="true" />
                    Add response
                  </Button>
                </div>
                {activeOp.responses.map((resp, rIdx) => (
                  <div key={rIdx} className="flex flex-col gap-2 rounded-[var(--radius-btn)] border border-line bg-bg p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        aria-label={`Response ${rIdx + 1} status`}
                        value={resp.status}
                        onChange={(e) => updateOp({ responses: activeOp.responses.map((r, i) => (i === rIdx ? { ...r, status: e.target.value } : r)) })}
                        className="w-20 font-mono text-[12.5px]"
                      />
                      <Input
                        aria-label={`Response ${rIdx + 1} description`}
                        value={resp.description ?? ''}
                        placeholder="Description"
                        onChange={(e) => updateOp({ responses: activeOp.responses.map((r, i) => (i === rIdx ? { ...r, description: e.target.value } : r)) })}
                        className="min-w-[10rem] flex-1"
                      />
                      <Button
                        size="small"
                        onClick={() => updateOp({
                          responses: activeOp.responses.map((r, i) => (
                            i === rIdx
                              ? { ...r, contentType: r.contentType || 'application/json', fields: [...r.fields, { name: `prop${r.fields.length + 1}`, type: 'string', required: false }] }
                              : r
                          )),
                        })}
                      >
                        <Plus size={12} aria-hidden="true" />
                        Field
                      </Button>
                      <Button
                        size="small"
                        onClick={() => updateOp({ responses: activeOp.responses.filter((_, i) => i !== rIdx) })}
                        aria-label={`Remove response ${resp.status}`}
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </Button>
                    </div>

                    {resp.fields.map((field, fIdx) => (
                      <div key={fIdx} className="flex flex-wrap items-center gap-2 pl-3">
                        <Input
                          aria-label={`Response ${resp.status} field ${fIdx + 1} name`}
                          value={field.name}
                          onChange={(e) => updateRespField(rIdx, fIdx, { name: e.target.value })}
                          className="min-w-[9rem] flex-1 font-mono text-[12px]"
                        />
                        <Select
                          aria-label={`Response ${resp.status} field ${fIdx + 1} type`}
                          value={field.type}
                          onChange={(e) => updateRespField(rIdx, fIdx, { type: e.target.value })}
                          className="w-28"
                        >
                          {FIELD_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                        </Select>
                        <Button
                          size="small"
                          onClick={() => updateOp({
                            responses: activeOp.responses.map((r, i) => (
                              i === rIdx ? { ...r, fields: r.fields.filter((_, fi) => fi !== fIdx) } : r
                            )),
                          })}
                          aria-label={`Remove response field ${field.name}`}
                        >
                          <Trash2 size={12} aria-hidden="true" />
                        </Button>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </Card>
          ) : (
            <Note>Add an endpoint to begin designing the blueprint.</Note>
          )}
        </div>
      )}
    </div>
  );
}

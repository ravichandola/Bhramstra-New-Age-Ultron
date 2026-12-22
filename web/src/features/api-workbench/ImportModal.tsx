import { Button } from '@bhramastra/ui';
import { AlertTriangle, CheckCircle2, FileJson, FileUp, Globe, Loader2, ShieldAlert, Terminal, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useServices } from '../../application/services';
import {
  IMPORT_LIMITS,
  parseCurlImport,
  parseOpenApiImport,
  parsePostmanImport,
  reconcileImportPlan,
  type ImportPlan,
  type ImportSourceKind,
} from '../../domain/importers';
import { SAVED_REQUEST_LIMITS } from '@bhramastra/api-contracts';
import { buildTree, type SavedTree } from '../../domain/savedRequests';
import { useFeedback } from '../../shared/feedback';
import { message } from '../../shared/useLoad';
import { useSpecUrlFetch } from './useSpecUrlFetch';
import { methodBadgeClass, requestNameIncludesMethod, stripLeadingMethodPrefix } from './workbenchFormat';

const STATUS_BADGE = {
  supported: { label: 'Ready', className: 'border-wb-method-get/30 bg-wb-method-get/12 text-wb-method-get' },
  warning: { label: 'Warning', className: 'border-wb-method-post/30 bg-wb-method-post/12 text-wb-method-post' },
  manual: { label: 'Manual', className: 'border-wb-method-delete/30 bg-wb-method-delete/12 text-wb-method-delete' },
} as const;

/**
 * Preview-first importer modal (WB-IMP-01..04):
 * parses Swagger 2.0 / OpenAPI 3.0 / 3.1 (file, paste, or URL) and cURL strictly in the browser,
 * strips example secrets, shows counts/warnings/duplicates, and saves only after confirmation.
 */
export function ImportModal({
  open,
  workspaceId,
  userId,
  tree,
  onClose,
  onImported,
}: {
  open: boolean;
  workspaceId: string;
  userId?: string;
  tree: SavedTree | null;
  onClose: () => void;
  onImported: () => void | Promise<void>;
}) {
  const { savedRequests } = useServices();
  const { toast } = useFeedback();
  const titleId = useId();
  const tabsId = useId();
  const collectionId = useId();
  const urlInputId = useId();
  const specTextId = useId();
  const curlTextId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedOutsideRef = useRef(false);
  const closingFromPropRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const postmanFileRef = useRef<HTMLInputElement | null>(null);
  const collectionInputRef = useRef<HTMLInputElement | null>(null);

  const [source, setSource] = useState<ImportSourceKind>('openapi');
  const [specUrl, setSpecUrl] = useState('');
  const [specText, setSpecText] = useState('');
  const [specSourceUrl, setSpecSourceUrl] = useState<string>();
  const [postmanText, setPostmanText] = useState('');
  const [curlText, setCurlText] = useState('');
  const postmanTextId = useId();
  const [parseError, setParseError] = useState<string | null>(null);
  const [rawPlan, setRawPlan] = useState<ImportPlan | null>(null);
  const [targetCollection, setTargetCollection] = useState('');
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const urlFetch = useSpecUrlFetch(userId, workspaceId);

  const existingCollections = useMemo(
    () => (tree ? [...new Set(buildTree(tree).map((node) => node.name))] : []),
    [tree],
  );

  const plan = useMemo(
    () => (rawPlan ? reconcileImportPlan(rawPlan, tree, targetCollection) : null),
    [rawPlan, tree, targetCollection],
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      setParseError(null);
      setImportError(null);
      setRawPlan(null);
      setProgress(null);
      setImporting(false);
      urlFetch.clearError();
      if (!dialog.open) dialog.showModal();
    } else {
      urlFetch.cancel();
      if (dialog.open) {
        closingFromPropRef.current = true;
        dialog.close();
      }
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-sync default selection whenever the target collection changes so "Already exists" items never stay auto-checked.
  const applyTargetCollection = (nextName: string) => {
    setTargetCollection(nextName);
    if (rawPlan) {
      const reconciled = reconcileImportPlan(rawPlan, tree, nextName);
      setSelectedIds(new Set(reconciled.items.filter((item) => item.action === 'add').map((item) => item.id)));
    }
  };

  const applyPlan = (nextPlan: ImportPlan) => {
    const defaultCollection = nextPlan.source === 'curl' && existingCollections[0] ? existingCollections[0] : nextPlan.title;
    const reconciled = reconcileImportPlan(nextPlan, tree, defaultCollection);
    setRawPlan(nextPlan);
    setTargetCollection(defaultCollection);
    setSelectedIds(new Set(reconciled.items.filter((item) => item.action === 'add').map((item) => item.id)));
    setParseError(null);
    setImportError(null);
    queueMicrotask(() => collectionInputRef.current?.focus());
  };

  const parseForSource = (kind: ImportSourceKind, text: string, sourceUrl?: string) =>
    kind === 'openapi'
      ? parseOpenApiImport(text, sourceUrl)
      : kind === 'postman'
        ? parsePostmanImport(text)
        : parseCurlImport(text);

  const handlePreview = (textOverride?: string) => {
    urlFetch.cancel();
    setParseError(null);
    const currentText = source === 'openapi' ? specText : source === 'postman' ? postmanText : curlText;
    const result = parseForSource(source, textOverride ?? currentText, source === 'openapi' ? specSourceUrl : undefined);
    if (!result.ok) {
      setParseError(result.error);
      return;
    }
    applyPlan(result.plan);
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>, kind: 'openapi' | 'postman' = 'openapi') => {
    urlFetch.cancel();
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > IMPORT_LIMITS.maxBytes) {
      setParseError(`File is too large. The maximum supported size is ${Math.round(IMPORT_LIMITS.maxBytes / (1024 * 1024))} MB.`);
      return;
    }
    try {
      const content = await file.text();
      if (kind === 'postman') setPostmanText(content);
      else {
        setSpecText(content);
        setSpecSourceUrl(undefined);
      }
      setParseError(null);
      const result = parseForSource(kind, content);
      if (!result.ok) {
        setParseError(result.error);
        return;
      }
      applyPlan(result.plan);
    } catch {
      setParseError('Could not read the selected file.');
    }
  };

  const handleFetchUrl = async () => {
    setParseError(null);
    const fetched = await urlFetch.fetchUrl(specUrl);
    if (fetched === null) return;
    setSpecText(fetched.text);
    setSpecSourceUrl(fetched.sourceUrl);
    const result = parseOpenApiImport(fetched.text, fetched.sourceUrl);
    if (!result.ok) {
      setParseError(result.error);
      return;
    }
    applyPlan(result.plan);
  };

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };

  const handleConfirmImport = async () => {
    if (!plan || importing) return;
    const collectionName = targetCollection.trim();
    if (!collectionName) {
      setImportError('Enter a collection name.');
      return;
    }
    const chosen = plan.items.filter((item) => selectedIds.has(item.id));
    if (chosen.length === 0) return;

    setImporting(true);
    setImportError(null);
    const folderCache = new Map<string, string>();

    const seedFolderCache = () => {
      if (!tree) return;
      const walk = (nodes: ReturnType<typeof buildTree>, prefix: string[]) => {
        for (const node of nodes) {
          const path = [...prefix, node.name.trim().toLowerCase()];
          folderCache.set(path.join('\0'), node.id);
          walk(node.folders, path);
        }
      };
      walk(buildTree(tree), []);
    };
    seedFolderCache();

    const ensureFolder = async (pathSegments: string[]): Promise<string> => {
      let parentId: string | null = null;
      const walked: string[] = [];
      for (const segment of pathSegments) {
        const clean = segment.trim();
        walked.push(clean.toLowerCase());
        const key = walked.join('\0');
        const cached = folderCache.get(key);
        if (cached) {
          parentId = cached;
          continue;
        }
        const created = await savedRequests.createFolder(workspaceId, parentId, clean);
        folderCache.set(key, created.id);
        parentId = created.id;
      }
      return parentId!;
    };

    let saved = 0;
    let failed = 0;
    let firstError: string | null = null;
    const savedIds = new Set<string>();

    try {
      for (let i = 0; i < chosen.length; i++) {
        const item = chosen[i]!;
        setProgress(`Importing ${i + 1} of ${chosen.length}…`);
        try {
          const folderId = await ensureFolder([collectionName, ...item.folderPath]);
          await savedRequests.create(workspaceId, folderId, item.name, item.content);
          saved++;
          savedIds.add(item.id);
        } catch (error) {
          failed++;
          firstError ??= message(error);
        }
      }
      await onImported();
      if (failed === 0) {
        toast(`Imported ${saved} ${saved === 1 ? 'request' : 'requests'} into "${collectionName}".`);
        onClose();
      } else {
        // Uncheck items that already saved so retrying only sends the failed ones.
        setSelectedIds((prev) => new Set([...prev].filter((id) => !savedIds.has(id))));
        setImportError(`Imported ${saved}, failed ${failed}. ${firstError ?? ''}`.trim());
        toast(`Imported ${saved} of ${chosen.length} requests.`, 'error');
      }
    } finally {
      setImporting(false);
      setProgress(null);
    }
  };

  const isOutside = (event: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
  };

  const selectedCount = plan ? plan.items.filter((item) => selectedIds.has(item.id)).length : 0;
  const skippedCount = plan ? plan.items.filter((item) => item.action === 'skip').length : 0;
  const warningCount = plan ? plan.items.filter((item) => item.status === 'warning').length : 0;
  const manualCount = plan ? plan.items.filter((item) => item.status === 'manual').length : 0;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: importing ? 'none' : 'any' } as Record<string, string>)}
      onCancel={(event) => {
        if (importing) event.preventDefault();
      }}
      onClose={(event) => {
        event.currentTarget.returnValue = '';
        urlFetch.cancel();
        if (closingFromPropRef.current) {
          closingFromPropRef.current = false;
          return;
        }
        onClose();
      }}
      onPointerDown={(event) => {
        pressedOutsideRef.current = !importing && isOutside(event);
      }}
      onPointerUp={(event) => {
        if (pressedOutsideRef.current && !importing && isOutside(event)) event.currentTarget.close();
      }}
      className="wb-glass-bar m-auto w-[min(95vw,48rem)] overflow-hidden rounded-2xl border border-wb-line-strong bg-wb-panel p-0 text-wb-text backdrop:bg-scrim backdrop:backdrop-blur-xs"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-3 border-b border-wb-line px-5 py-3.5">
        <div>
          <h1 id={titleId} className="m-0 text-[15px] font-semibold text-wb-text">Import requests</h1>
          <p className="m-0 mt-0.5 text-[11.5px] text-wb-dim">
            Parsed locally in your browser. Example tokens, keys, and passwords are never saved. Scripts are never run.
          </p>
        </div>
        <button
          type="button"
          aria-label="Close import"
          disabled={importing}
          onClick={() => {
            urlFetch.cancel();
            onClose();
          }}
          className="flex size-8 flex-none items-center justify-center rounded-lg border-0 bg-transparent text-wb-muted transition hover:bg-wb-hover hover:text-wb-text disabled:opacity-40"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      {!plan ? (
        <div className="flex flex-col gap-4 p-5">
          {/* Source tabs */}
          <div role="tablist" aria-label="Import source" className="flex gap-1 overflow-x-auto border-b border-wb-line">
            {([
              { id: 'openapi', label: 'OpenAPI / Swagger', Icon: FileUp },
              { id: 'postman', label: 'Postman v2.1', Icon: FileJson },
              { id: 'curl', label: 'cURL', Icon: Terminal },
            ] as const).map(({ id, label, Icon }, index, list) => {
              const selected = source === id;
              return (
                <button
                  key={id}
                  id={`${tabsId}-tab-${id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  aria-controls={selected ? `${tabsId}-panel-${id}` : undefined}
                  onKeyDown={(event) => {
                    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return;
                    event.preventDefault();
                    const nextIdx = event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? list.length - 1
                        : (index + (event.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length;
                    const next = list[nextIdx]!.id;
                    urlFetch.cancel();
                    setSource(next);
                    setParseError(null);
                    document.getElementById(`${tabsId}-tab-${next}`)?.focus();
                  }}
                  onClick={() => {
                    urlFetch.cancel();
                    setSource(id);
                    setParseError(null);
                  }}
                  className="relative inline-flex flex-none items-center gap-1.5 whitespace-nowrap border-0 bg-transparent px-3 py-2 text-[12.5px] font-medium text-wb-muted transition hover:text-wb-text aria-[selected=true]:text-wb-text aria-[selected=true]:after:absolute aria-[selected=true]:after:inset-x-0 aria-[selected=true]:after:bottom-0 aria-[selected=true]:after:border-b-2 aria-[selected=true]:after:border-wb-accent"
                >
                  <Icon size={14} aria-hidden="true" />
                  {label}
                </button>
              );
            })}
          </div>

          <div
            id={`${tabsId}-panel-${source}`}
            role="tabpanel"
            aria-labelledby={`${tabsId}-tab-${source}`}
            className="flex flex-col gap-4"
          >
            {source === 'openapi' ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,.yaml,.yml,application/json,application/yaml,text/yaml"
                    aria-label="Upload OpenAPI or Swagger file"
                    onChange={(event) => void handleFileChange(event)}
                    className="sr-only"
                  />
                  <Button onClick={() => fileInputRef.current?.click()} size="small">
                    <FileUp size={14} aria-hidden="true" />
                    Choose JSON / YAML file
                  </Button>
                  <span className="text-[11.5px] text-wb-dim">Max 2 MB, up to 200 endpoints</span>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor={urlInputId} className="text-[11.5px] font-semibold text-wb-muted">
                    Or fetch from URL
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <input
                      id={urlInputId}
                      type="url"
                      value={specUrl}
                      onChange={(event) => setSpecUrl(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && urlFetch.state.phase !== 'fetching') {
                          event.preventDefault();
                          void handleFetchUrl();
                        }
                      }}
                      placeholder="https://api.example.com/openapi.json"
                      spellCheck={false}
                      className="min-w-[14rem] flex-1 rounded-lg border border-wb-line bg-wb-obsidian px-3 py-1.5 font-mono text-[12px] text-wb-text outline-none placeholder:text-wb-dim focus:border-wb-accent/60"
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
                  {urlFetch.state.phase === 'fetching' && (
                    <p role="status" className="m-0 text-[11.5px] text-wb-muted">{urlFetch.state.message}</p>
                  )}
                  {urlFetch.state.phase === 'error' && (
                    <p role="alert" className="m-0 text-[11.5px] text-wb-method-delete">{urlFetch.state.message}</p>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor={specTextId} className="text-[11.5px] font-semibold text-wb-muted">
                    Or paste Swagger 2.0 / OpenAPI 3.0 / 3.1 (JSON or YAML)
                  </label>
                  <textarea
                    id={specTextId}
                    rows={8}
                    value={specText}
                    spellCheck={false}
                    onChange={(event) => {
                      urlFetch.cancel();
                      setSpecText(event.target.value);
                      setSpecSourceUrl(undefined);
                    }}
                    placeholder={'openapi: 3.0.3\ninfo:\n  title: My API\npaths:\n  /items:\n    get:\n      summary: List items'}
                    className="wb-scroll w-full resize-y rounded-xl border border-wb-line bg-wb-obsidian p-3 font-mono text-[12px] leading-5 text-wb-text outline-none placeholder:text-wb-dim focus:border-wb-accent/60"
                  />
                </div>
              </>
            ) : source === 'postman' ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={postmanFileRef}
                    type="file"
                    accept=".json,application/json"
                    aria-label="Upload Postman v2.1 collection file"
                    onChange={(event) => void handleFileChange(event, 'postman')}
                    className="sr-only"
                  />
                  <Button onClick={() => postmanFileRef.current?.click()} size="small">
                    <FileJson size={14} aria-hidden="true" />
                    Choose Postman JSON file
                  </Button>
                  <span className="text-[11.5px] text-wb-dim">Max 2 MB, up to 200 requests</span>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor={postmanTextId} className="text-[11.5px] font-semibold text-wb-muted">
                    Or paste Postman Collection v2.1 JSON
                  </label>
                  <textarea
                    id={postmanTextId}
                    rows={8}
                    value={postmanText}
                    spellCheck={false}
                    onChange={(event) => setPostmanText(event.target.value)}
                    placeholder={'{\n  "info": { "name": "My Collection", "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },\n  "item": []\n}'}
                    className="wb-scroll w-full resize-y rounded-xl border border-wb-line bg-wb-obsidian p-3 font-mono text-[12px] leading-5 text-wb-text outline-none placeholder:text-wb-dim focus:border-wb-accent/60"
                  />
                </div>
              </>
            ) : (
              <div className="flex flex-col gap-1.5">
                <label htmlFor={curlTextId} className="text-[11.5px] font-semibold text-wb-muted">
                  Paste cURL command
                </label>
                <textarea
                  id={curlTextId}
                  rows={7}
                  value={curlText}
                  spellCheck={false}
                  onChange={(event) => setCurlText(event.target.value)}
                  placeholder={`curl -X POST https://api.example.com/v1/items \\\n  -H "Content-Type: application/json" \\\n  -d '{"name":"Sample"}'`}
                  className="wb-scroll w-full resize-y rounded-xl border border-wb-line bg-wb-obsidian p-3 font-mono text-[12px] leading-5 text-wb-text outline-none placeholder:text-wb-dim focus:border-wb-accent/60"
                />
              </div>
            )}

            {parseError && (
              <p role="alert" className="m-0 rounded-lg border border-wb-method-delete/30 bg-wb-method-delete/10 px-3 py-2 text-[12px] text-wb-method-delete">
                {parseError}
              </p>
            )}

            <div className="flex justify-end gap-2 border-t border-wb-line pt-3">
              <Button onClick={onClose}>Cancel</Button>
              <Button variant="primary" onClick={() => handlePreview()}>Preview import</Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex max-h-[75vh] flex-col gap-3 p-5">
          {/* Target collection + summary pills */}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex min-w-[14rem] flex-1 flex-col gap-1">
              <label htmlFor={collectionId} className="text-[11.5px] font-semibold text-wb-muted">
                Target collection
              </label>
              <input
                ref={collectionInputRef}
                id={collectionId}
                list={`${collectionId}-list`}
                type="text"
                maxLength={SAVED_REQUEST_LIMITS.nameChars}
                value={targetCollection}
                disabled={importing}
                onChange={(event) => applyTargetCollection(event.target.value)}
                className="rounded-lg border border-wb-line bg-wb-obsidian px-3 py-1.5 text-[12.5px] font-medium text-wb-text outline-none focus:border-wb-accent/60"
              />
              <datalist id={`${collectionId}-list`}>
                {existingCollections.map((name) => <option key={name} value={name} />)}
              </datalist>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
              {plan.specVersion && (
                <span className="rounded-full border border-wb-line bg-wb-elevated px-2.5 py-0.5 text-wb-muted">
                  {plan.specVersion}
                </span>
              )}
              <span className="rounded-full border border-wb-method-get/30 bg-wb-method-get/12 px-2.5 py-0.5 text-wb-method-get">
                {selectedCount} selected
              </span>
              {skippedCount > 0 && (
                <span className="rounded-full border border-wb-line bg-wb-elevated px-2.5 py-0.5 text-wb-muted">
                  {skippedCount} existing
                </span>
              )}
              {warningCount > 0 && (
                <span className="rounded-full border border-wb-method-post/30 bg-wb-method-post/12 px-2.5 py-0.5 text-wb-method-post">
                  {warningCount} with warnings
                </span>
              )}
              {manualCount > 0 && (
                <span className="rounded-full border border-wb-method-delete/30 bg-wb-method-delete/12 px-2.5 py-0.5 text-wb-method-delete">
                  {manualCount} manual
                </span>
              )}
            </div>
          </div>

          {plan.missingSecrets.length > 0 && (
            <div className="flex items-start gap-2 rounded-xl border border-wb-method-post/30 bg-wb-method-post/10 px-3 py-2 text-[12px] text-wb-method-post">
              <ShieldAlert size={15} className="mt-0.5 flex-none" aria-hidden="true" />
              <span>
                Set these secrets in the extension after importing (<strong>Authentication → Set secret…</strong>):{' '}
                <code className="font-mono">{plan.missingSecrets.join(', ')}</code>
              </span>
            </div>
          )}

          {plan.warnings.length > 0 && (
            <ul className="m-0 flex list-disc flex-col gap-1 rounded-xl border border-wb-line bg-wb-obsidian/65 px-7 py-2 text-[11.5px] text-wb-muted">
              {plan.warnings.map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          )}

          {/* Item preview list */}
          <div className="wb-scroll flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto rounded-xl border border-wb-line bg-wb-obsidian/45 p-2">
            {plan.items.map((item) => {
              const checked = selectedIds.has(item.id);
              const badge = STATUS_BADGE[item.status];
              const baseUrl = item.content.variables.find((variable) => variable.key === 'baseUrl')?.value;
              const displayUrl = baseUrl && /^https?:\/\//i.test(baseUrl)
                ? item.url.replace(/^\{\{baseUrl\}\}/, () => baseUrl)
                : item.url;
              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-1 rounded-lg border border-transparent bg-wb-panel/70 px-3 py-2 transition hover:border-wb-line-strong"
                >
                  <label className="flex cursor-pointer items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={importing}
                      onChange={() => toggleItem(item.id)}
                      className="flex-none"
                    />
                    <span className={`inline-flex w-12 flex-none items-center justify-center rounded px-1 py-0.5 font-mono text-[9px] font-semibold leading-tight tracking-tight ${methodBadgeClass(item.method)}`}>
                      {item.method}
                    </span>
                    <span className={`min-w-0 flex-1 truncate font-medium text-wb-text ${requestNameIncludesMethod(item.name, item.method) ? 'font-mono text-[12px]' : 'text-[12.5px]'}`}>
                      {stripLeadingMethodPrefix(item.name, item.method)}
                    </span>
                    {item.folderPath.length > 0 && (
                      <span className="hidden max-w-[9rem] truncate rounded bg-wb-elevated px-2 py-0.5 text-[10.5px] text-wb-dim sm:inline-block">
                        {item.folderPath.join(' / ')}
                      </span>
                    )}
                    {item.action === 'skip' && (
                      <span className="flex-none rounded-full border border-wb-line bg-wb-elevated px-2 py-0.5 text-[10px] font-medium text-wb-muted">
                        Already exists
                      </span>
                    )}
                    <span className={`inline-flex flex-none items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}>
                      {item.status === 'supported' ? <CheckCircle2 size={10} aria-hidden="true" /> : <AlertTriangle size={10} aria-hidden="true" />}
                      {badge.label}
                    </span>
                  </label>
                  <div className="pl-6 font-mono text-[11px] text-wb-dim break-all">{displayUrl}</div>
                  {item.warnings.length > 0 && (
                    <ul className="m-0 list-disc pl-10 text-[11px] text-wb-method-post">
                      {item.warnings.map((w) => <li key={w}>{w}</li>)}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>

          {importError && (
            <p role="alert" className="m-0 rounded-lg border border-wb-method-delete/30 bg-wb-method-delete/10 px-3 py-2 text-[12px] text-wb-method-delete">
              {importError}
            </p>
          )}
          {progress && (
            <p role="status" className="m-0 flex items-center gap-2 text-[12px] text-wb-muted">
              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              {progress}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-wb-line pt-3">
            <Button disabled={importing} onClick={() => setRawPlan(null)}>
              Back
            </Button>
            <div className="flex gap-2">
              <Button disabled={importing} onClick={onClose}>Cancel</Button>
              <Button
                variant="primary"
                disabled={importing || selectedCount === 0}
                onClick={() => void handleConfirmImport()}
              >
                {importing ? 'Importing…' : `Import ${selectedCount} ${selectedCount === 1 ? 'request' : 'requests'}`}
              </Button>
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}

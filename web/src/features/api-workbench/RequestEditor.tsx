import { ArrowRight, Check, ChevronDown, Copy, Loader2 } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { nextRowId } from './draftContent';
import { cloneDraft, draftOrigin, draftRequest, METHODS, previewDraft, resolveOAuth, secretNameOf, type Draft, type Preview, type RowGroup } from './draftRequest';
import { AuthSection } from './AuthSection';
import { RequestRows } from './RequestRows';
import { SecretStatus, SECRET_MESSAGE } from './SecretStatus';
import { OAuthTokenStatus, OAUTH_MESSAGE } from './OAuthTokenStatus';
import { useOAuthStatus } from './useOAuthStatus';
import { CONNECTION_MESSAGE } from './connectionMessages';
import { useSecretCheck } from './useSecretCheck';
import type { WorkbenchSecrets } from './useWorkbenchSecrets';
import { ResponseViewer } from './ResponseViewer';
import { VariableUrlInput } from './VariableUrlInput';
import { isBusy } from './sendState';
import { SendProgress } from './SendProgress';
import type { WorkbenchSend } from './useWorkbenchSend';
import { profileVariableMap, type VariableProfile } from './variableProfiles';
import { buildCurlCommand, methodTextClass, prettyJson, resolveInlineUrl } from './workbenchFormat';

type RequestTab = 'params' | 'auth' | 'headers' | 'body' | 'variables' | 'preview';
type ResponseLayout = 'bottom' | 'right';

const LAYOUT_KEY = 'bhramastra:wb:response-layout';

function readLayout(): ResponseLayout {
  try {
    return window.localStorage.getItem(LAYOUT_KEY) === 'right' ? 'right' : 'bottom';
  } catch {
    return 'bottom';
  }
}

function saveLayout(next: ResponseLayout) {
  try {
    window.localStorage.setItem(LAYOUT_KEY, next);
  } catch {
    // Ignore storage errors (private browsing, quota).
  }
}

const TABS: Array<{ id: RequestTab; label: string }> = [
  { id: 'params', label: 'Params' },
  { id: 'auth', label: 'Auth' },
  { id: 'headers', label: 'Headers' },
  { id: 'body', label: 'Body' },
  { id: 'variables', label: 'Variables' },
  { id: 'preview', label: 'Preview' },
];

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy selection copy.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/** Split-pane Obsidian IDE matching the mockup: Floating Request Bar + Single-tab Builder | Full-height Response Viewer. */
export function RequestEditor({ draft, onChange, send, onSendStarted, secrets, toolbar, readOnly = false, activeProfile, onUpdateProfileVariable, onOpenProfiles }: {
  draft: Draft;
  onChange: (draft: Draft) => void;
  send?: WorkbenchSend;
  /** Called with an isolated snapshot of the draft right before a send starts. */
  onSendStarted?: (sentDraft: Draft) => void;
  /** Asks the extension which secrets are set. Without it, authentication can be edited but not sent. */
  secrets?: WorkbenchSecrets;
  toolbar?: ReactNode;
  /** True when the opened request cannot be read by this Console and must stay read-only. */
  readOnly?: boolean;
  activeProfile?: VariableProfile | null;
  onUpdateProfileVariable?: (name: string, nextValue: string) => void;
  onOpenProfiles?: () => void;
}) {
  const tabsId = useId();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [activeTab, setActiveTab] = useState<RequestTab>('params');
  const [responseLayout, setResponseLayout] = useState<ResponseLayout>(readLayout);
  const [bodyFormatError, setBodyFormatError] = useState<string | null>(null);
  const [copiedCurl, setCopiedCurl] = useState(false);

  const toggleResponseLayout = () => {
    setResponseLayout((current) => {
      const next: ResponseLayout = current === 'bottom' ? 'right' : 'bottom';
      saveLayout(next);
      return next;
    });
  };
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setPreview(null);
    setBodyFormatError(null);
  }, [draft]);

  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
  }, []);

  /** Why the last Send did not go out, when it was a missing secret or an extension that cannot send with one. */
  const [blocked, setBlocked] = useState<string | null>(null);
  useEffect(() => setBlocked(null), [draft]);

  const secretName = secretNameOf(draft.auth);

  const change = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });

  const add = (group: RowGroup) => {
    const row = { id: nextRowId(draft), key: '', value: '', enabled: true };
    change({ [group]: [...draft[group], row] });
  };

  const upsertVariable = (name: string, nextValue: string) => {
    const existing = draft.variables.find((row) => row.key.trim() === name);
    if (existing) {
      change({
        variables: draft.variables.map((row) => row.id === existing.id ? { ...row, value: nextValue } : row),
      });
    } else {
      change({
        variables: [...draft.variables, { id: nextRowId(draft), key: name, value: nextValue, enabled: true }],
      });
    }
  };

  const profileVars = useMemo(() => profileVariableMap(activeProfile), [activeProfile]);
  const origin = draftOrigin(draft, profileVars);
  const oauthTarget = useMemo(() => resolveOAuth(draft, profileVars), [draft, profileVars]);
  // The client secret belongs to the token address, not the API's.
  const secretOrigin = draft.auth.type === 'oauth2' ? oauthTarget?.tokenOrigin ?? null : origin;
  const secretCheck = useSecretCheck(secrets, secretOrigin, secretName);
  const oauth = useOAuthStatus(secrets, oauthTarget);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (readOnly) return;
    setPreview(previewDraft(draft, profileVars));
    setActiveTab('preview');
  };

  // Which draft Send started with: if the person edits or opens another request while it waits, the answer is dropped.
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const sendDraft = async () => {
    if (readOnly) return;
    setBlocked(null);
    const started = draft;
    const checked = previewDraft(draft, profileVars);
    setPreview(checked);
    if ('error' in checked) {
      setActiveTab('preview');
      return;
    }
    // A secret that is not set stops the send here, naming it, before anything is opened or sent.
    const stop = (message: string) => { setBlocked(message); setActiveTab('auth'); };
    const target = resolveOAuth(draft, profileVars);
    const secretAddress = draft.auth.type === 'oauth2' ? target?.tokenOrigin ?? null : checked.origin;
    if (secretName && secretAddress) {
      const found = secrets ? await secrets.status(secretAddress, [secretName]) : null;
      if (draftRef.current !== started) return;
      if (!found) return stop('Connect the Bhramastra extension to send requests with authentication.');
      if (found.status === 'incompatible') return stop(SECRET_MESSAGE.incompatible);
      if (found.status !== 'ready') return stop(CONNECTION_MESSAGE[found.status]);
      if (!found.set.includes(secretName)) return stop(`Set the secret "${secretName}" for ${secretAddress} before sending.`);
    }
    // Authorization code needs a person to sign in once: say so here rather than send without a token.
    if (target?.oauth.grant === 'authorization_code' && secrets) {
      const found = await secrets.oauthStatus(target);
      if (draftRef.current !== started) return;
      if (found.status === 'incompatible') return stop(OAUTH_MESSAGE.incompatible);
      if (found.status === 'ready' && found.token === 'none') return stop('Get a token under Authentication before sending.');
    }
    const built = draftRequest(draft, profileVars);
    if (!('error' in built) && send?.available && !send.busy) {
      // Call send first and snapshot only when the send actually starts (handles rapid back-to-back calls).
      if (send.send(built) !== false) onSendStarted?.(cloneDraft(started));
    }
  };

  const onEditorKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!readOnly && (event.metaKey || event.ctrlKey) && event.key === 'Enter' && send?.available && !send.busy) {
      event.preventDefault();
      void sendDraft();
    }
  };

  const resolvedInline = useMemo(() => resolveInlineUrl(draft, profileVars), [draft, profileVars]);
  const curlCommand = useMemo(() => buildCurlCommand(draft, profileVars), [draft, profileVars]);
  const bodyLineCount = useMemo(() => Math.max(1, draft.text.split('\n').length), [draft.text]);

  const counts: Partial<Record<RequestTab, number>> = {
    params: draft.query.filter((r) => r.enabled && r.key.trim()).length,
    headers: draft.headers.filter((r) => r.enabled && r.key.trim()).length,
    variables: draft.variables.filter((r) => r.key.trim()).length,
  };

  const handleCopyCurl = async () => {
    if (await copyTextSafe(curlCommand)) {
      setCopiedCurl(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedCurl(false), 1800);
    }
  };

  const handlePrettifyBody = () => {
    const result = prettyJson(draft.text);
    if (!result.ok) {
      setBodyFormatError(result.error);
      return;
    }
    setBodyFormatError(null);
    change({ text: result.text });
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft' && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const nextIndex = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? TABS.length - 1
        : (index + (event.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length;
    setActiveTab(TABS[nextIndex]!.id);
    const siblings = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button[role="tab"]');
    siblings?.[nextIndex]?.focus();
  };

  const busy = send ? isBusy(send.state) : false;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden" onKeyDown={onEditorKeyDown}>
      {toolbar}

      {/* Split Workspace: Postman Bottom default, toggleable to Right side-by-side */}
      <div className={`flex min-h-0 flex-1 flex-col overflow-hidden ${responseLayout === 'right' ? 'lg:flex-row' : ''}`}>
        {/* Request Pane: Floating Request Bar + Single-tab Editor */}
        <section
          aria-labelledby="workbench-request-title"
          className={`relative z-20 flex min-w-0 flex-col bg-wb-obsidian/40 ${
            responseLayout === 'right'
              ? 'min-h-[min(320px,58%)] flex-1 border-b border-wb-line lg:min-h-0 lg:border-b-0 lg:border-r'
              : 'h-[47%] min-h-[min(320px,58%)] flex-none border-b border-wb-line'
          }`}
        >
          <h2 id="workbench-request-title" className="sr-only">Request</h2>

          {/* Unified Floating Request Bar */}
          <form onSubmit={submit} className="flex-none p-3.5 sm:p-4">
            <fieldset disabled={readOnly} className="m-0 min-w-0 border-0 p-0">
            <div className="wb-glass-bar flex flex-col items-stretch gap-2 rounded-2xl border border-wb-line bg-wb-panel p-1.5 transition focus-within:border-wb-accent/45 focus-within:ring-1 focus-within:ring-wb-accent/20 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-center">
                <div className="relative flex-none">
                  <select
                    aria-label="Method"
                    value={draft.method}
                    onChange={(event) => change({ method: event.target.value })}
                    className={`appearance-none border-0 bg-transparent py-2 pl-3 pr-7 font-mono text-[12px] font-semibold outline-none cursor-pointer ${methodTextClass(draft.method)}`}
                  >
                    {METHODS.map((method) => (
                      <option key={method} value={method} className="bg-wb-panel text-wb-text">
                        {method}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={12} aria-hidden="true" className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-wb-dim" />
                </div>

                <span className="h-5 w-px flex-none bg-wb-line-strong" aria-hidden="true" />

                <VariableUrlInput
                  value={draft.url}
                  variables={draft.variables}
                  profileName={activeProfile?.name}
                  profileVariables={activeProfile?.variables}
                  placeholder="https://api.example.com/v1/resource"
                  onChange={(url) => change({ url })}
                  onUpdateVariable={upsertVariable}
                  onUpdateProfileVariable={onUpdateProfileVariable}
                  onOpenVariablesTab={() => setActiveTab('variables')}
                  onOpenProfiles={onOpenProfiles}
                />
              </div>

              <div className="flex flex-none items-center gap-1.5 px-1 sm:px-0">
                <button
                  type="button"
                  aria-label={copiedCurl ? 'Copied cURL' : 'Copy cURL'}
                  title={copiedCurl ? 'Copied cURL' : 'Copy cURL command'}
                  onClick={() => void handleCopyCurl()}
                  className="flex size-9 items-center justify-center rounded-xl border border-transparent bg-transparent text-wb-muted transition hover:border-wb-line-strong hover:bg-wb-hover hover:text-wb-text"
                >
                  {copiedCurl ? <Check size={15} className="text-wb-method-get" aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                </button>

                {send?.busy ? (
                  <button
                    type="button"
                    onClick={send.cancel}
                    className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-wb-line-strong bg-wb-elevated px-4 py-2 text-[12px] font-semibold text-wb-text transition hover:bg-wb-hover sm:flex-none"
                  >
                    <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                    Cancel
                  </button>
                ) : send?.available ? (
                  <button
                    type="button"
                    onClick={() => void sendDraft()}
                    className="wb-btn-send flex flex-1 items-center justify-center gap-1.5 rounded-xl border-0 px-5 py-2 text-[12px] font-semibold tracking-wide transition sm:flex-none"
                  >
                    Send
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={busy}
                    className="wb-btn-send flex flex-1 items-center justify-center gap-1.5 rounded-xl border-0 px-5 py-2 text-[12px] font-semibold tracking-wide transition sm:flex-none"
                  >
                    Validate request
                  </button>
                )}
              </div>
            </div>

            {/* Subtle Resolved URL & Validate / Shortcut row */}
            <div className="mt-2 flex items-center justify-between gap-3 px-2 font-mono text-[11px] text-wb-dim">
              <span className="min-w-0 truncate">
                Resolved: <span className="text-wb-muted">{resolvedInline || '—'}</span>
              </span>
              <span className="flex flex-none items-center gap-3">
                {send?.available && (
                  <button
                    type="submit"
                    disabled={busy}
                    className="border-0 bg-transparent p-0 font-sans text-[11px] font-medium text-wb-muted transition hover:text-wb-accent-soft"
                  >
                    Validate request
                  </button>
                )}
                <span className="hidden text-wb-dim/80 sm:inline">⌘ + Enter to send</span>
              </span>
            </div>

            {blocked && <p role="alert" className="m-0 mt-2 rounded-lg border border-wb-method-delete/30 bg-wb-method-delete/10 px-3 py-1.5 text-[12px] text-wb-method-delete">{blocked}</p>}
            {send && <div className="mt-2 px-1"><SendProgress send={send} /></div>}
            </fieldset>
          </form>

          {/* Horizontal Request Tabs */}
          <div
            role="tablist"
            aria-label="Request sections"
            {...({ focusgroup: 'tablist nomemory' } as Record<string, string>)}
            className="flex flex-none items-center gap-1 overflow-x-auto border-b border-wb-line px-4"
          >
            {TABS.map((tab, index) => {
              const selected = activeTab === tab.id;
              const count = counts[tab.id];
              return (
                <button
                  key={tab.id}
                  id={`${tabsId}-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={selected ? `${tabsId}-panel-${tab.id}` : undefined}
                  {...(selected ? ({ focusgroupstart: '' } as Record<string, string>) : {})}
                  tabIndex={selected ? 0 : -1}
                  onKeyDown={(event) => onTabKeyDown(event, index)}
                  onClick={() => setActiveTab(tab.id)}
                  className="relative flex flex-none items-center gap-1.5 whitespace-nowrap border-0 bg-transparent px-3 py-2.5 text-[12px] font-medium text-wb-muted transition hover:text-wb-text aria-[selected=true]:text-wb-text aria-[selected=true]:after:absolute aria-[selected=true]:after:inset-x-0 aria-[selected=true]:after:bottom-0 aria-[selected=true]:after:border-b-2 aria-[selected=true]:after:border-wb-accent"
                >
                  {tab.label}
                  {count !== undefined && (
                    <span
                      className={`rounded-full px-1.5 py-px font-mono text-[10px] ${
                        tab.id === 'variables' && count > 0
                          ? 'bg-wb-accent/15 text-wb-accent-soft'
                          : count > 0
                            ? 'bg-wb-elevated text-wb-muted'
                            : 'bg-wb-elevated/60 text-wb-dim'
                      }`}
                    >
                      {count}
                    </span>
                  )}
                  {tab.id === 'auth' && draft.auth.type !== 'none' && (
                    <span className="size-1.5 rounded-full bg-wb-accent" aria-hidden="true" />
                  )}
                  {tab.id === 'body' && draft.bodyKind === 'raw' && (
                    <span className="size-1.5 rounded-full bg-wb-accent" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>

          {/* Active Tab Panel (ONLY ONE visible at a time — clean & quiet!) */}
          <div
            id={`${tabsId}-panel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`${tabsId}-tab-${activeTab}`}
            tabIndex={0}
            className="wb-scroll flex min-h-0 flex-1 flex-col overflow-y-auto p-4 pb-5"
          >
            <fieldset disabled={readOnly} className="m-0 flex min-w-0 flex-1 flex-col border-0 p-0">
            {activeTab === 'params' && (
              <RequestRows title="Query parameters" item="Parameter" rows={draft.query} onChange={(query) => change({ query })} onAdd={() => add('query')} />
            )}

            {activeTab === 'auth' && (
              <AuthSection auth={draft.auth} onChange={(auth) => change({ auth })} status={secretName ? <SecretStatus name={secretName} origin={secretOrigin} check={secretCheck} secrets={secrets} /> : undefined} token={draft.auth.type === 'oauth2' ? <OAuthTokenStatus target={oauthTarget} check={oauth.check} secrets={secrets} refresh={oauth.refresh} /> : undefined} />
            )}

            {activeTab === 'headers' && (
              <RequestRows title="Headers" item="Header" rows={draft.headers} onChange={(headers) => change({ headers })} onAdd={() => add('headers')} />
            )}

            {activeTab === 'body' && (
              <div className="flex min-h-0 flex-1 flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label htmlFor="wb-body-format" className="text-[11px] font-semibold uppercase tracking-wider text-wb-dim">Body format</label>
                    <select
                      id="wb-body-format"
                      value={draft.bodyKind}
                      onChange={(event) => change({ bodyKind: event.target.value === 'raw' ? 'raw' : 'none' })}
                      className="rounded-lg border border-wb-line bg-wb-panel px-2.5 py-1 text-[12px] text-wb-text outline-none focus:border-wb-accent/55"
                    >
                      <option value="none" className="bg-wb-panel">No body</option>
                      <option value="raw" className="bg-wb-panel">Raw text</option>
                    </select>
                    {draft.bodyKind === 'raw' && (
                      <input
                        type="text"
                        aria-label="Content type"
                        value={draft.mime}
                        onChange={(event) => change({ mime: event.target.value })}
                        placeholder="application/json"
                        className="w-44 rounded-lg border border-wb-line bg-wb-panel px-2.5 py-1 font-mono text-[11.5px] text-wb-muted outline-none focus:border-wb-accent/55 focus:text-wb-text"
                      />
                    )}
                  </div>
                  {draft.bodyKind === 'raw' && (
                    <button
                      type="button"
                      onClick={handlePrettifyBody}
                      className="rounded-lg border border-wb-line bg-wb-elevated px-2.5 py-1 text-[12px] font-medium text-wb-text transition hover:bg-wb-hover"
                    >
                      Prettify JSON
                    </button>
                  )}
                </div>

                {bodyFormatError && (
                  <p role="alert" className="m-0 rounded-lg border border-wb-method-delete/30 bg-wb-method-delete/10 px-3 py-1.5 text-[12px] text-wb-method-delete">
                    {bodyFormatError}
                  </p>
                )}

                {draft.bodyKind === 'raw' ? (
                  <div className="flex min-h-[150px] flex-1 overflow-hidden rounded-xl border border-wb-line bg-wb-panel focus-within:border-wb-accent/45">
                    <div
                      ref={gutterRef}
                      aria-hidden="true"
                      className="min-w-[2.5rem] flex-none select-none overflow-hidden border-r border-wb-line bg-wb-obsidian/65 px-2.5 py-3 text-right font-mono text-[12px] leading-6 text-wb-dim/60"
                    >
                      {Array.from({ length: bodyLineCount }, (_, i) => (
                        <div key={i + 1}>{i + 1}</div>
                      ))}
                    </div>
                    <textarea
                      aria-label="Body text"
                      value={draft.text}
                      spellCheck={false}
                      placeholder='{\n  "title": "Linear-inspired Workbench",\n  "completed": false\n}'
                      onScroll={(event) => {
                        if (gutterRef.current) gutterRef.current.scrollTop = event.currentTarget.scrollTop;
                      }}
                      onChange={(event) => change({ text: event.target.value })}
                      className="wb-scroll min-w-0 flex-1 resize-none border-0 bg-transparent p-3 font-mono text-[12px] leading-6 text-syntax-string outline-none placeholder:text-wb-dim"
                    />
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-wb-line py-12 text-center text-[12px] text-wb-dim">
                    Select <strong className="text-wb-muted">Raw text</strong> to compose a request payload.
                  </div>
                )}
              </div>
            )}

            {activeTab === 'variables' && (
              <div className="flex flex-col gap-4">
                <p className="m-0 text-[11.5px] text-wb-dim">
                  Use <code className="rounded bg-wb-elevated px-1 py-0.5 font-mono text-wb-accent-soft">{'{{name}}'}</code> anywhere. Request draft variables override active Profile values.
                </p>
                <RequestRows title="Draft variables" item="Variable" rows={draft.variables} toggleRows={false} onChange={(variables) => change({ variables })} onAdd={() => add('variables')} />
                {activeProfile && (
                  <div className="rounded-xl border border-wb-line bg-wb-panel/65 p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-wb-dim">
                        <span className="size-1.5 rounded-full bg-wb-method-get" aria-hidden="true" />
                        From profile: {activeProfile.name}
                      </span>
                      {onOpenProfiles && (
                        <button
                          type="button"
                          onClick={onOpenProfiles}
                          className="border-0 bg-transparent p-0 text-[11.5px] font-medium text-wb-accent-soft hover:underline"
                        >
                          Manage profiles
                        </button>
                      )}
                    </div>
                    <div className="flex flex-col gap-1 font-mono text-[11.5px]">
                      {activeProfile.variables.filter((v) => v.enabled && v.key.trim()).map((v) => (
                        <div key={v.id} className="flex items-center justify-between gap-3 rounded-lg bg-wb-obsidian/70 px-2.5 py-1.5">
                          <span className="text-syntax-key">{`{{${v.key.trim()}}}`}</span>
                          <span className="min-w-0 truncate text-wb-muted">{v.value || '—'}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'preview' && (
              <div role="region" aria-label="Request preview" className="flex flex-col gap-3">
                {preview === null ? (
                  <p className="m-0 rounded-xl border border-dashed border-wb-line px-4 py-8 text-center text-[12px] text-wb-dim">
                    Click <strong className="text-wb-muted">Validate request</strong> to inspect the resolved destination and payload details.
                  </p>
                ) : 'error' in preview ? (
                  <div role="alert" className="rounded-xl border border-wb-method-delete/30 bg-wb-method-delete/10 px-4 py-3 text-[12.5px] text-wb-method-delete">
                    {preview.error}
                  </div>
                ) : (
                  <div role="status" className="flex flex-col gap-3">
                    <div className="rounded-xl border border-wb-method-get/25 bg-wb-method-get/10 px-3.5 py-2 text-[12px] font-medium text-wb-method-get">
                      Request valid. Preview only.
                    </div>
                    <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2.5 rounded-xl border border-wb-line bg-wb-panel p-4 text-[12.5px]">
                      <dt className="text-wb-dim">Method</dt>
                      <dd className={`m-0 font-mono font-semibold ${methodTextClass(preview.method)}`}>{preview.method}</dd>
                      <dt className="text-wb-dim">Destination</dt>
                      <dd className="m-0 break-all font-mono text-wb-text">{preview.origin}</dd>
                      <dt className="text-wb-dim">Query parameters</dt>
                      <dd className="m-0 font-mono text-wb-muted">{preview.queryCount}</dd>
                      <dt className="text-wb-dim">Headers</dt>
                      <dd className="m-0 font-mono text-wb-muted">{preview.headerCount}</dd>
                      {preview.auth && (
                        <>
                          <dt className="text-wb-dim">Authentication</dt>
                          <dd className="m-0 text-wb-muted">{preview.auth}</dd>
                        </>
                      )}
                      <dt className="text-wb-dim">Body</dt>
                      <dd className="m-0 font-mono text-wb-muted">{preview.bodyBytes === null ? 'None' : `${preview.bodyBytes} bytes`}</dd>
                    </dl>
                  </div>
                )}
              </div>
            )}
            </fieldset>
          </div>
        </section>

        {/* Response Pane: Below Request (Postman default) or Right (45% when toggled) */}
        <div
          className={`flex min-h-0 flex-col overflow-hidden ${
            responseLayout === 'right' ? 'min-h-[220px] w-full flex-none lg:min-h-0 lg:w-[45%]' : 'flex-1 w-full'
          }`}
        >
          {send ? (
            <ResponseViewer
              send={send}
              curl={curlCommand}
              embedded
              layout={responseLayout}
              onToggleLayout={toggleResponseLayout}
              onQuickSend={readOnly ? undefined : () => void sendDraft()}
            />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center bg-wb-panel/40 p-6 text-center text-[12px] text-wb-dim">
              Connect the Bhramastra browser extension to send requests.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

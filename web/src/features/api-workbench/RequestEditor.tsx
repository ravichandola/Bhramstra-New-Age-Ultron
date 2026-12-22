import type { AuthProfile, EnvironmentKind } from '@bhramastra/api-contracts';
import { isUrlAllowedByHosts } from '@bhramastra/api-contracts';
import { checkResponse, compileRequest, isCredentialName, type CheckReport } from '@bhramastra/api-core';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@bhramastra/ui';
import { ArrowRight, Check, ChevronDown, Copy, Loader2, MoreVertical, Paperclip, Settings, Terminal, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { rowsToSpecs, testErrors } from '../../domain/requestTests';
import { displayValue, type RunVariables } from '../../domain/runVariables';
import { nextRowId } from './draftContent';
import { RequestTestsEditor } from './RequestTestsEditor';
import {
  buildSentBodySummary,
  cloneDraft,
  draftOrigin,
  draftRequest,
  encodeDraftAttachments,
  METHODS,
  previewDraft,
  resolveDraftAuth,
  resolveOAuth,
  secretNameOf,
  type Draft,
  type Preview,
  type RowGroup,
  type SentBodySummary,
} from './draftRequest';
import { AuthSection } from './AuthSection';
import { MultipartPartsEditor } from './MultipartPartsEditor';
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
import { RunnerPicker } from './RunnerPicker';
import type { WorkbenchSend } from './useWorkbenchSend';
import { profileVariableMap, type VariableProfile } from './variableProfiles';
import { buildCurlCommand, formatBytesCompact, methodBadgeClass, methodTextClass, prettyJson, resolveInlineUrl, type CurlShell } from './workbenchFormat';

type RequestTab = 'params' | 'auth' | 'headers' | 'body' | 'variables' | 'tests' | 'settings' | 'preview';
type ResponseLayout = 'bottom' | 'right';

const LAYOUT_KEY = 'bhramastra:wb:response-layout';
const SPLIT_KEY = 'bhramastra:wb:split-ratio';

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

function readSplitRatio(): number {
  try {
    const stored = window.localStorage.getItem(SPLIT_KEY);
    if (stored === null) return 58;
    const raw = Number(stored);
    return Number.isFinite(raw) && raw > 0 ? Math.min(72, Math.max(38, raw)) : 58;
  } catch {
    return 58;
  }
}

function saveSplitRatio(next: number) {
  try {
    window.localStorage.setItem(SPLIT_KEY, String(next));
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
  { id: 'tests', label: 'Tests' },
  { id: 'settings', label: 'Settings' },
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
export function RequestEditor({ draft, onChange, send, onSendStarted, onCopyCurl, secrets, toolbar, readOnly = false, requestKey, activeProfile, sharedEnvVars, authProfiles, allowedHosts, environmentKind, environmentName, onUpdateProfileVariable, onOpenProfiles, runVariables, onChecked, onClearRunVariables }: {
  draft: Draft;
  onChange: (draft: Draft) => void;
  send?: WorkbenchSend;
  /** Called with an isolated snapshot of the draft right before a send starts. */
  onSendStarted?: (sentDraft: Draft) => void;
  /** Optional notification hook called after copying cURL from the editor. */
  onCopyCurl?: (shell: CurlShell, ok: boolean) => void;
  /** Asks the extension which secrets are set. Without it, authentication can be edited but not sent. */
  secrets?: WorkbenchSecrets;
  toolbar?: ReactNode;
  /** True when the opened request cannot be read by this Console and must stay read-only. */
  readOnly?: boolean;
  /** Identifies the currently open request so stale sent-body summaries clear on switch. */
  requestKey?: string;
  activeProfile?: VariableProfile | null;
  /** Plain variables from the active shared environment (lowest precedence beneath local profile and draft). */
  sharedEnvVars?: Record<string, string>;
  /** Named auth profiles from the active shared environment. */
  authProfiles?: Readonly<Record<string, AuthProfile>>;
  /** Admin-configured host allowlist from the active shared environment. */
  allowedHosts?: string[];
  environmentKind?: EnvironmentKind;
  environmentName?: string;
  onUpdateProfileVariable?: (name: string, nextValue: string) => void;
  onOpenProfiles?: () => void;
  /** Values taken from earlier responses (memory only). They fill `{{name}}` at Send, below what the person typed. */
  runVariables?: RunVariables;
  /** Called once per finished Send with what its extractions found. */
  onChecked?: (result: { variables: Record<string, string>; secretNames: ReadonlySet<string>; from: string }) => void;
  onClearRunVariables?: () => void;
}) {
  const tabsId = useId();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [sentBody, setSentBody] = useState<SentBodySummary | null>(null);
  const [activeTab, setActiveTab] = useState<RequestTab>('params');
  const [responseLayout, setResponseLayout] = useState<ResponseLayout>(readLayout);
  const [splitRatio, setSplitRatio] = useState<number>(readSplitRatio);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [bodyFormatError, setBodyFormatError] = useState<string | null>(null);
  const [copiedCurl, setCopiedCurl] = useState(false);
  const [checks, setChecks] = useState<CheckReport | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  // The checks of the draft Send started with, so editing while it runs does not change what is checked.
  const sentChecksRef = useRef<{ tests: ReturnType<typeof rowsToSpecs>; from: string } | null>(null);
  const checkedStateRef = useRef<unknown>(null);

  const toggleResponseLayout = () => {
    setResponseLayout((current) => {
      const next: ResponseLayout = current === 'bottom' ? 'right' : 'bottom';
      saveLayout(next);
      return next;
    });
  };

  const updateSplit = (next: number) => {
    const clamped = Math.min(72, Math.max(38, Math.round(next)));
    setSplitRatio(clamped);
    saveSplitRatio(clamped);
  };

  const onSplitPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (responseLayout !== 'right') return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraggingSplit(true);
  };

  const onSplitPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingSplit || !splitContainerRef.current) return;
    const rect = splitContainerRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    updateSplit(((event.clientX - rect.left) / rect.width) * 100);
  };

  const onSplitKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); updateSplit(splitRatio - 2); }
    else if (event.key === 'ArrowRight') { event.preventDefault(); updateSplit(splitRatio + 2); }
    else if (event.key === 'Home') { event.preventDefault(); updateSplit(38); }
    else if (event.key === 'End') { event.preventDefault(); updateSplit(72); }
  };
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setPreview(null);
    setBodyFormatError(null);
  }, [draft]);

  useEffect(() => {
    setSentBody(null);
  }, [requestKey]);

  useEffect(() => {
    if (send?.state.phase === 'idle') setSentBody(null);
  }, [send?.state.phase]);

  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
  }, []);

  /** Why the last Send did not go out, when it was a missing secret or an extension that cannot send with one. */
  const [blocked, setBlocked] = useState<string | null>(null);
  useEffect(() => setBlocked(null), [draft]);

  const effectiveAuth = useMemo(() => resolveDraftAuth(draft.auth, authProfiles), [draft.auth, authProfiles]);
  const secretName = effectiveAuth ? secretNameOf(effectiveAuth) : null;

  const change = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });

  const add = (group: RowGroup) => {
    const row = { id: nextRowId(draft), key: '', value: '', enabled: true };
    change({ [group]: [...draft[group], row] });
  };

  const quickAdd = (group: RowGroup, patch: Partial<{ key: string; value: string }>) => {
    const id = nextRowId(draft);
    change({ [group]: [...draft[group], { id, key: '', value: '', enabled: true, ...patch }] });
    return id;
  };

  const addMultipartPart = () => {
    change({
      multipartParts: [
        ...draft.multipartParts,
        { id: nextRowId(draft), kind: 'text', key: '', value: '', fileRef: '', contentType: '', enabled: true },
      ],
    });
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

  const profileVars = useMemo(() => {
    const merged: Record<string, string> = {};
    if (sharedEnvVars) {
      for (const [k, v] of Object.entries(sharedEnvVars)) {
        if (!isCredentialName(k)) merged[k] = v;
      }
    }
    const local = profileVariableMap(activeProfile);
    for (const [k, v] of Object.entries(local)) {
      if (!isCredentialName(k)) merged[k] = v;
    }
    return merged;
  }, [sharedEnvVars, activeProfile]);
  // What Send fills `{{name}}` with: profile values, then values kept from earlier responses. Never shown in a preview.
  const sendVars = useMemo(() => {
    const merged = { ...profileVars };
    for (const variable of Object.values(runVariables ?? {})) merged[variable.name] = variable.value;
    return merged;
  }, [profileVars, runVariables]);
  const origin = draftOrigin(draft, profileVars);
  const oauthTarget = useMemo(() => resolveOAuth(draft, profileVars, authProfiles), [draft, profileVars, authProfiles]);
  // The client secret belongs to the token address, not the API's.
  const secretOrigin = effectiveAuth?.type === 'oauth2' ? oauthTarget?.tokenOrigin ?? null : origin;
  const secretCheck = useSecretCheck(secrets, secretOrigin, secretName);
  const oauth = useOAuthStatus(secrets, oauthTarget);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (readOnly) return;
    setPreview(previewDraft(draft, profileVars, authProfiles));
    setActiveTab('preview');
  };

  // Which draft Send started with: if the person edits or opens another request while it waits, the answer is dropped.
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const sendDraft = async () => {
    if (readOnly) return;
    setBlocked(null);
    const started = draft;
    const checked = previewDraft(draft, sendVars, authProfiles);
    setPreview(checked);
    if ('error' in checked) {
      setActiveTab('preview');
      return;
    }
    const problems = testErrors(draft.tests, draft.extractions);
    if (problems.size > 0) {
      setBlocked(`Fix the checks before sending: ${[...problems.values()][0]}`);
      setActiveTab('tests');
      return;
    }
    // A secret that is not set stops the send here, naming it, before anything is opened or sent.
    const stop = (message: string, tab: RequestTab = 'auth') => { setBlocked(message); setActiveTab(tab); };
    let encoded: Awaited<ReturnType<typeof encodeDraftAttachments>>;
    try {
      encoded = await encodeDraftAttachments(draft);
    } catch {
      if (draftRef.current !== started) return;
      return stop('Could not read one of the selected files. Choose it again.', 'body');
    }
    if (draftRef.current !== started) return;
    if ('error' in encoded) return stop(encoded.error, 'body');
    const target = resolveOAuth(draft, profileVars, authProfiles);
    const secretAddress = effectiveAuth?.type === 'oauth2' ? target?.tokenOrigin ?? null : checked.origin;
    if (secretName && secretAddress) {
      const found = secrets ? await secrets.status(secretAddress, [secretName]) : null;
      if (draftRef.current !== started) return;
      if (!found) return stop('Connect the Bhramastra extension to send requests with authentication.');
      if (found.status === 'incompatible') return stop(SECRET_MESSAGE.incompatible);
      if (found.status !== 'ready') return stop(CONNECTION_MESSAGE[found.status]);
      if (!found.set.includes(secretName)) return stop(`Set the secret "${secretName}" for ${secretAddress} before sending.`);
    }
    // Authorization code and password need a person to sign in once: say so here rather than send without a token.
    if ((target?.oauth.grant === 'authorization_code' || target?.oauth.grant === 'password') && secrets) {
      const found = await secrets.oauthStatus(target);
      if (draftRef.current !== started) return;
      if (found.status === 'incompatible') return stop(OAUTH_MESSAGE.incompatible);
      if (found.status === 'ready' && found.token === 'none') return stop('Get a token under Authentication before sending.');
    }
    const built = draftRequest(draft, sendVars, authProfiles);
    if (!('error' in built) && send?.available && !send.busy) {
      if (allowedHosts && allowedHosts.length > 0) {
        const compiled = compileRequest(built.definition, { profile: 'native', scopes: { local: built.variables } });
        const targetUrl = compiled.ok ? compiled.request.url : resolvedInline;
        if (!isUrlAllowedByHosts(targetUrl, allowedHosts)) {
          setBlocked(`Host not allowed by ${environmentName ? `"${environmentName}"` : 'this environment'} (${allowedHosts.join(', ')}). Nothing was sent.`);
          return;
        }
      }
      const payload = {
        ...built,
        ...(encoded.attachments.length > 0 ? { attachments: encoded.attachments } : {}),
        ...(allowedHosts && allowedHosts.length > 0 ? { allowedHosts } : {}),
      };
      // Call send first and snapshot only when the send actually starts (handles rapid back-to-back calls).
      if (send.send(payload) !== false) {
        sentChecksRef.current = { tests: rowsToSpecs(started.tests, started.extractions), from: `${started.method} ${checked.origin}` };
        setChecks(null);
        setSentBody(buildSentBodySummary(started, profileVars));
        onSendStarted?.(cloneDraft(started));
      }
    }
  };

  // After a Send finishes with a response, run the checks it started with and keep what the extractions found.
  useEffect(() => {
    const state = send?.state;
    if (!state || state.phase !== 'done' || state.result?.outcome !== 'response') return;
    if (checkedStateRef.current === state) return;
    checkedStateRef.current = state;
    const sent = sentChecksRef.current;
    if (!sent || (sent.tests.assertions.length === 0 && sent.tests.extractions.length === 0)) { setChecks(null); return; }
    const sentVars = sendVars;
    const report = checkResponse({
      assertions: sent.tests.assertions,
      extractions: sent.tests.extractions,
      response: { status: state.result.status, headers: state.headers, body: state.body, truncated: state.result.truncated, elapsedMs: send.elapsedMs },
      resolve: (name) => sentVars[name],
    });
    setChecks(report);
    if (Object.keys(report.variables).length > 0) {
      onChecked?.({ variables: report.variables, secretNames: new Set(report.extractions.filter((e) => e.secret).map((e) => e.name)), from: sent.from });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- run once per finished send
  }, [send?.state, send?.elapsedMs]);

  const onEditorKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!readOnly && (event.metaKey || event.ctrlKey) && event.key === 'Enter' && send?.available && !send.busy) {
      event.preventDefault();
      void sendDraft();
    }
  };

  const resolvedInline = useMemo(() => resolveInlineUrl(draft, profileVars), [draft, profileVars]);
  const curlCommand = useMemo(() => buildCurlCommand(draft, profileVars, 'posix', authProfiles), [draft, profileVars, authProfiles]);
  const bodyLineCount = useMemo(() => Math.max(1, draft.text.split('\n').length), [draft.text]);

  const counts: Partial<Record<RequestTab, number>> = {
    params: draft.query.filter((r) => r.enabled && r.key.trim()).length,
    headers: draft.headers.filter((r) => r.enabled && r.key.trim()).length,
    variables: draft.variables.filter((r) => r.key.trim()).length,
    tests: draft.tests.length + draft.extractions.length,
  };

  const handleCopyCurl = async (shell: CurlShell = 'posix') => {
    const command = shell === 'posix' ? curlCommand : buildCurlCommand(draft, profileVars, shell, authProfiles);
    const ok = await copyTextSafe(command);
    if (ok) {
      setCopiedCurl(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedCurl(false), 1800);
    }
    onCopyCurl?.(shell, ok);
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

      {/* Split Workspace: Bottom default, toggleable to resizable Right side-by-side (58/42 default) */}
      <div
        ref={splitContainerRef}
        className={`flex min-h-0 flex-1 flex-col overflow-hidden ${responseLayout === 'right' ? 'lg:flex-row' : ''}`}
      >
        {/* Request Pane: Floating Request Bar + Single-tab Editor */}
        <section
          aria-labelledby="workbench-request-title"
          style={responseLayout === 'right' ? ({ flexBasis: `${splitRatio}%` } as const) : undefined}
          className={`relative z-20 flex min-w-0 flex-col bg-wb-obsidian/45 ${
            responseLayout === 'right'
              ? 'min-h-[min(320px,58%)] flex-1 border-b border-wb-line lg:min-h-0 lg:flex-none lg:shrink-0 lg:grow-0 lg:border-b-0'
              : 'h-[47%] min-h-[min(320px,58%)] flex-none border-b border-wb-line'
          }`}
        >
          <h2 id="workbench-request-title" className="sr-only">Request</h2>

          {/* Unified Floating Request Bar */}
          <form onSubmit={submit} className="flex-none p-3.5 sm:p-4">
            <fieldset disabled={readOnly} className="m-0 min-w-0 border-0 p-0">
            <div className="wb-glass-bar flex flex-col items-stretch gap-2 rounded-2xl border border-wb-line bg-wb-panel p-1.5 transition focus-within:border-wb-accent/50 focus-within:ring-2 focus-within:ring-wb-accent/15 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <div className={`relative ml-0.5 flex-none rounded-xl ${methodBadgeClass(draft.method)}`}>
                  <select
                    aria-label="Method"
                    value={draft.method}
                    onChange={(event) => change({ method: event.target.value })}
                    className="cursor-pointer appearance-none border-0 bg-transparent py-1.5 pl-3 pr-7 font-mono text-[12px] font-semibold text-inherit outline-none"
                  >
                    {METHODS.map((method) => (
                      <option key={method} value={method} className="bg-wb-panel text-wb-text">
                        {method}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={12} aria-hidden="true" className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 opacity-75" />
                </div>

                <span className="h-5 w-px flex-none bg-wb-line-strong/80" aria-hidden="true" />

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
                  onClick={() => void handleCopyCurl('posix')}
                  className="flex size-9 items-center justify-center rounded-xl border border-transparent bg-transparent text-wb-muted transition hover:border-wb-line-strong hover:bg-wb-hover hover:text-wb-text"
                >
                  {copiedCurl ? <Check size={15} className="text-wb-method-get" aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                </button>
                <Menu>
                  <MenuTrigger asChild>
                    <button
                      type="button"
                      aria-label="Request options"
                      title="Request options"
                      className="flex size-9 items-center justify-center rounded-xl border border-transparent bg-transparent text-wb-muted transition hover:border-wb-line-strong hover:bg-wb-hover hover:text-wb-text"
                    >
                      <MoreVertical size={15} aria-hidden="true" />
                    </button>
                  </MenuTrigger>
                  <MenuContent>
                    <MenuItem icon={Terminal} onSelect={() => void handleCopyCurl('posix')}>Copy as cURL (POSIX / Bash)</MenuItem>
                    <MenuItem icon={Terminal} onSelect={() => void handleCopyCurl('powershell')}>Copy as cURL (PowerShell)</MenuItem>
                    <MenuItem icon={Terminal} onSelect={() => void handleCopyCurl('cmd')}>Copy as cURL (cmd.exe)</MenuItem>
                  </MenuContent>
                </Menu>

                <RunnerPicker send={send} />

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

            {environmentKind === 'production' && (
              <p role="status" className="m-0 mt-2 rounded-lg border border-wb-method-delete/30 bg-wb-method-delete/10 px-3 py-1.5 text-[12px] text-wb-method-delete">
                Sending against production environment{environmentName ? ` "${environmentName}"` : ''}. Double-check the method and payload.
              </p>
            )}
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
              const count = counts[tab.id] ?? 0;
              const isSettings = tab.id === 'settings';
              return (
                <button
                  key={tab.id}
                  id={`${tabsId}-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-label={isSettings ? 'Settings' : undefined}
                  title={isSettings ? 'Settings' : undefined}
                  aria-selected={selected}
                  aria-controls={selected ? `${tabsId}-panel-${tab.id}` : undefined}
                  {...(selected ? ({ focusgroupstart: '' } as Record<string, string>) : {})}
                  tabIndex={selected ? 0 : -1}
                  onKeyDown={(event) => onTabKeyDown(event, index)}
                  onClick={() => setActiveTab(tab.id)}
                  className="relative flex flex-none items-center gap-1.5 whitespace-nowrap border-0 bg-transparent px-2.5 py-2.5 text-[12px] font-medium text-wb-muted transition hover:text-wb-text aria-[selected=true]:text-wb-text aria-[selected=true]:after:absolute aria-[selected=true]:after:inset-x-1 aria-[selected=true]:after:bottom-0 aria-[selected=true]:after:border-b-2 aria-[selected=true]:after:border-wb-accent"
                >
                  {isSettings ? <Settings size={14} aria-hidden="true" /> : tab.label}
                  {count > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-px font-mono text-[10px] ${
                        tab.id === 'variables'
                          ? 'bg-wb-accent/15 text-wb-accent-soft'
                          : 'bg-wb-elevated text-wb-muted'
                      }`}
                    >
                      {count}
                    </span>
                  )}
                  {tab.id === 'auth' && draft.auth.type !== 'none' && (
                    <span className="size-1.5 rounded-full bg-wb-accent" aria-hidden="true" />
                  )}
                  {tab.id === 'body' && draft.bodyKind !== 'none' && (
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
              <RequestRows title="Query parameters" item="Parameter" rows={draft.query} onChange={(query) => change({ query })} onAdd={() => add('query')} onQuickAdd={(patch) => quickAdd('query', patch)} />
            )}

            {activeTab === 'auth' && (
              <AuthSection
                auth={draft.auth}
                onChange={(auth) => change({ auth })}
                authProfiles={authProfiles}
                status={secretName ? <SecretStatus name={secretName} origin={secretOrigin} check={secretCheck} secrets={secrets} /> : undefined}
                token={effectiveAuth?.type === 'oauth2' ? <OAuthTokenStatus target={oauthTarget} check={oauth.check} secrets={secrets} refresh={oauth.refresh} /> : undefined}
              />
            )}

            {activeTab === 'headers' && (
              <RequestRows title="Headers" item="Header" rows={draft.headers} onChange={(headers) => change({ headers })} onAdd={() => add('headers')} onQuickAdd={(patch) => quickAdd('headers', patch)} />
            )}

            {activeTab === 'body' && (
              <div className="flex min-h-0 flex-1 flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label htmlFor="wb-body-format" className="text-[11px] font-semibold uppercase tracking-wider text-wb-dim">Body format</label>
                    <select
                      id="wb-body-format"
                      value={draft.bodyKind}
                      onChange={(event) => {
                        const value = event.target.value;
                        const nextKind: Draft['bodyKind'] = value === 'raw' || value === 'multipart' || value === 'binary' ? value : 'none';
                        change({ bodyKind: nextKind });
                      }}
                      className="rounded-lg border border-wb-line bg-wb-panel px-2.5 py-1 text-[12px] text-wb-text outline-none focus:border-wb-accent/55"
                    >
                      <option value="none" className="bg-wb-panel">No body</option>
                      <option value="raw" className="bg-wb-panel">Raw text</option>
                      <option value="multipart" className="bg-wb-panel">Multipart form</option>
                      <option value="binary" className="bg-wb-panel">Binary file</option>
                    </select>
                    {(draft.bodyKind === 'raw' || draft.bodyKind === 'binary') && (
                      <input
                        type="text"
                        aria-label="Content type"
                        value={draft.bodyKind === 'raw' ? draft.mime : draft.binaryContentType}
                        onChange={(event) => (
                          draft.bodyKind === 'raw'
                            ? change({ mime: event.target.value })
                            : change({ binaryContentType: event.target.value })
                        )}
                        placeholder={draft.bodyKind === 'raw' ? 'application/json' : 'application/octet-stream'}
                        className="w-48 rounded-lg border border-wb-line bg-wb-panel px-2.5 py-1 font-mono text-[11.5px] text-wb-muted outline-none focus:border-wb-accent/55 focus:text-wb-text"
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
                ) : draft.bodyKind === 'multipart' ? (
                  <MultipartPartsEditor
                    parts={draft.multipartParts}
                    disabled={readOnly}
                    onChange={(multipartParts) => change({ multipartParts })}
                    onAdd={addMultipartPart}
                  />
                ) : draft.bodyKind === 'binary' ? (
                  <div className="flex flex-col gap-3 rounded-xl border border-wb-line bg-wb-panel/70 p-4">
                    <p className="m-0 text-[11.5px] text-wb-dim">
                      Files stay in this browser tab only and are never saved with the request (max 25 MB).
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className={`inline-flex items-center gap-1.5 rounded-lg border border-wb-line bg-wb-elevated px-3 py-1.5 text-[12px] font-medium text-wb-text transition focus-within:ring-1 focus-within:ring-wb-accent/45 ${readOnly ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-wb-hover'}`}>
                        <Paperclip size={13} aria-hidden="true" className="text-wb-muted" />
                        <span>{draft.binaryFile ? 'Change file…' : 'Choose file…'}</span>
                        <input
                          type="file"
                          aria-label={draft.binaryFile ? 'Change file… (binary body)' : 'Choose file… (binary body)'}
                          className="sr-only"
                          onChange={(event) => {
                            const picked = event.target.files?.[0];
                            event.target.value = '';
                            if (!picked) return;
                            change({
                              binaryFile: picked,
                              binaryFileRef: picked.name,
                              binaryContentType: draft.binaryContentType || picked.type || 'application/octet-stream',
                            });
                          }}
                        />
                      </label>
                      {draft.binaryFile ? (
                        <span className="inline-flex min-w-0 items-center gap-1.5 rounded-lg bg-wb-obsidian/70 px-2.5 py-1 font-mono text-[11.5px] text-wb-text">
                          <span className="max-w-[16rem] truncate">{draft.binaryFile.name}</span>
                          <span className="flex-none text-wb-dim">({formatBytesCompact(draft.binaryFile.size)})</span>
                          <button
                            type="button"
                            aria-label="Clear binary file"
                            onClick={() => change({ binaryFile: undefined })}
                            className="flex size-4 items-center justify-center rounded border-0 bg-transparent p-0 text-wb-dim hover:text-wb-text"
                          >
                            <X size={12} aria-hidden="true" />
                          </button>
                        </span>
                      ) : draft.binaryFileRef ? (
                        <span className="font-mono text-[11.5px] text-wb-dim">Hint: {draft.binaryFileRef}</span>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label htmlFor="wb-binary-file-hint" className="text-[11.5px] text-wb-muted">File name hint</label>
                      <input
                        id="wb-binary-file-hint"
                        type="text"
                        value={draft.binaryFileRef}
                        placeholder="payload.bin"
                        onChange={(event) => change({ binaryFileRef: event.target.value })}
                        className="w-56 rounded-lg border border-wb-line bg-wb-obsidian/60 px-2.5 py-1 font-mono text-[11.5px] text-wb-text outline-none placeholder:text-wb-dim focus:border-wb-accent/55"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-wb-line py-12 text-center text-[12px] text-wb-dim">
                    Select <strong className="text-wb-muted">Raw text</strong>, <strong className="text-wb-muted">Multipart form</strong> or <strong className="text-wb-muted">Binary file</strong> to compose a request payload.
                  </div>
                )}
              </div>
            )}

            {activeTab === 'variables' && (
              <div className="flex flex-col gap-4">
                <p className="m-0 text-[11.5px] text-wb-dim">
                  Use <code className="rounded bg-wb-elevated px-1 py-0.5 font-mono text-wb-accent-soft">{'{{name}}'}</code> anywhere. Request draft variables override active Profile values.
                </p>
                <RequestRows title="Draft variables" item="Variable" rows={draft.variables} toggleRows={false} onChange={(variables) => change({ variables })} onAdd={() => add('variables')} onQuickAdd={(patch) => quickAdd('variables', patch)} />
                {runVariables && Object.keys(runVariables).length > 0 && (
                  <div className="rounded-xl border border-wb-line bg-wb-panel/65 p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-wb-dim">From earlier responses (this page only)</span>
                      {onClearRunVariables && (
                        <button type="button" onClick={onClearRunVariables} className="border-0 bg-transparent p-0 text-[11.5px] font-medium text-wb-accent-soft hover:underline">Clear</button>
                      )}
                    </div>
                    <div className="flex flex-col gap-1 font-mono text-[11.5px]">
                      {Object.values(runVariables).map((variable) => (
                        <div key={variable.name} className="flex items-center justify-between gap-3 rounded-lg bg-wb-obsidian/70 px-2.5 py-1.5">
                          <span className="text-syntax-key">{`{{${variable.name}}}`}</span>
                          <span className="min-w-0 truncate text-wb-muted">{displayValue(variable)} <span className="text-wb-dim">from {variable.from}</span></span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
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

            {activeTab === 'tests' && (
              <RequestTestsEditor
                tests={draft.tests}
                extractions={draft.extractions}
                readOnly={readOnly}
                onChange={(next) => change(next)}
              />
            )}

            {activeTab === 'settings' && (
              <div className="flex flex-col gap-3 rounded-xl border border-wb-line bg-wb-panel/70 p-4">
                <label className="flex items-center gap-2.5 text-[12.5px] font-medium text-wb-text">
                  <input
                    type="checkbox"
                    checked={draft.followRedirects}
                    onChange={(event) => {
                      const next = event.target.checked;
                      change({
                        followRedirects: next,
                        maxRedirects: next && draft.maxRedirects === 0 ? 10 : draft.maxRedirects,
                      });
                    }}
                  />
                  <span>Follow redirects</span>
                </label>

                <div className="flex flex-wrap items-center gap-2.5">
                  <label htmlFor="wb-max-redirects" className="text-[12px] text-wb-muted">Max redirects (0–20)</label>
                  <input
                    id="wb-max-redirects"
                    type="number"
                    min={0}
                    max={20}
                    disabled={!draft.followRedirects}
                    value={draft.maxRedirects}
                    onChange={(event) => {
                      const raw = Number(event.target.value);
                      const clamped = Number.isFinite(raw) ? Math.min(Math.max(Math.trunc(raw), 0), 20) : 0;
                      change({ maxRedirects: clamped });
                    }}
                    className="w-20 rounded-lg border border-wb-line bg-wb-obsidian/60 px-2.5 py-1 font-mono text-[12px] text-wb-text outline-none focus:border-wb-accent/55 disabled:opacity-50"
                  />
                </div>

                <label className="flex items-center gap-2.5 text-[12px] text-wb-muted">
                  <input
                    type="checkbox"
                    disabled={!draft.followRedirects}
                    checked={draft.allowDowngrade}
                    onChange={(event) => change({ allowDowngrade: event.target.checked })}
                  />
                  <span>Allow HTTPS → HTTP redirect downgrade</span>
                </label>

                <p className="m-0 text-[11.5px] text-wb-dim">
                  Cross-origin redirects drop Authorization, Cookie and credential-named headers, and each hop requires
                  destination approval. Browser Fetch hides redirect headers, so redirect following runs on the
                  Companion and Cloud runners (Spike S3; no extra Chrome permission added).
                </p>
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
                      <dd className="m-0 font-mono text-wb-muted">{preview.bodySummary ?? (preview.bodyBytes === null ? 'None' : `${preview.bodyBytes} bytes`)}</dd>
                    </dl>
                  </div>
                )}
              </div>
            )}
            </fieldset>
          </div>
        </section>

        {responseLayout === 'right' && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize request and response panes"
            aria-valuemin={38}
            aria-valuemax={72}
            aria-valuenow={splitRatio}
            tabIndex={0}
            title="Drag to resize · Double-click to reset"
            data-dragging={draggingSplit}
            onPointerDown={onSplitPointerDown}
            onPointerMove={onSplitPointerMove}
            onPointerUp={() => setDraggingSplit(false)}
            onPointerCancel={() => setDraggingSplit(false)}
            onDoubleClick={() => updateSplit(58)}
            onKeyDown={onSplitKeyDown}
            className="wb-split-handle hidden lg:block"
          />
        )}

        {/* Response Pane: Below Request or resizable Right split */}
        <div
          className={`flex min-h-0 flex-col overflow-hidden ${
            responseLayout === 'right' ? 'min-h-[220px] w-full flex-none lg:min-h-0 lg:w-auto lg:min-w-0 lg:flex-1' : 'flex-1 w-full'
          }`}
        >
          {send ? (
            <ResponseViewer
              send={send}
              curl={curlCommand}
              sentBody={sentBody}
              embedded
              layout={responseLayout}
              onToggleLayout={toggleResponseLayout}
              onQuickSend={readOnly ? undefined : () => void sendDraft()}
              checks={checks}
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

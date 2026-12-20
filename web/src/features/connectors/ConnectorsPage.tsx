import { useFeedback } from '../../shared/feedback';
import { Badge, Button, Card, Field, Input, Note, Select } from '@bhramastra/ui';
import { useEffect, useRef, useState } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import type { JiraIssueTypeOption, JiraProjectOption, McpToolCategory } from '../../domain/connectors';
import { isAdmin } from '../../domain/workspace';
import { H2, H3, LineItem, LoadError, Loading, PageHead, ROW } from '../../shared/layout';
import { until, when } from '../../domain/time';
import { useLoad } from '../../shared/useLoad';
import { AtlassianAppForm } from './AtlassianAppForm';

const TOOL_LABELS: Array<{ id: McpToolCategory; label: string }> = [
  { id: 'test_cases', label: 'Test cases' },
  { id: 'runs', label: 'Runs' },
  { id: 'scans', label: 'Scans' },
  { id: 'screenshots', label: 'Screenshots' },
];

const expiry = (iso: string) => {
  const { text } = until(iso);
  return text === 'Expired' ? text : `Expires ${text.toLowerCase()}`;
};
const claudeSnippet = (url: string, token: string) => `claude mcp add --transport http bhramastra ${url} --header "Authorization: Bearer ${token}"`;
const cursorSnippet = (url: string, token: string) =>
  JSON.stringify({ mcpServers: { bhramastra: { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);

export function ConnectorsPage({ workspace }: ScreenProps) {
  const { connectors, config } = useServices();
  const admin = isAdmin(workspace.role);

  const settingsLoad = useLoad(() => connectors.settings(workspace.id), [workspace.id]);
  const appLoad = useLoad(() => (admin ? connectors.jiraApp(workspace.id) : Promise.resolve(null)), [workspace.id, admin]);
  const app = appLoad.data;
  const linksLoad = useLoad(() => connectors.recentJiraIssues(workspace.id), [workspace.id]);
  const tokensLoad = useLoad(() => connectors.listMcpTokens(workspace.id), [workspace.id]);

  const [projects, setProjects] = useState<JiraProjectOption[]>([]);
  const [issueTypes, setIssueTypes] = useState<JiraIssueTypeOption[]>([]);
  const [tested, setTested] = useState(false);
  const finished = useRef(false);
  const [metaLoaded, setMetaLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tokenName, setTokenName] = useState('');
  const [createdToken, setCreatedToken] = useState<{ token: string; name: string } | null>(null);

  const s = settingsLoad.data;
  const mcpUrl = config.ciSuitesUrl ? config.ciSuitesUrl.replace(/\/ci-suites$/, '/mcp') : 'https://<project>.supabase.co/functions/v1/mcp';

  const loadMeta = async (projectKey?: string) => {
    setBusy(true);
    setError(null);
    try {
      const meta = await connectors.jiraMetadata(workspace.id, projectKey);
      setProjects(meta.projects);
      setIssueTypes(meta.issueTypes);
      setMetaLoaded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  // Atlassian sends the admin back here; the connection is finished with their own session.
  useEffect(() => {
    const query = new URLSearchParams(window.location.hash.split('?')[1] ?? '');
    const code = query.get('jira_code');
    const state = query.get('jira_state');
    if (finished.current || (!code && !query.has('jira'))) return;
    finished.current = true;
    window.history.replaceState(null, '', '#/connectors');
    if (!code || !state) {
      setError('Jira was not connected. Press Connect Jira to try again.');
      return;
    }
    connectors.finishJiraConnect(code, state)
      .then(() => settingsLoad.reload())
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, [connectors, settingsLoad]);

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      await settingsLoad.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const connectJira = async () => {
    setBusy(true);
    setError(null);
    try {
      const url = await connectors.startJiraConnect(workspace.id);
      window.location.assign(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const savePatch = async (patch: Parameters<typeof connectors.saveSettings>[1]) => {
    setBusy(true);
    setError(null);
    try {
      await connectors.saveSettings(workspace.id, patch);
      await settingsLoad.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const createToken = async () => {
    if (!tokenName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await connectors.createMcpToken(workspace.id, tokenName.trim());
      setCreatedToken({ token: res.token, name: tokenName.trim() });
      setTokenName('');
      await tokensLoad.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const disconnectJira = async () => {
    const yes = await confirm({ title: 'Disconnect Jira?', text: 'Nobody in this workspace can create issues until it is connected again.', confirm: 'Disconnect Jira', kind: 'danger' });
    if (yes) await act(() => connectors.disconnectJira(workspace.id));
  };
  const { confirm } = useFeedback();
  const revokeToken = async (id: string) => {
    if (!(await confirm({ title: 'Revoke this token?', text: 'Tools that use it stop working at once.', confirm: 'Revoke token', kind: 'danger' }))) return;
    setBusy(true);
    setError(null);
    try {
      await connectors.revokeMcpToken(workspace.id, id);
      await tokensLoad.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const fields = issueTypes.find((t) => t.id === s?.jiraIssueTypeId)?.fields ?? [];
  const priorities = fields.find((f) => f.key === 'priority')?.allowedValues ?? [];
  const requiredFields = fields.filter((f) => f.required && f.allowedValues && !['project', 'issuetype', 'priority', 'summary', 'description', 'labels', 'reporter'].includes(f.key));
  const chosenValue = (key: string) => {
    const value = s?.jiraFieldDefaults[key];
    return ((Array.isArray(value) ? value[0] : value) as { id?: string } | undefined)?.id ?? '';
  };

  const tokens = tokensLoad.data ?? [];
  const myTokens = tokens.filter((t) => t.isMine);

  return (
    <>
      <PageHead title="Connectors" lead={`Connect Jira Cloud and AI tools (MCP) for ${workspace.name}.`} />

      {error && <Note tone="error" live="assertive" data-testid="connectors-error">{error}</Note>}
      {settingsLoad.error && <LoadError what="the connector settings" error={settingsLoad.error} stale={settingsLoad.stale} onRetry={() => void settingsLoad.reload()} />}
      {!s && !settingsLoad.error && <Loading>Loading connector settings…</Loading>}

      {s && (
        <div className="flex flex-col gap-6">
          <Card as="section" data-testid="jira-connector-card" className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className={H2}>Jira Cloud</h2>
                {s.jiraConnection.status === 'connected' && <Badge tone="success">Connected</Badge>}
                {s.jiraConnection.status === 'pending' && <Badge tone="accent">Choose site</Badge>}
                {s.jiraConnection.status === 'needs_reconnect' && <Badge tone="danger">Needs reconnect</Badge>}
                {s.jiraConnection.status === 'not_connected' && <Badge>Not connected</Badge>}
              </div>
              {admin && (
                <div className="flex flex-wrap gap-2">
                  {(s.jiraConnection.status === 'not_connected' || s.jiraConnection.status === 'needs_reconnect') && (
                    <Button variant="primary" data-testid="jira-connect-btn" disabled={busy || !app?.source} onClick={() => void connectJira()}>
                      {s.jiraConnection.status === 'needs_reconnect' ? 'Reconnect Jira' : 'Connect Jira'}
                    </Button>
                  )}
                  {s.jiraConnection.status === 'connected' && (
                    <>
                      <Button size="small" data-testid="jira-load-meta-btn" disabled={busy} onClick={() => void loadMeta(s.jiraProjectKey ?? undefined)}>
                        Load projects &amp; types
                      </Button>
                      <Button size="small" disabled={busy} onClick={() => void connectJira()}>Reconnect</Button>
                      <Button
                        size="small"
                        disabled={busy}
                        onClick={() => void act(async () => {
                          setTested(false);
                          await connectors.jiraMetadata(workspace.id);
                          setTested(true);
                        })}
                      >
                        Test connection
                      </Button>
                      <Button size="small" data-testid="jira-disconnect-btn" disabled={busy} onClick={() => void disconnectJira()}>
                        Disconnect
                      </Button>
                    </>
                  )}
                </div>
              )}
            </div>

            {s.jiraConnection.status === 'connected' && (
              <p className="m-0 text-[13px] text-muted">
                Connected to <strong>{s.jiraConnection.siteName || s.jiraConnection.siteUrl}</strong>
                {s.jiraConnection.accountName ? ` by ${s.jiraConnection.accountName}` : ''}
                {s.jiraConnection.connectedAt ? ` · ${when(s.jiraConnection.connectedAt)}` : ''}.
              </p>
            )}

            {admin && appLoad.error && <LoadError what="the Jira app" error={appLoad.error} stale={appLoad.stale} onRetry={() => void appLoad.reload()} />}
            {admin && app && (
              <AtlassianAppForm
                app={app}
                busy={busy}
                onSave={(clientId, secret) => act(async () => {
                  await connectors.saveJiraApp(workspace.id, clientId, secret);
                  await appLoad.reload();
                })}
              />
            )}
            {tested && <Note tone="success">Jira answered. The connection works.</Note>}
            {admin && s.jiraConnection.status === 'needs_reconnect' && (
              <Note tone="error">Jira access expired, so nobody can create issues. Press Reconnect Jira.</Note>
            )}

            {admin && s.jiraConnection.status === 'pending' && s.jiraConnection.availableSites && (
              <div className={ROW} data-testid="jira-site-picker">
                <Field label="Choose Jira site" id="jira-site">
                  <Select
                    id="jira-site"
                    defaultValue=""
                    onChange={(e) => {
                      const site = e.target.value;
                      if (site) void act(() => connectors.chooseJiraSite(workspace.id, site));
                    }}
                  >
                    <option value="">Select a site…</option>
                    {s.jiraConnection.availableSites.map((site) => (
                      <option key={site.id} value={site.id}>{site.name} ({site.url})</option>
                    ))}
                  </Select>
                </Field>
              </div>
            )}

            {admin && s.jiraConnection.status === 'connected' && (
              <div className="flex flex-col gap-3">
                {metaLoaded && (
                  <div className={ROW}>
                    <Field label="Project" id="jira-project">
                      <Select
                        id="jira-project"
                        value={s.jiraProjectKey ?? ''}
                        onChange={(e) => {
                          const p = projects.find((x) => x.key === e.target.value);
                          if (p) {
                            void savePatch({ jiraProjectKey: p.key, jiraProjectName: p.name, jiraIssueTypeId: null, jiraIssueTypeName: null });
                            void loadMeta(p.key);
                          }
                        }}
                      >
                        <option value="">Choose project…</option>
                        {projects.map((p) => (
                          <option key={p.key} value={p.key}>{p.key} — {p.name}</option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Issue type" id="jira-issue-type">
                      <Select
                        id="jira-issue-type"
                        value={s.jiraIssueTypeId ?? ''}
                        onChange={(e) => {
                          const it = issueTypes.find((x) => x.id === e.target.value);
                          if (it) void savePatch({ jiraIssueTypeId: it.id, jiraIssueTypeName: it.name, jiraFieldDefaults: {} });
                        }}
                      >
                        <option value="">Choose issue type…</option>
                        {issueTypes.map((it) => (
                          <option key={it.id} value={it.id} disabled={it.unsupportedRequiredFields.length > 0}>
                            {it.name}{it.unsupportedRequiredFields.length > 0 ? ` (requires ${it.unsupportedRequiredFields.join(', ')})` : ''}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    {priorities.length > 0 && (
                      <Field label="Priority" id="jira-priority">
                        <Select id="jira-priority" value={s.jiraPriority ?? ''} onChange={(e) => void savePatch({ jiraPriority: e.target.value })}>
                          <option value="">Jira default</option>
                          {priorities.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
                        </Select>
                      </Field>
                    )}
                    {requiredFields.map((f) => (
                      <Field key={f.key} label={`${f.name} (required)`} id={`jira-field-${f.key}`}>
                        <Select
                          id={`jira-field-${f.key}`}
                          value={chosenValue(f.key)}
                          onChange={(e) => {
                            const value = { id: e.target.value };
                            void savePatch({ jiraFieldDefaults: { ...s.jiraFieldDefaults, [f.key]: f.multiple ? [value] : value } });
                          }}
                        >
                          <option value="" disabled>Choose…</option>
                          {f.allowedValues!.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                        </Select>
                      </Field>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-4 text-[13px]">
                  <span className="font-medium text-muted">Who can create issues:</span>
                  {(['admin', 'reviewer', 'tester'] as const).map((role) => (
                    <label key={role} className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={s.jiraAllowedRoles.includes(role)}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? Array.from(new Set(['owner', ...s.jiraAllowedRoles, role]))
                            : s.jiraAllowedRoles.filter((r) => r !== role);
                          void savePatch({ jiraAllowedRoles: next });
                        }}
                      />
                      {role[0]!.toUpperCase() + role.slice(1)}
                    </label>
                  ))}
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={s.jiraAttachScreenshot}
                      onChange={(e) => void savePatch({ jiraAttachScreenshot: e.target.checked })}
                    />
                    Attach failure screenshots
                  </label>
                </div>
              </div>
            )}

            {linksLoad.data && linksLoad.data.length > 0 && (
              <div className="flex flex-col gap-1">
                <h3 className={H3}>Recent Jira issues</h3>
                {linksLoad.data.map((link) => (
                  <LineItem
                    key={link.id}
                    quiet
                    title={link.issueUrl && link.issueKey ? (
                      <a href={link.issueUrl} target="_blank" rel="noreferrer" className="text-accent-text hover:underline">
                        {link.issueKey} — {link.summary}
                      </a>
                    ) : link.summary}
                    detail={`${link.source === 'bug_report' ? 'Bug report' : 'Test run'}${link.createdByName ? ` · by ${link.createdByName}` : ''} · ${when(link.createdAt)}`}
                  >
                    <Badge tone={link.state === 'created' ? 'success' : 'accent'}>{link.state}</Badge>
                  </LineItem>
                ))}
              </div>
            )}
          </Card>

          <Card as="section" data-testid="mcp-connector-card" className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className={H2}>AI tools (MCP)</h2>
                <Badge tone={s.mcpEnabled ? 'success' : 'accent'}>{s.mcpEnabled ? 'Enabled' : 'Disabled'}</Badge>
              </div>
            </div>

            {admin && (
              <div className="flex flex-col gap-3 rounded-[var(--radius-btn)] border border-line/70 p-3">
                <label className="flex items-center gap-2 text-[13.5px] font-medium">
                  <input
                    type="checkbox"
                    data-testid="mcp-enabled-toggle"
                    checked={s.mcpEnabled}
                    onChange={(e) => void savePatch({ mcpEnabled: e.target.checked })}
                  />
                  Allow AI tools (Claude, Cursor) to read this workspace
                </label>
                <p className="m-0 text-[12px] text-muted">
                  When enabled, authorized personal tokens can read selected workspace data and send it to the connected AI provider. Personal tokens use a Bearer header (not MCP OAuth 2.1).
                </p>
                <div className="flex flex-wrap items-center gap-4 text-[13px]">
                  <span className="font-medium text-muted">Allowed tools:</span>
                  {TOOL_LABELS.map((t) => (
                    <label key={t.id} className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={s.mcpAllowedTools.includes(t.id)}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? Array.from(new Set([...s.mcpAllowedTools, t.id]))
                            : s.mcpAllowedTools.filter((x) => x !== t.id);
                          void savePatch({ mcpAllowedTools: next });
                        }}
                      />
                      {t.label}
                    </label>
                  ))}
                </div>
                <div className={ROW}>
                  <Field label="Token lifetime (days)" id="mcp-days">
                    <Input
                      id="mcp-days"
                      type="number"
                      min={1}
                      max={365}
                      key={s.mcpTokenDays}
                      defaultValue={s.mcpTokenDays}
                      // Saved on leaving the field, so typing "30" does not save "3" first.
                      onBlur={(e) => {
                        const val = Number(e.target.value);
                        if (val !== s.mcpTokenDays && val >= 1 && val <= 365) void savePatch({ mcpTokenDays: val });
                      }}
                    />
                  </Field>
                </div>
              </div>
            )}

            <div className="flex flex-col gap-3">
              <h3 className={H3}>My personal MCP tokens</h3>
              <div className={ROW}>
                <Field label="Token name" id="mcp-token-name" className="min-w-[200px] flex-1">
                  <Input
                    id="mcp-token-name"
                    data-testid="mcp-token-name-input"
                    placeholder="e.g. Laptop Cursor"
                    value={tokenName}
                    onChange={(e) => setTokenName(e.target.value)}
                  />
                </Field>
                <Button variant="primary" data-testid="mcp-create-token-btn" disabled={busy || !tokenName.trim()} onClick={() => void createToken()}>
                  Create token
                </Button>
              </div>

              {createdToken && (
                <Note tone="success" data-testid="mcp-token-created">
                  <div className="flex flex-col gap-2">
                    <span>
                      Copy your token for <strong>{createdToken.name}</strong> now — it is shown only once: <code>{createdToken.token}</code>
                    </span>
                    <span>Claude Code:</span>
                    <pre className="m-0 overflow-x-auto rounded bg-bg p-2 text-[11.5px]">{claudeSnippet(mcpUrl, createdToken.token)}</pre>
                    <span>Cursor (mcp.json):</span>
                    <pre className="m-0 overflow-x-auto rounded bg-bg p-2 text-[11.5px]">{cursorSnippet(mcpUrl, createdToken.token)}</pre>
                  </div>
                </Note>
              )}

              {myTokens.length === 0 ? (
                <Note>You have no personal MCP tokens yet.</Note>
              ) : (
                myTokens.map((t) => (
                  <LineItem
                    key={t.id}
                    quiet
                    title={`${t.name} · ${t.hint}…`}
                    detail={`${t.revokedAt ? 'Revoked' : expiry(t.expiresAt)}${t.lastUsedAt ? ` · used ${when(t.lastUsedAt)}` : ''}`}
                  >
                    {!t.revokedAt && (
                      <Button size="small" onClick={() => void revokeToken(t.id)}>Revoke</Button>
                    )}
                  </LineItem>
                ))
              )}
            </div>

            {admin && tokens.some((t) => !t.isMine) && (
              <div className="flex flex-col gap-2">
                <h3 className={H3}>All workspace tokens</h3>
                {tokens.filter((t) => !t.isMine).map((t) => (
                  <LineItem
                    key={t.id}
                    quiet
                    title={`${t.name} (${t.userName}) · ${t.hint}…`}
                    detail={`${t.revokedAt ? 'Revoked' : expiry(t.expiresAt)}${t.lastUsedAt ? ` · used ${when(t.lastUsedAt)}` : ''}`}
                  >
                    {!t.revokedAt && (
                      <Button size="small" onClick={() => void revokeToken(t.id)}>Revoke</Button>
                    )}
                  </LineItem>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </>
  );
}

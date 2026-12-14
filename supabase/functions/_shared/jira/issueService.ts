import { isWorkspaceFile } from '../storagePath.ts';
import { buildJiraAdf, buildJiraComment, buildJiraSummary, type IssueReportInput } from './adf.ts';
import { JiraApiError, type JiraHttpClient } from './client.ts';
import type { JiraTokenStore } from './tokenStore.ts';

export type WorkspaceRole = 'owner' | 'admin' | 'reviewer' | 'tester';

export interface ConnectorSettingsRecord {
  jiraProjectKey: string | null;
  jiraProjectName: string | null;
  jiraIssueTypeId: string | null;
  jiraIssueTypeName: string | null;
  jiraPriority: string | null;
  jiraFieldDefaults: Record<string, unknown>;
  jiraAllowedRoles: string[];
  jiraAttachScreenshot: boolean;
  jiraConnection: {
    status: 'not_connected' | 'pending' | 'connected' | 'needs_reconnect';
    siteUrl?: string | null;
    siteName?: string | null;
    availableSites?: Array<{ id: string; url: string; name: string }>;
  };
}

export interface JiraServiceDeps {
  jira: JiraHttpClient;
  tokens: JiraTokenStore;
  getCallerRole(workspaceId: string, userId: string): Promise<WorkspaceRole | null>;
  getSettings(workspaceId: string): Promise<ConnectorSettingsRecord>;
  chooseSite(workspaceId: string, cloudId: string, siteUrl: string, siteName: string): Promise<void>;
  disconnect(workspaceId: string, userId: string): Promise<void>;
  findByFingerprint(workspaceId: string, fingerprint: string): Promise<{ issue_key: string; issue_url: string; state: string } | null>;
  reserveRequest(input: {
    workspaceId: string;
    requestId: string;
    fingerprint: string;
    summary: string;
    source: 'bug_report' | 'regression_run';
    userId: string;
    userName: string;
  }): Promise<{ already_existed: boolean; state: string; issue_key: string | null; issue_url: string | null }>;
  saveLink(input: {
    workspaceId: string;
    requestId: string;
    state: 'created' | 'unknown';
    issueKey: string | null;
    issueUrl: string | null;
    userId: string;
  }): Promise<void>;
  releaseRequest(workspaceId: string, requestId: string): Promise<void>;
  downloadScreenshot(workspaceId: string, path: string): Promise<{ bytes: Uint8Array; contentType: string; filename: string } | null>;
  startConnect(workspaceId: string, userId: string): Promise<string>;
}

const isAdmin = (role: WorkspaceRole | null): role is 'owner' | 'admin' => role === 'owner' || role === 'admin';

export class JiraIssueService {
  constructor(private readonly deps: JiraServiceDeps) {}

  private async requireMember(workspaceId: string, userId: string): Promise<WorkspaceRole> {
    const role = await this.deps.getCallerRole(workspaceId, userId);
    if (!role) throw new JiraApiError(403, 'not_member', 'You are not a member of this workspace.');
    return role;
  }

  private async requireAllowedCreator(workspaceId: string, userId: string): Promise<ConnectorSettingsRecord> {
    const role = await this.requireMember(workspaceId, userId);
    const settings = await this.deps.getSettings(workspaceId);
    if (!settings.jiraAllowedRoles.includes(role)) {
      throw new JiraApiError(403, 'role_not_allowed', 'Your workspace role is not allowed to create Jira issues.');
    }
    return settings;
  }

  async connectStart(workspaceId: string, userId: string) {
    const role = await this.requireMember(workspaceId, userId);
    if (!isAdmin(role)) throw new JiraApiError(403, 'admin_required', 'Only workspace owners and admins can connect Jira.');
    const url = await this.deps.startConnect(workspaceId, userId);
    return { url };
  }

  async chooseSite(workspaceId: string, userId: string, cloudId: string) {
    const role = await this.requireMember(workspaceId, userId);
    if (!isAdmin(role)) throw new JiraApiError(403, 'admin_required', 'Only workspace owners and admins can configure Jira.');
    const settings = await this.deps.getSettings(workspaceId);
    const site = settings.jiraConnection.availableSites?.find((s) => s.id === cloudId);
    if (!site) throw new JiraApiError(400, 'invalid_site', 'Selected Jira site was not found in this connection.');
    await this.deps.chooseSite(workspaceId, site.id, site.url, site.name);
    return { ok: true, site };
  }

  async disconnect(workspaceId: string, userId: string) {
    const role = await this.requireMember(workspaceId, userId);
    if (!isAdmin(role)) throw new JiraApiError(403, 'admin_required', 'Only workspace owners and admins can disconnect Jira.');
    await this.deps.disconnect(workspaceId, userId);
    return { ok: true };
  }

  async metadata(workspaceId: string, userId: string, projectKey?: string) {
    const role = await this.requireMember(workspaceId, userId);
    if (!isAdmin(role)) throw new JiraApiError(403, 'admin_required', 'Only workspace owners and admins can read Jira metadata.');
    const auth = await this.deps.tokens.getValidAuth(workspaceId);
    const projects = await this.deps.jira.listProjects(auth.cloudId, auth.accessToken);
    const targetKey = projectKey || projects[0]?.key;
    const issueTypes = targetKey ? await this.deps.jira.getIssueTypes(auth.cloudId, auth.accessToken, targetKey) : [];
    return { projects, issueTypes };
  }

  async status(workspaceId: string, userId: string, fingerprint?: string) {
    const role = await this.requireMember(workspaceId, userId);
    const settings = await this.deps.getSettings(workspaceId);
    const existing = fingerprint ? await this.deps.findByFingerprint(workspaceId, fingerprint) : null;
    return {
      connectionStatus: settings.jiraConnection.status,
      siteName: settings.jiraConnection.siteName ?? null,
      projectKey: settings.jiraProjectKey,
      projectName: settings.jiraProjectName,
      issueTypeName: settings.jiraIssueTypeName,
      canCreate: settings.jiraConnection.status === 'connected' && Boolean(settings.jiraProjectKey && settings.jiraIssueTypeId) && settings.jiraAllowedRoles.includes(role),
      attachScreenshot: settings.jiraAttachScreenshot,
      existingLink: existing ? { key: existing.issue_key, url: existing.issue_url } : null,
    };
  }

  async preview(workspaceId: string, userId: string, fingerprint: string) {
    const settings = await this.requireAllowedCreator(workspaceId, userId);
    if (!settings.jiraProjectKey || !settings.jiraIssueTypeId) {
      throw new JiraApiError(400, 'not_configured', 'Ask an admin to choose a Jira project and issue type on the Connectors page.');
    }
    const existing = await this.deps.findByFingerprint(workspaceId, fingerprint);
    let duplicate: { key: string; url: string; statusCategory: string; statusName: string } | null = null;
    if (existing) {
      try {
        const auth = await this.deps.tokens.getValidAuth(workspaceId);
        const remote = await this.deps.jira.getIssue(auth.cloudId, auth.accessToken, existing.issue_key);
        if (remote) {
          duplicate = { key: remote.key, url: existing.issue_url, statusCategory: remote.statusCategory, statusName: remote.statusName };
        }
      } catch {
        duplicate = { key: existing.issue_key, url: existing.issue_url, statusCategory: 'unknown', statusName: 'Unknown' };
      }
    }
    // Offered only when the issue type has a priority field.
    let priorities: string[] = [];
    try {
      const auth = await this.deps.tokens.getValidAuth(workspaceId);
      const fields = await this.deps.jira.getFields(auth.cloudId, auth.accessToken, settings.jiraProjectKey, settings.jiraIssueTypeId);
      priorities = fields.find((f) => f.key === 'priority')?.allowedValues?.map((v) => v.name) ?? [];
    } catch {
      // The workspace default is used.
    }
    return {
      priorities,
      projectKey: settings.jiraProjectKey,
      projectName: settings.jiraProjectName,
      issueTypeId: settings.jiraIssueTypeId,
      issueTypeName: settings.jiraIssueTypeName,
      priority: settings.jiraPriority,
      attachScreenshot: settings.jiraAttachScreenshot,
      duplicate,
    };
  }

  async create(
    workspaceId: string,
    userId: string,
    userName: string,
    input: {
      requestId: string;
      fingerprint: string;
      source: 'bug_report' | 'regression_run';
      report: Omit<IssueReportInput, 'reporterName'>;
      priority?: string;
      screenshotPath?: string | null;
    },
  ) {
    const settings = await this.requireAllowedCreator(workspaceId, userId);
    if (!settings.jiraProjectKey || !settings.jiraIssueTypeId) {
      throw new JiraApiError(400, 'not_configured', 'Ask an admin to choose a Jira project and issue type on the Connectors page.');
    }
    if (!input.requestId || !input.fingerprint || typeof input.report?.summary !== 'string') {
      throw new JiraApiError(400, 'invalid_request', 'The report is incomplete. Reload and try again.');
    }
    // Before reserving, so an expired connection does not leave the request reserved.
    const auth = await this.deps.tokens.getValidAuth(workspaceId);

    const summary = buildJiraSummary(input.report.summary);
    const reserved = await this.deps.reserveRequest({
      workspaceId,
      requestId: input.requestId,
      fingerprint: input.fingerprint,
      summary,
      source: input.source,
      userId,
      userName,
    });
    if (reserved.already_existed) {
      if (reserved.state === 'unknown') {
        throw new JiraApiError(409, 'request_unknown', 'A previous create request timed out. Check Jira before retrying.');
      }
      if (!reserved.issue_key) {
        throw new JiraApiError(409, 'request_in_progress', 'This issue is already being sent. Wait a moment, then reload.');
      }
      return { key: reserved.issue_key, url: reserved.issue_url, attachmentWarning: null };
    }

    const adf = buildJiraAdf({ ...input.report, reporterName: userName });
    const fields: Record<string, unknown> = {
      ...settings.jiraFieldDefaults,
      project: { key: settings.jiraProjectKey },
      issuetype: { id: settings.jiraIssueTypeId },
      summary,
      description: adf,
      labels: ['bhramastra'],
    };
    const chosenPriority = input.priority || settings.jiraPriority;
    if (chosenPriority) fields.priority = { name: chosenPriority };

    let created: { id: string; key: string };
    try {
      created = await this.deps.jira.createIssue(auth.cloudId, auth.accessToken, { fields });
    } catch (err) {
      if (err instanceof JiraApiError && err.status >= 400 && err.status < 500 && err.status !== 408) {
        await this.deps.releaseRequest(workspaceId, input.requestId);
        throw err;
      }
      // Timeout or network error after sending: keep link in 'unknown' so user checks Jira before retrying.
      await this.deps.saveLink({ workspaceId, requestId: input.requestId, state: 'unknown', issueKey: null, issueUrl: null, userId });
      throw new JiraApiError(504, 'request_unknown', 'Jira did not confirm the issue. Check Jira before retrying.');
    }

    const issueUrl = `${auth.siteUrl.replace(/\/$/, '')}/browse/${encodeURIComponent(created.key)}`;
    await this.deps.saveLink({ workspaceId, requestId: input.requestId, state: 'created', issueKey: created.key, issueUrl, userId });

    let attachmentWarning: string | null = null;
    if (settings.jiraAttachScreenshot && input.screenshotPath) {
      if (!isWorkspaceFile(input.screenshotPath, workspaceId, 'runs')) {
        attachmentWarning = 'Screenshot path was outside this workspace and was not attached.';
      } else {
        try {
          const file = await this.deps.downloadScreenshot(workspaceId, input.screenshotPath);
          if (!file) {
            attachmentWarning = 'The screenshot is not in the workspace (not uploaded yet, or removed by retention); issue created without it.';
          } else {
            await this.deps.jira.addAttachment(auth.cloudId, auth.accessToken, created.key, file.filename, file.bytes, file.contentType);
          }
        } catch {
          attachmentWarning = 'Issue created, but the screenshot could not be attached.';
        }
      }
    }

    return { key: created.key, url: issueUrl, attachmentWarning };
  }

  async comment(
    workspaceId: string,
    userId: string,
    userName: string,
    input: { issueKey: string; fingerprint: string; text: string },
  ) {
    await this.requireAllowedCreator(workspaceId, userId);
    const linked = await this.deps.findByFingerprint(workspaceId, input.fingerprint);
    if (!linked || linked.issue_key !== input.issueKey) {
      throw new JiraApiError(403, 'not_linked_issue', 'Comments can only be added to Jira issues created by Bhramastra for this workspace.');
    }
    if (!input.text?.trim()) throw new JiraApiError(400, 'empty_comment', 'Write a comment first.');
    const auth = await this.deps.tokens.getValidAuth(workspaceId);
    const body = buildJiraComment(input.text.trim(), userName);
    await this.deps.jira.addComment(auth.cloudId, auth.accessToken, input.issueKey, body);
    return { ok: true, key: input.issueKey };
  }
}

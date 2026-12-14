export type McpToolCategory = 'test_cases' | 'runs' | 'scans' | 'screenshots';

export interface JiraSite {
  id: string;
  url: string;
  name: string;
}

export interface JiraConnectionInfo {
  status: 'not_connected' | 'pending' | 'connected' | 'needs_reconnect';
  siteUrl?: string | null;
  siteName?: string | null;
  accountName?: string | null;
  availableSites?: JiraSite[];
  connectedAt?: string | null;
}

export interface ConnectorSettings {
  jiraProjectKey: string | null;
  jiraProjectName: string | null;
  jiraIssueTypeId: string | null;
  jiraIssueTypeName: string | null;
  jiraPriority: string | null;
  jiraFieldDefaults: Record<string, unknown>;
  jiraAllowedRoles: string[];
  jiraAttachScreenshot: boolean;
  mcpEnabled: boolean;
  mcpAllowedTools: McpToolCategory[];
  mcpTokenDays: number;
  jiraConnection: JiraConnectionInfo;
}

/** The Atlassian app used to connect. The secret is never sent to the browser. */
export interface JiraAppInfo {
  source: 'workspace' | 'server' | null;
  clientId: string | null;
  callbackUrl: string;
}

export interface JiraProjectOption {
  id: string;
  key: string;
  name: string;
}

export interface JiraIssueTypeOption {
  id: string;
  name: string;
  unsupportedRequiredFields: string[];
  fields: Array<{ key: string; name: string; required: boolean; multiple?: boolean; allowedValues?: Array<{ id: string; name: string }> }>;
}

export interface JiraIssueLink {
  id: string;
  issueKey: string | null;
  issueUrl: string | null;
  summary: string;
  source: 'bug_report' | 'regression_run';
  state: 'creating' | 'created' | 'unknown';
  createdByName: string | null;
  createdAt: string;
}

export interface McpTokenInfo {
  id: string;
  name: string;
  hint: string;
  userId: string;
  userName: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
  revokedAt: string | null;
  isMine: boolean;
}

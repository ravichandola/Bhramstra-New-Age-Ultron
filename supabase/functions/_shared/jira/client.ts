/**
 * Dependency-inverted Jira Cloud REST v3 HTTP client.
 * Handles 429 Retry-After once and structured Jira errors.
 */

export interface JiraProject {
  id: string;
  key: string;
  name: string;
}

export interface JiraIssueTypeField {
  key: string;
  name: string;
  required: boolean;
  allowedValues?: Array<{ id: string; name: string }>;
  /** The field takes a list of values. */
  multiple?: boolean;
}

export interface JiraIssueTypeMeta {
  id: string;
  name: string;
  unsupportedRequiredFields: string[];
  fields: JiraIssueTypeField[];
}

export interface JiraIssueRead {
  key: string;
  statusCategory: 'new' | 'indeterminate' | 'done' | 'unknown';
  statusName: string;
}

export interface JiraHttpClient {
  listProjects(cloudId: string, accessToken: string): Promise<JiraProject[]>;
  getIssueTypes(cloudId: string, accessToken: string, projectKey: string): Promise<JiraIssueTypeMeta[]>;
  getFields(cloudId: string, accessToken: string, projectKey: string, issueTypeId: string): Promise<JiraIssueTypeField[]>;
  getMyName(cloudId: string, accessToken: string): Promise<string | null>;
  getIssue(cloudId: string, accessToken: string, issueKey: string): Promise<JiraIssueRead | null>;
  createIssue(cloudId: string, accessToken: string, payload: Record<string, unknown>): Promise<{ id: string; key: string }>;
  addComment(cloudId: string, accessToken: string, issueKey: string, body: unknown): Promise<void>;
  addAttachment(cloudId: string, accessToken: string, issueKey: string, filename: string, bytes: Uint8Array, contentType: string): Promise<void>;
}

export class JiraApiError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
  }
}

const BASE_FILLABLE = new Set(['summary', 'description', 'project', 'issuetype', 'priority', 'labels', 'reporter']);

export function createFetchJiraClient(fetchImpl: typeof fetch = fetch): JiraHttpClient {
  async function request(url: string, init: RequestInit, retried429 = false): Promise<Response> {
    const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(20_000) });
    if (res.status === 429 && !retried429) {
      const retryAfter = Math.min(10, Math.max(1, Number(res.headers.get('retry-after') ?? '2')));
      await new Promise((r) => setTimeout(r, retryAfter * 1000));
      return request(url, init, true);
    }
    if (res.status === 429) {
      throw new JiraApiError(429, 'jira_rate_limited', 'Jira is busy right now. Wait a few seconds and try again.');
    }
    return res;
  }

  const apiBase = (cloudId: string) => `https://api.atlassian.com/ex/jira/${encodeURIComponent(cloudId)}/rest/api/3`;

  async function jsonOrThrow<T>(res: Response, fallbackMsg: string): Promise<T> {
    if (!res.ok) {
      let detail = fallbackMsg;
      try {
        const err = (await res.json()) as { errorMessages?: string[]; errors?: Record<string, string>; message?: string };
        detail = err.errorMessages?.[0] || Object.values(err.errors ?? {})[0] || err.message || fallbackMsg;
      } catch {
        // Non-JSON response
      }
      throw new JiraApiError(res.status, res.status === 401 ? 'jira_unauthorized' : 'jira_error', detail);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  const read = (accessToken: string) => ({ headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' } });

  async function getFields(cloudId: string, accessToken: string, projectKey: string, issueTypeId: string): Promise<JiraIssueTypeField[]> {
    const res = await request(
      `${apiBase(cloudId)}/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes/${encodeURIComponent(issueTypeId)}?maxResults=200`,
      read(accessToken),
    );
    const data = await jsonOrThrow<{
      fields?: Array<{
        fieldId: string;
        name: string;
        required: boolean;
        hasDefaultValue?: boolean;
        schema?: { type?: string };
        allowedValues?: Array<{ id: string; name?: string; value?: string }>;
      }>;
    }>(res, 'Could not load issue type fields.');
    return (data.fields ?? []).map((f) => {
      const allowed = f.allowedValues?.map((v) => ({ id: String(v.id), name: String(v.name ?? v.value ?? v.id) }));
      return {
        key: f.fieldId,
        name: f.name,
        // Jira fills a field that has a default, so nothing has to be set for it.
        required: f.required && !f.hasDefaultValue,
        multiple: f.schema?.type === 'array',
        ...(allowed?.length ? { allowedValues: allowed } : {}),
      };
    });
  }

  return {
    getFields,

    async getMyName(cloudId, accessToken) {
      const res = await request(`${apiBase(cloudId)}/myself`, read(accessToken));
      return res.ok ? (((await res.json()) as { displayName?: string }).displayName ?? null) : null;
    },

    async listProjects(cloudId, accessToken) {
      const out: JiraProject[] = [];
      for (let startAt = 0; startAt < 500; startAt += 50) {
        const res = await request(`${apiBase(cloudId)}/project/search?maxResults=50&startAt=${startAt}`, read(accessToken));
        const data = await jsonOrThrow<{ values?: JiraProject[]; isLast?: boolean }>(res, 'Could not load Jira projects.');
        out.push(...(data.values ?? []).map((p) => ({ id: p.id, key: p.key, name: p.name })));
        if (data.isLast !== false) break;
      }
      return out;
    },

    async getIssueTypes(cloudId, accessToken, projectKey) {
      const res = await request(`${apiBase(cloudId)}/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes`, {
        headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
      });
      const data = await jsonOrThrow<{ issueTypes?: Array<{ id: string; name: string; subtask?: boolean }> }>(res, 'Could not load issue types.');
      const out: JiraIssueTypeMeta[] = [];
      for (const it of (data.issueTypes ?? []).filter((t) => !t.subtask)) {
        const fields = await getFields(cloudId, accessToken, projectKey, it.id);
        const unsupportedRequiredFields = fields.filter((f) => f.required && !BASE_FILLABLE.has(f.key) && !f.allowedValues).map((f) => f.name);
        out.push({ id: it.id, name: it.name, unsupportedRequiredFields, fields });
      }
      return out;
    },

    async getIssue(cloudId, accessToken, issueKey) {
      const res = await request(`${apiBase(cloudId)}/issue/${encodeURIComponent(issueKey)}?fields=status`, {
        headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
      });
      if (res.status === 404 || res.status === 403) return null;
      const data = await jsonOrThrow<{ key: string; fields?: { status?: { name?: string; statusCategory?: { key?: string } } } }>(
        res,
        'Could not check Jira issue status.',
      );
      const cat = data.fields?.status?.statusCategory?.key;
      const statusCategory = cat === 'done' || cat === 'new' || cat === 'indeterminate' ? cat : 'unknown';
      return { key: data.key, statusCategory, statusName: data.fields?.status?.name ?? 'Unknown' };
    },

    async createIssue(cloudId, accessToken, payload) {
      const res = await request(`${apiBase(cloudId)}/issue`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(payload),
      });
      return jsonOrThrow<{ id: string; key: string }>(res, 'Could not create Jira issue.');
    },

    async addComment(cloudId, accessToken, issueKey, body) {
      const res = await request(`${apiBase(cloudId)}/issue/${encodeURIComponent(issueKey)}/comment`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({ body }),
      });
      await jsonOrThrow<unknown>(res, 'Could not add comment to Jira issue.');
    },

    async addAttachment(cloudId, accessToken, issueKey, filename, bytes, contentType) {
      const form = new FormData();
      form.append('file', new Blob([bytes as unknown as BlobPart], { type: contentType }), filename);
      const res = await request(`${apiBase(cloudId)}/issue/${encodeURIComponent(issueKey)}/attachments`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'X-Atlassian-Token': 'no-check',
        },
        body: form,
      });
      await jsonOrThrow<unknown>(res, 'Could not attach screenshot to Jira issue.');
    },
  };
}
